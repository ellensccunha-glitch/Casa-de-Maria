'use strict';
/*
 * Casa de Maria — API do site de aluguel por temporada.
 * Recebe um Request (padrão Web) e devolve um Response. É a mesma no servidor
 * local (server.js) e no Netlify (netlify/functions/api.mjs); só muda onde os
 * dados são guardados (ver src/storage.js).
 */
const crypto = require('node:crypto');
const { HttpError, json, readJson, readBinary } = require('./http');
const v = require('./validate');
const { addDays, diffDays, todayIso } = require('./dates');
const B = require('./booking');
const auth = require('./auth');
const { nextId, nowSql, limitReached, limitHit, limitClear } = require('./state');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const STATUS_LABEL = { pending: 'Aguardando confirmação', confirmed: 'Confirmada', declined: 'Recusada', cancelled: 'Cancelada', completed: 'Concluída' };
const TRANSITIONS = {
  pending: ['confirmed', 'declined', 'cancelled'],
  confirmed: ['completed', 'cancelled', 'pending'],
  declined: ['pending'],
  cancelled: ['pending'],
  completed: ['confirmed'],
};
const CATEGORIES = ['externa', 'lazer', 'sala', 'cozinha', 'quartos', 'banheiros', 'varanda', 'outros'];
// As Netlify Functions aceitam requisições de até ~6 MB; o painel reduz fotos grandes antes de enviar.
const MAX_PHOTO_BYTES = 4.5 * 1024 * 1024;

const br = (iso) => iso.split('-').reverse().join('/');
const byCreatedDesc = (a, b) => (b.created_at > a.created_at ? 1 : b.created_at < a.created_at ? -1 : b.id - a.id);
const photoSort = (a, b) => a.sort - b.sort || a.id - b.id;

function createApp({ storage, env = process.env }) {
  const routes = [];
  const route = (method, pattern, handler, { admin = false } = {}) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
    routes.push({ method, re, keys, handler, admin });
  };

  // ---------------------------------------------------------------- consultas
  function bookingRow(st, b) {
    const c = st.customers.find((x) => x.id === b.customer_id) || {};
    const paid = st.payments.filter((p) => p.booking_id === b.id).reduce((s, p) => s + p.amount, 0);
    const { quote, ...rest } = b;
    return { ...rest, name: c.name, phone: c.phone, email: c.email, anonymized: c.anonymized || 0, paid: Math.round(paid * 100) / 100 };
  }

  function loadBooking(st, id) {
    const b = st.bookings.find((x) => x.id === id);
    if (!b) throw new HttpError(404, 'Reserva não encontrada.');
    return {
      ...bookingRow(st, b),
      quote: b.quote || {},
      payments: st.payments.filter((p) => p.booking_id === id).sort((x, y) => (x.paid_at > y.paid_at ? 1 : x.paid_at < y.paid_at ? -1 : x.id - y.id)),
      history: st.history.filter((h) => h.booking_id === id).sort((x, y) => (y.at > x.at ? 1 : y.at < x.at ? -1 : y.id - x.id)),
    };
  }
  const findBooking = (st, id) => {
    const b = st.bookings.find((x) => x.id === id);
    if (!b) throw new HttpError(404, 'Reserva não encontrada.');
    return b;
  };

  // ================================================================ PÚBLICO
  route('GET', '/api/public/site', async () => {
    const st = await storage.read();
    const { property, pricing } = st.settings;
    const rates = [pricing.weekdayRate, pricing.weekendRate].filter((x) => x != null);
    return {
      property,
      pricing: {
        hasRates: rates.length > 0,
        fromRate: rates.length ? Math.min(...rates) : null,
        minNights: pricing.minNights,
        cleaningFee: pricing.cleaningFee,
        discounts: pricing.discounts,
      },
      photos: [...st.photos].sort(photoSort).map(({ id, file, category, caption, is_hero }) => ({ id, file, category, caption, is_hero })),
      today: todayIso(),
    };
  });

  route('GET', '/api/public/availability', async (req, { query }) => {
    const from = v.date(query.get('from'), 'Data inicial');
    const to = v.date(query.get('to'), 'Data final');
    if (diffDays(from, to) > 800 || to <= from) throw new HttpError(422, 'Período inválido.');
    const st = await storage.read();
    return { unavailable: B.unavailableNights(st, from, to), today: todayIso() };
  });

  route('POST', '/api/public/quote', async (req) => {
    const b = await readJson(req);
    const checkIn = v.date(b.checkIn, 'Data de entrada');
    const checkOut = v.date(b.checkOut, 'Data de saída');
    const guests = v.int(b.guests, { min: 1, max: 99, field: 'Quantidade de hóspedes' });
    return B.quote(await storage.read(), checkIn, checkOut, guests);
  });

  route('POST', '/api/public/requests', async (req, { ip }) => {
    const b = await readJson(req);
    if (b.website) throw new HttpError(400, 'Solicitação inválida.'); // campo-armadilha anti-robô
    const name = v.str(b.name, { required: true, max: 120, field: 'o nome completo' });
    if (name.split(/\s+/).length < 2) throw new HttpError(422, 'Informe nome e sobrenome.', { field: 'name' });
    const phone = v.phone(b.phone);
    const email = v.email(b.email);
    const checkIn = v.date(b.checkIn, 'Data de entrada');
    const checkOut = v.date(b.checkOut, 'Data de saída');
    const guests = v.int(b.guests, { min: 1, max: 99, field: 'Quantidade de hóspedes' });
    const notes = v.str(b.notes, { max: 1500, field: 'Observações' });
    if (b.consent !== true) throw new HttpError(422, 'É preciso concordar com o uso dos dados para enviar a solicitação.', { field: 'consent' });

    const rateKey = 'req:' + ip;
    // A verificação de conflito e a gravação acontecem juntas (ver storage.transact):
    // duas solicitações simultâneas nunca ocupam o mesmo período.
    const result = await storage.transact((st) => {
      if (limitReached(st, rateKey, 8, 3600 * 1000)) throw new HttpError(429, 'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
      limitHit(st, rateKey, 3600 * 1000);
      const q = B.quote(st, checkIn, checkOut, guests);
      if (q.errors && q.errors.length && q.priced !== false) throw new HttpError(422, q.errors[0]);
      if (q.available === false) throw new HttpError(409, 'Essas datas acabaram de ficar indisponíveis. Escolha outro período.');
      if (q.errors && q.errors.length && q.priced === false && q.nights < 1) throw new HttpError(422, q.errors[0]);

      const now = nowSql();
      const customerId = nextId(st, 'customers');
      st.customers.push({ id: customerId, name, phone, email, consent_at: now, anonymized: 0, created_at: now });
      const holdHours = st.settings.pricing.holdHours;
      const holdUntil = holdHours > 0
        ? new Date(Date.now() + holdHours * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19)
        : null;
      const id = nextId(st, 'bookings');
      const code = B.genCode(st);
      st.bookings.push({
        id, code, customer_id: customerId, check_in: checkIn, check_out: checkOut, guests, notes,
        status: 'pending', quote: q, total: q.priced ? q.total : null, hold_until: holdUntil,
        admin_notes: '', created_at: now, updated_at: now,
      });
      B.addHistory(st, id, 'Solicitação recebida pelo site', holdUntil ? `Datas retidas até ${holdUntil} (UTC)` : '');
      return { code, quote: q, holdUntil, whatsapp: st.settings.property.contact && st.settings.property.contact.whatsapp };
    });

    const wa = String(result.whatsapp || '').replace(/\D/g, '');
    const msg = `Olá! Acabei de enviar uma solicitação de reserva pelo site (código ${result.code}): ` +
      `entrada ${br(checkIn)}, saída ${br(checkOut)}, ${guests} hóspede${guests > 1 ? 's' : ''}.`;
    return {
      code: result.code,
      status: 'pending',
      statusLabel: STATUS_LABEL.pending,
      checkIn, checkOut, guests,
      nights: diffDays(checkIn, checkOut),
      total: result.quote.priced ? result.quote.total : null,
      quote: result.quote,
      holdUntil: result.holdUntil,
      whatsappLink: wa ? `https://wa.me/${wa}?text=${encodeURIComponent(msg)}` : null,
    };
  });

  // ================================================================ ADMIN — sessão
  route('POST', '/api/admin/login', async (req, ctx) => {
    const b = await readJson(req);
    const key = 'login:' + ctx.ip;
    let st = await storage.read();

    // Primeiro acesso no Netlify: o administrador é criado a partir das variáveis
    // de ambiente ADMIN_USER / ADMIN_PASSWORD, e o painel exige trocar a senha.
    if (!st.admins.length) {
      if (!env.ADMIN_PASSWORD) {
        throw new HttpError(503, 'O painel ainda não foi configurado. Defina a variável ADMIN_PASSWORD nas configurações do site no Netlify.');
      }
      const hash = auth.hashPassword(env.ADMIN_PASSWORD);
      await storage.transact((s) => { auth.addAdmin(s, env.ADMIN_USER || 'admin', hash); });
      st = await storage.read();
    }

    if (limitReached(st, key, 5, 15 * 60 * 1000)) throw new HttpError(429, 'Muitas tentativas de acesso. Aguarde 15 minutos.');
    const user = st.admins.find((a) => a.username === String(b.username || '').trim());
    // Executa a verificação mesmo sem usuário para não revelar quais usuários existem
    const ok = user ? auth.verifyPassword(String(b.password || ''), user.pass_hash)
      : (auth.verifyPassword('x', auth.hashPassword('y')), false);
    if (!ok) {
      await storage.transact((s) => limitHit(s, key, 15 * 60 * 1000));
      throw new HttpError(401, 'Usuário ou senha incorretos.');
    }
    const session = auth.newSessionToken();
    await storage.transact((s) => { limitClear(s, key); auth.storeSession(s, user.id, session); });
    ctx.headers['Set-Cookie'] = auth.sessionCookie(session.token, session.expires, ctx.secure);
    return { username: user.username, mustChange: !!user.must_change };
  });

  route('POST', '/api/admin/logout', async (req, ctx) => {
    const h = auth.tokenHashOf(req);
    if (h) await storage.transact((s) => { s.sessions = s.sessions.filter((x) => x.token_hash !== h); });
    ctx.headers['Set-Cookie'] = auth.sessionCookie('', 0, ctx.secure);
    return { ok: true };
  });

  route('GET', '/api/admin/me', (req, { admin }) => ({ username: admin.username, mustChange: !!admin.must_change }), { admin: true });

  route('POST', '/api/admin/password', async (req, { admin }) => {
    const b = await readJson(req);
    const next = String(b.next || '');
    if (next.length < 10) throw new HttpError(422, 'A nova senha precisa ter pelo menos 10 caracteres.');
    const st = await storage.read();
    const row = st.admins.find((a) => a.id === admin.id);
    if (!row || !auth.verifyPassword(String(b.current || ''), row.pass_hash)) throw new HttpError(422, 'A senha atual está incorreta.');
    const hash = auth.hashPassword(next);
    await storage.transact((s) => {
      const a = s.admins.find((x) => x.id === admin.id);
      a.pass_hash = hash;
      a.must_change = 0;
      s.sessions = s.sessions.filter((x) => x.admin_id !== admin.id || x.token_hash === admin.tokenHash);
    });
    return { ok: true };
  }, { admin: true });

  // ================================================================ ADMIN — painel
  function setupChecklist(st) {
    const p = st.settings.property;
    const pr = st.settings.pricing;
    const items = [
      ['Cidade e estado', !!(p.city && p.state), 'propriedade'],
      ['Ponto aproximado no mapa', p.map && p.map.lat != null && p.map.lng != null, 'propriedade'],
      ['Número de WhatsApp para contato', !!(p.contact && p.contact.whatsapp), 'propriedade'],
      ['Capacidade máxima de hóspedes', !!(p.facts && p.facts.maxGuests), 'propriedade'],
      ['Quartos, camas e banheiros', !!(p.facts && p.facts.bedrooms && p.facts.beds && p.facts.bathrooms), 'propriedade'],
      ['Horários de check-in e check-out', !!(p.checkInTime && p.checkOutTime), 'propriedade'],
      ['Regras da casa', (p.rules || []).length > 0, 'propriedade'],
      ['Política de animais e de festas', !!(p.petsPolicy && p.partiesPolicy), 'propriedade'],
      ['Valor da diária (semana e fim de semana)', pr.weekdayRate != null && pr.weekendRate != null, 'precos'],
      ['Distâncias até as atrações próximas', (p.nearby || []).length > 0, 'propriedade'],
    ];
    return items.map(([label, done, tab]) => ({ label, done: !!done, tab }));
  }

  route('GET', '/api/admin/dashboard', async () => {
    const st = await storage.read();
    const today = todayIso();
    const year = today.slice(0, 4);
    const pending = st.bookings.filter((b) => b.status === 'pending').sort(byCreatedDesc).map((b) => bookingRow(st, b));
    const upcoming = st.bookings.filter((b) => b.status === 'confirmed' && b.check_out >= today)
      .sort((a, b) => (a.check_in > b.check_in ? 1 : a.check_in < b.check_in ? -1 : 0)).slice(0, 6).map((b) => bookingRow(st, b));
    const done = st.bookings.filter((b) => (b.status === 'confirmed' || b.status === 'completed') && b.check_in.slice(0, 4) === year);
    const revenue = done.reduce((s, b) => s + (b.total || 0), 0);
    const received = st.payments.filter((p) => String(p.paid_at).slice(0, 4) === year).reduce((s, p) => s + p.amount, 0);
    const nightsBooked = done.reduce((s, b) => s + diffDays(b.check_in, b.check_out), 0);
    return { today, pending, upcoming, year, confirmedCount: done.length, revenue, received, nightsBooked, checklist: setupChecklist(st) };
  }, { admin: true });

  route('GET', '/api/admin/bookings', async (req, { query }) => {
    const st = await storage.read();
    const status = query.get('status');
    const q = (query.get('q') || '').trim().toLowerCase();
    return st.bookings
      .filter((b) => !status || status === 'all' || b.status === status)
      .map((b) => bookingRow(st, b))
      .filter((r) => !q || [r.name, r.email, r.phone, r.code].some((x) => String(x || '').toLowerCase().includes(q)))
      .sort(byCreatedDesc)
      .slice(0, 500);
  }, { admin: true });

  route('GET', '/api/admin/bookings/:id', async (req, { params }) => loadBooking(await storage.read(), Number(params.id)), { admin: true });

  route('POST', '/api/admin/bookings/:id/status', async (req, { params }) => {
    const id = Number(params.id);
    const b = await readJson(req);
    const next = String(b.status || '');
    const note = v.str(b.note, { max: 500, field: 'Observação' });
    return storage.transact((st) => {
      const cur = findBooking(st, id);
      if (!(TRANSITIONS[cur.status] || []).includes(next)) throw new HttpError(422, 'Mudança de status não permitida.');
      if (next === 'confirmed' && B.hasConflict(st, cur.check_in, cur.check_out, { excludeBookingId: id })) {
        throw new HttpError(409, 'Não é possível confirmar: o período conflita com outra reserva confirmada, um bloqueio ou uma retenção ativa.');
      }
      const prev = cur.status;
      cur.status = next;
      if (next !== 'pending') cur.hold_until = null;
      cur.updated_at = nowSql();
      B.addHistory(st, id, `Status: ${STATUS_LABEL[prev]} → ${STATUS_LABEL[next]}`, note);
      return loadBooking(st, id);
    });
  }, { admin: true });

  route('PATCH', '/api/admin/bookings/:id', async (req, { params }) => {
    const id = Number(params.id);
    const b = await readJson(req);
    const adminNotes = 'adminNotes' in b ? v.str(b.adminNotes, { max: 4000, field: 'Anotações' }) : undefined;
    const total = 'total' in b ? v.money(b.total, { field: 'Valor combinado', nullable: true }) : undefined;
    return storage.transact((st) => {
      const cur = findBooking(st, id);
      if (adminNotes !== undefined) cur.admin_notes = adminNotes;
      if ('total' in b) {
        cur.total = total;
        cur.updated_at = nowSql();
        B.addHistory(st, id, 'Valor combinado alterado', total == null ? 'removido' : `R$ ${total.toFixed(2)}`);
      }
      return loadBooking(st, id);
    });
  }, { admin: true });

  // Reserva criada pelo administrador (ex.: combinada por telefone)
  route('POST', '/api/admin/bookings', async (req) => {
    const b = await readJson(req);
    const name = v.str(b.name, { required: true, max: 120, field: 'o nome' });
    const phone = v.str(b.phone, { max: 30, field: 'Telefone' }) || '-';
    const email = v.str(b.email, { max: 160, field: 'E-mail' }) || '-';
    const checkIn = v.date(b.checkIn, 'Data de entrada');
    const checkOut = v.date(b.checkOut, 'Data de saída');
    if (checkOut <= checkIn) throw new HttpError(422, 'A saída precisa ser depois da entrada.');
    const guests = v.int(b.guests, { min: 1, max: 99, field: 'Hóspedes' });
    const total = v.money(b.total, { field: 'Valor', nullable: true });
    const notes = v.str(b.notes, { max: 1500, field: 'Observações' });
    return storage.transact((st) => {
      if (B.hasConflict(st, checkIn, checkOut)) throw new HttpError(409, 'O período conflita com outra reserva, bloqueio ou retenção.');
      let q;
      try { q = B.quote(st, checkIn, checkOut, guests); } catch { q = {}; }
      const now = nowSql();
      const customerId = nextId(st, 'customers');
      st.customers.push({ id: customerId, name, phone, email, consent_at: now, anonymized: 0, created_at: now });
      const id = nextId(st, 'bookings');
      st.bookings.push({
        id, code: B.genCode(st), customer_id: customerId, check_in: checkIn, check_out: checkOut, guests, notes,
        status: 'confirmed', quote: q, total: total != null ? total : (q.priced ? q.total : null), hold_until: null,
        admin_notes: '', created_at: now, updated_at: now,
      });
      B.addHistory(st, id, 'Reserva criada pelo administrador', 'Status: Confirmada');
      return loadBooking(st, id);
    });
  }, { admin: true });

  route('POST', '/api/admin/bookings/:id/payments', async (req, { params }) => {
    const id = Number(params.id);
    const b = await readJson(req);
    const amount = v.money(b.amount, { field: 'Valor' });
    if (!(amount > 0)) throw new HttpError(422, 'Informe um valor maior que zero.');
    const method = v.str(b.method, { max: 60, field: 'Forma de pagamento' });
    const note = v.str(b.note, { max: 300, field: 'Observação' });
    const paidAt = b.paidAt ? v.date(b.paidAt, 'Data do pagamento') : todayIso();
    return storage.transact((st) => {
      findBooking(st, id);
      // provider/external_id: reservados para uma futura integração de pagamento online (ainda NÃO implementada)
      st.payments.push({ id: nextId(st, 'payments'), booking_id: id, amount, method, note, provider: 'manual', external_id: null, paid_at: paidAt });
      B.addHistory(st, id, 'Pagamento registrado', `R$ ${amount.toFixed(2)}${method ? ' · ' + method : ''}`);
      return loadBooking(st, id);
    });
  }, { admin: true });

  route('DELETE', '/api/admin/payments/:id', async (req, { params }) => storage.transact((st) => {
    const p = st.payments.find((x) => x.id === Number(params.id));
    if (!p) throw new HttpError(404, 'Pagamento não encontrado.');
    st.payments = st.payments.filter((x) => x.id !== p.id);
    B.addHistory(st, p.booking_id, 'Pagamento removido', `R$ ${p.amount.toFixed(2)}`);
    return loadBooking(st, p.booking_id);
  }), { admin: true });

  // LGPD: elimina os dados pessoais do hóspede, mantendo apenas o registro do período.
  route('POST', '/api/admin/bookings/:id/anonymize', async (req, { params }) => storage.transact((st) => {
    const id = Number(params.id);
    const bk = findBooking(st, id);
    const c = st.customers.find((x) => x.id === bk.customer_id);
    if (c) Object.assign(c, { name: 'Dados removidos (LGPD)', phone: '-', email: '-', anonymized: 1 });
    st.bookings.filter((x) => x.customer_id === bk.customer_id).forEach((x) => { x.notes = ''; });
    B.addHistory(st, id, 'Dados pessoais removidos a pedido do titular (LGPD)');
    return loadBooking(st, id);
  }), { admin: true });

  // ---------------------------------------------------------------- calendário
  route('GET', '/api/admin/calendar', async (req, { query }) => {
    const from = v.date(query.get('from'), 'Data inicial');
    const to = v.date(query.get('to'), 'Data final');
    const st = await storage.read();
    const bookings = st.bookings
      .filter((b) => b.check_out > from && b.check_in < to && ['pending', 'confirmed', 'completed'].includes(b.status))
      .sort((a, b) => (a.check_in > b.check_in ? 1 : a.check_in < b.check_in ? -1 : 0))
      .map((b) => ({ id: b.id, code: b.code, check_in: b.check_in, check_out: b.check_out, status: b.status, guests: b.guests,
        hold_until: b.hold_until, name: (st.customers.find((c) => c.id === b.customer_id) || {}).name }));
    const blocks = st.blocks.filter((k) => k.end_date > from && k.start_date < to)
      .sort((a, b) => (a.start_date > b.start_date ? 1 : a.start_date < b.start_date ? -1 : 0));
    return { bookings, blocks, today: todayIso() };
  }, { admin: true });

  route('POST', '/api/admin/blocks', async (req) => {
    const b = await readJson(req);
    const start = v.date(b.start, 'Data inicial');
    const lastNight = v.date(b.end, 'Data final');
    if (lastNight < start) throw new HttpError(422, 'A data final precisa ser igual ou posterior à inicial.');
    const end = addDays(lastNight, 1);
    const reason = v.str(b.reason, { max: 200, field: 'Motivo' });
    return storage.transact((st) => {
      const { bookings, blocks } = B.occupiedRanges(st, start, end);
      if (bookings.length) throw new HttpError(409, 'Já existe reserva confirmada ou retenção nesse período. Cancele-a antes de bloquear.');
      if (blocks.length) throw new HttpError(409, 'Parte desse período já está bloqueada.');
      const row = { id: nextId(st, 'blocks'), start_date: start, end_date: end, reason, created_at: nowSql() };
      st.blocks.push(row);
      return { id: row.id, start_date: start, end_date: end, reason };
    });
  }, { admin: true });

  route('DELETE', '/api/admin/blocks/:id', async (req, { params }) => storage.transact((st) => {
    st.blocks = st.blocks.filter((k) => k.id !== Number(params.id));
    return { ok: true };
  }), { admin: true });

  // ---------------------------------------------------------------- preços
  route('GET', '/api/admin/pricing', async () => {
    const st = await storage.read();
    return {
      pricing: st.settings.pricing,
      rules: [...st.priceRules].sort((a, b) => (a.start_date > b.start_date ? 1 : a.start_date < b.start_date ? -1 : a.id - b.id)),
    };
  }, { admin: true });

  route('PUT', '/api/admin/pricing', async (req) => {
    const b = await readJson(req);
    const pricing = {
      weekdayRate: v.money(b.weekdayRate, { field: 'Diária de semana', nullable: true }),
      weekendRate: v.money(b.weekendRate, { field: 'Diária de fim de semana', nullable: true }),
      weekendNights: v.list(b.weekendNights, (n) => v.int(n, { min: 0, max: 6, field: 'Noite de fim de semana' }), { max: 7 }),
      cleaningFee: v.money(b.cleaningFee || 0, { field: 'Taxa de limpeza' }),
      includedGuests: v.int(b.includedGuests, { min: 1, max: 99, field: 'Hóspedes incluídos', nullable: true }),
      extraGuestFee: v.money(b.extraGuestFee || 0, { field: 'Taxa por hóspede extra' }),
      discounts: v.list(b.discounts, (d) => ({
        minNights: v.int(d.minNights, { min: 2, max: 365, field: 'Noites mínimas do desconto' }),
        percent: v.int(d.percent, { min: 1, max: 90, field: 'Percentual de desconto' }),
      }), { max: 10 }),
      minNights: v.int(b.minNights || 1, { min: 1, max: 60, field: 'Estadia mínima' }),
      holdHours: v.int(b.holdHours || 0, { min: 0, max: 168, field: 'Retenção temporária' }),
    };
    await storage.transact((st) => { st.settings.pricing = pricing; });
    return { pricing };
  }, { admin: true });

  function readRule(b) {
    const rule = {
      name: v.str(b.name, { required: true, max: 80, field: 'o nome' }),
      kind: ['season', 'holiday', 'special'].includes(b.kind) ? b.kind : (() => { throw new HttpError(422, 'Tipo inválido.'); })(),
      start_date: v.date(b.start_date, 'Data inicial'),
      end_date: v.date(b.end_date, 'Data final'),
      nightly: v.money(b.nightly, { field: 'Diária' }),
      min_nights: v.int(b.min_nights, { min: 1, max: 60, field: 'Estadia mínima', nullable: true }),
    };
    if (rule.end_date < rule.start_date) throw new HttpError(422, 'A data final precisa ser igual ou posterior à inicial.');
    return rule;
  }

  route('POST', '/api/admin/price-rules', async (req) => {
    const r = readRule(await readJson(req));
    return storage.transact((st) => {
      const row = { id: nextId(st, 'priceRules'), ...r };
      st.priceRules.push(row);
      return row;
    });
  }, { admin: true });

  route('PUT', '/api/admin/price-rules/:id', async (req, { params }) => {
    const r = readRule(await readJson(req));
    const id = Number(params.id);
    return storage.transact((st) => {
      const row = st.priceRules.find((x) => x.id === id);
      if (row) Object.assign(row, r);
      return { id, ...r };
    });
  }, { admin: true });

  route('DELETE', '/api/admin/price-rules/:id', async (req, { params }) => storage.transact((st) => {
    st.priceRules = st.priceRules.filter((x) => x.id !== Number(params.id));
    return { ok: true };
  }), { admin: true });

  // ---------------------------------------------------------------- propriedade
  route('GET', '/api/admin/property', async () => (await storage.read()).settings.property, { admin: true });

  route('PUT', '/api/admin/property', async (req) => {
    const b = await readJson(req);
    const s = (x, max = 600, field = 'campo') => v.str(x, { max, field });
    const f = b.facts || {};
    const a = b.amenities || {};
    const lat = b.map && b.map.lat !== '' && b.map.lat != null ? Number(b.map.lat) : null;
    const lng = b.map && b.map.lng !== '' && b.map.lng != null ? Number(b.map.lng) : null;
    if ((lat != null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) || (lng != null && (!Number.isFinite(lng) || Math.abs(lng) > 180))) {
      throw new HttpError(422, 'Coordenadas do mapa inválidas.');
    }
    const property = {
      name: v.str(b.name, { required: true, max: 80, field: 'o nome da propriedade' }),
      tagline: s(b.tagline, 160, 'Frase de destaque'),
      intro: s(b.intro, 600, 'Apresentação'),
      description: s(b.description, 3000, 'Descrição'),
      city: s(b.city, 80, 'Cidade'),
      state: s(b.state, 40, 'Estado'),
      region: s(b.region, 120, 'Região'),
      map: { lat, lng, zoom: v.int(b.map && b.map.zoom || 13, { min: 8, max: 15, field: 'Zoom' }) },
      highlights: v.list(b.highlights, (h) => ({ title: s(h.title, 60, 'Título do diferencial'), text: s(h.text, 200, 'Texto do diferencial') }), { max: 8 })
        .filter((h) => h.title),
      facts: {
        maxGuests: v.int(f.maxGuests, { min: 1, max: 99, field: 'Capacidade', nullable: true }),
        bedrooms: v.int(f.bedrooms, { min: 0, max: 50, field: 'Quartos', nullable: true }),
        beds: s(f.beds, 200, 'Camas'),
        bathrooms: v.int(f.bathrooms, { min: 0, max: 50, field: 'Banheiros', nullable: true }),
        parkingSpots: v.int(f.parkingSpots, { min: 0, max: 50, field: 'Vagas', nullable: true }),
      },
      amenities: Object.fromEntries(['kitchen', 'airConditioning', 'leisure', 'bbq', 'pool', 'parking', 'wifi', 'linens', 'appliances']
        .map((k) => [k, s(a[k], 500, 'Comodidade')])),
      checkInTime: s(b.checkInTime, 40, 'Check-in'),
      checkOutTime: s(b.checkOutTime, 40, 'Check-out'),
      rules: v.list(b.rules, (r) => s(r, 300, 'Regra'), { max: 30 }).filter(Boolean),
      petsPolicy: s(b.petsPolicy, 500, 'Política de animais'),
      partiesPolicy: s(b.partiesPolicy, 500, 'Política de festas'),
      nearby: v.list(b.nearby, (n) => ({ name: s(n.name, 100, 'Local próximo'), distance: s(n.distance, 40, 'Distância'), kind: s(n.kind, 40, 'Tipo') }), { max: 30 })
        .filter((n) => n.name),
      faq: v.list(b.faq, (q) => ({ q: s(q.q, 200, 'Pergunta'), a: s(q.a, 1200, 'Resposta') }), { max: 30 }).filter((q) => q.q && q.a),
      contact: {
        whatsapp: s(b.contact && b.contact.whatsapp, 30, 'WhatsApp'),
        email: s(b.contact && b.contact.email, 160, 'E-mail'),
      },
      whatsappMessage: s(b.whatsappMessage, 300, 'Mensagem do WhatsApp'),
    };
    const wa = property.contact.whatsapp.replace(/\D/g, '');
    if (wa && (wa.length < 12 || wa.length > 13)) throw new HttpError(422, 'Informe o WhatsApp com código do país e DDD. Ex.: 55 81 99999-9999');
    await storage.transact((st) => { st.settings.property = property; });
    return property;
  }, { admin: true });

  // ---------------------------------------------------------------- fotos
  route('GET', '/api/admin/photos', async () => [...(await storage.read()).photos].sort(photoSort), { admin: true });

  route('POST', '/api/admin/photos', async (req) => {
    const type = String(req.headers.get('content-type') || '');
    const ext = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }[type];
    if (!ext) throw new HttpError(415, 'Envie uma imagem JPG, PNG ou WEBP.');
    const buf = await readBinary(req, MAX_PHOTO_BYTES);
    // confere a assinatura do arquivo (não confia só no cabeçalho)
    const sig = buf.subarray(0, 12);
    const valid = (ext === '.jpg' && sig[0] === 0xff && sig[1] === 0xd8) ||
      (ext === '.png' && sig.toString('hex', 0, 4) === '89504e47') ||
      (ext === '.webp' && sig.toString('ascii', 0, 4) === 'RIFF' && sig.toString('ascii', 8, 12) === 'WEBP');
    if (!valid) throw new HttpError(415, 'O arquivo enviado não é uma imagem válida.');
    const cat = req.headers.get('x-category');
    const category = CATEGORIES.includes(cat) ? cat : 'outros';
    let caption = '';
    try { caption = decodeURIComponent(String(req.headers.get('x-caption') || '')).slice(0, 160); } catch { /* ignora */ }
    const name = crypto.randomBytes(10).toString('hex') + ext;
    await storage.putFile(name, buf, type);
    return storage.transact((st) => {
      const sort = st.photos.reduce((m, p) => Math.max(m, p.sort), 0) + 1;
      const row = { id: nextId(st, 'photos'), file: '/uploads/' + name, category, caption, sort, is_hero: 0 };
      st.photos.push(row);
      return row;
    });
  }, { admin: true });

  route('PATCH', '/api/admin/photos/:id', async (req, { params }) => {
    const id = Number(params.id);
    const b = await readJson(req);
    const caption = 'caption' in b ? v.str(b.caption, { max: 160, field: 'Legenda' }) : undefined;
    return storage.transact((st) => {
      const p = st.photos.find((x) => x.id === id);
      if (!p) throw new HttpError(404, 'Foto não encontrada.');
      if (caption !== undefined) p.caption = caption;
      if ('category' in b && CATEGORIES.includes(b.category)) p.category = b.category;
      if (b.is_hero === true) st.photos.forEach((x) => { x.is_hero = x.id === id ? 1 : 0; });
      return { ...p };
    });
  }, { admin: true });

  route('POST', '/api/admin/photos/order', async (req) => {
    const b = await readJson(req);
    const ids = v.list(b.ids, (x) => v.int(x, { min: 1, max: 1e9, field: 'Foto' }), { max: 500 });
    await storage.transact((st) => {
      ids.forEach((id, i) => { const p = st.photos.find((x) => x.id === id); if (p) p.sort = i; });
    });
    return { ok: true };
  }, { admin: true });

  route('DELETE', '/api/admin/photos/:id', async (req, { params }) => {
    const removed = await storage.transact((st) => {
      const p = st.photos.find((x) => x.id === Number(params.id));
      if (!p) throw new HttpError(404, 'Foto não encontrada.');
      st.photos = st.photos.filter((x) => x.id !== p.id);
      return p;
    });
    if (removed.file.startsWith('/uploads/')) await storage.deleteFile(removed.file.slice('/uploads/'.length)).catch(() => {});
    return { ok: true };
  }, { admin: true });

  // ================================================================ despacho
  async function handle(req, { ip = 'unknown' } = {}) {
    const url = new URL(req.url);
    const pathname = url.pathname;

    // Fotos enviadas pelo painel
    if (pathname.startsWith('/uploads/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(405, { error: 'Método não permitido' }, SECURITY_HEADERS);
      const name = pathname.slice('/uploads/'.length);
      const f = /^[a-f0-9]{20}\.(jpg|png|webp)$/.test(name) ? await storage.getFile(name) : null;
      if (!f) return json(404, { error: 'Arquivo não encontrado.' }, SECURITY_HEADERS);
      return new Response(req.method === 'HEAD' ? null : f.data, {
        status: 200,
        headers: { ...SECURITY_HEADERS, 'Content-Type': f.type, 'Cache-Control': 'public, max-age=2592000, immutable' },
      });
    }

    const ctx = { query: url.searchParams, params: {}, headers: { ...SECURITY_HEADERS }, admin: null, ip, secure: url.protocol === 'https:' };
    try {
      const r = routes.find((rt) => rt.method === req.method && rt.re.test(pathname));
      if (!r) throw new HttpError(404, 'Rota não encontrada.');
      const m = pathname.match(r.re);
      r.keys.forEach((k, i) => { ctx.params[k] = m[i + 1]; });

      // Proteção contra CSRF: chamadas que alteram dados precisam vir da mesma origem.
      if (req.method !== 'GET') {
        const origin = req.headers.get('origin');
        if (origin) {
          let same = false;
          try { same = new URL(origin).host === url.host; } catch { /* cai no erro */ }
          if (!same) throw new HttpError(403, 'Origem não permitida.');
        }
      }
      if (r.admin) {
        ctx.admin = auth.currentAdmin(await storage.read(), req);
        if (!ctx.admin) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
        const allowedWhileMustChange = ['/api/admin/me', '/api/admin/password'];
        if (ctx.admin.must_change && !allowedWhileMustChange.includes(pathname)) throw new HttpError(403, 'Defina uma nova senha para continuar.');
      }
      const out = await r.handler(req, ctx);
      return json(200, out, ctx.headers);
    } catch (e) {
      if (e instanceof HttpError) return json(e.status, { error: e.message, ...(e.extra || {}) }, ctx.headers);
      console.error(e);
      return json(500, { error: 'Erro interno. Tente novamente.' }, ctx.headers);
    }
  }

  return { handle };
}

module.exports = { createApp };
