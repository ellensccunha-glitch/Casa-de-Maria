/* Casa de Maria — painel administrativo */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (n) => n == null ? '—' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const br = (iso) => iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—';
  const brShort = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: 'UTC' }).replace('.', '');
  const brDateTime = (sql) => { if (!sql) return ''; const d = new Date(sql.replace(' ', 'T') + 'Z'); return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }); };
  const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const nightsOf = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
  const STATUS = { pending: 'Aguardando confirmação', confirmed: 'Confirmada', declined: 'Recusada', cancelled: 'Cancelada', completed: 'Concluída' };
  const badge = (s) => `<span class="status s-${s}">${STATUS[s]}</span>`;
  const CATS = { externa: 'Fachada e área externa', lazer: 'Piscina e lazer', sala: 'Salas', cozinha: 'Cozinha', quartos: 'Quartos', banheiros: 'Banheiros', varanda: 'Varandas e vistas', outros: 'Outros espaços' };

  async function api(url, { method = 'GET', body, raw, headers = {} } = {}) {
    const opt = { method, headers: { ...headers } };
    if (raw) opt.body = raw;
    else if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    const res = await fetch(url, opt);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.endsWith('/login')) { showLogin(); throw new Error(data.error || 'Sessão expirada.'); }
    if (res.status === 403 && /nova senha/.test(data.error || '')) { showMustChange(); throw new Error(data.error); }
    if (!res.ok) throw new Error(data.error || 'Algo deu errado.');
    return data;
  }

  // Reduz fotos grandes no próprio navegador antes do envio (o servidor aceita até ~4,5 MB).
  // Fotos já pequenas seguem como estão, sem perda de qualidade.
  const MAX_UPLOAD = 4 * 1024 * 1024;
  const MAX_SIDE = 2400;
  async function shrinkImage(file) {
    if (file.size <= MAX_UPLOAD) return file;
    const bmp = await createImageBitmap(file);
    for (const [side, quality] of [[MAX_SIDE, 0.86], [2000, 0.82], [1600, 0.8]]) {
      const scale = Math.min(1, side / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', quality));
      if (blob && blob.size <= MAX_UPLOAD) return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
    }
    throw new Error(`A foto "${file.name}" é grande demais, mesmo reduzida.`);
  }

  let toastT;
  function toast(msg, error = false) {
    const t = $('#toast'); t.textContent = msg; t.classList.toggle('is-error', error); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200);
  }
  const fail = (e) => toast(e.message, true);

  // ============================================================ sessão
  function show(id) { ['#loginView', '#mustChangeView', '#appView'].forEach((v) => { $(v).hidden = v !== id; }); }
  function showLogin() { show('#loginView'); setTimeout(() => $('#loginForm').username.focus(), 30); }
  function showMustChange() { show('#mustChangeView'); }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target; const err = $('#loginError'); err.hidden = true;
    try {
      const r = await api('/api/admin/login', { method: 'POST', body: { username: f.username.value, password: f.password.value } });
      f.reset();
      if (r.mustChange) showMustChange(); else startApp();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  $('#mustChangeForm').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target; const err = $('.alert', f); err.hidden = true;
    if (f.next.value !== f.confirm.value) { err.textContent = 'As senhas não conferem.'; err.hidden = false; return; }
    try { await api('/api/admin/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } }); f.reset(); toast('Senha atualizada.'); startApp(); }
    catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  $('#logoutBtn').addEventListener('click', async () => { await api('/api/admin/logout', { method: 'POST' }).catch(() => {}); showLogin(); });

  $('#sideToggle').addEventListener('click', () => $('#side').classList.toggle('is-open'));

  (async () => {
    try { const me = await api('/api/admin/me'); if (me.mustChange) showMustChange(); else startApp(); }
    catch { /* showLogin já foi chamado */ }
  })();

  // ============================================================ roteamento
  const VIEWS = { inicio: viewHome, reservas: viewBookings, calendario: viewCalendar, precos: viewPricing, propriedade: viewProperty, fotos: viewPhotos, conta: viewAccount };
  function startApp() { show('#appView'); route(); }
  window.addEventListener('hashchange', route);
  async function route() {
    if ($('#appView').hidden) return;
    const name = (location.hash.slice(1) || 'inicio').split('?')[0];
    const fn = VIEWS[name] || viewHome;
    $$('.side__nav a').forEach((a) => a.classList.toggle('is-active', a.dataset.view === name));
    $('#side').classList.remove('is-open');
    const main = $('#main');
    main.innerHTML = '<p class="muted">Carregando…</p>';
    try { await fn(main); } catch (e) { main.innerHTML = `<p class="alert">${esc(e.message)}</p>`; }
    main.focus({ preventScroll: true });
    refreshBadge();
  }
  async function refreshBadge() {
    try {
      const list = await api('/api/admin/bookings?status=pending');
      $('#pendingBadge').textContent = list.length; $('#pendingBadge').hidden = !list.length;
    } catch { /* ignora */ }
  }

  // ============================================================ visão geral
  async function viewHome(main) {
    const d = await api('/api/admin/dashboard');
    const done = d.checklist.filter((c) => c.done).length;
    const pct = Math.round(done / d.checklist.length * 100);
    main.innerHTML = `
      <div class="head"><div><h1>Olá! Tudo em ordem por aqui.</h1><p>${new Date(d.today + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })}</p></div>
        <a class="b b--primary" href="#calendario">Abrir calendário</a></div>
      <div class="stats">
        <div class="stat ${d.pending.length ? 'stat--alert' : ''}"><span>Aguardando confirmação</span><strong>${d.pending.length}</strong></div>
        <div class="stat"><span>Reservas em ${d.year}</span><strong>${d.confirmedCount}</strong></div>
        <div class="stat"><span>Noites reservadas</span><strong>${d.nightsBooked}</strong></div>
        <div class="stat"><span>Recebido em ${d.year}</span><strong>${brl(d.received)}</strong></div>
      </div>
      <div class="cols">
        <div>
          <div class="card"><div class="card__head"><h2>Solicitações novas</h2><a href="#reservas" class="b b--sm">Ver todas</a></div>
            ${bookingTable(d.pending, 'Nenhuma solicitação aguardando resposta.')}</div>
          <div class="card"><div class="card__head"><h2>Próximas hospedagens</h2></div>
            ${bookingTable(d.upcoming, 'Nenhuma hospedagem confirmada pela frente.')}</div>
        </div>
        <div class="card">
          <h2>Configuração do site</h2>
          <p class="muted">${done} de ${d.checklist.length} itens preenchidos. O que estiver vazio simplesmente não aparece no site.</p>
          <div class="progress"><b style="width:${pct}%"></b></div>
          <ul class="check-list">${d.checklist.map((c) => `<li class="${c.done ? 'done' : ''}"><i>${c.done ? '✓' : ''}</i><span>${esc(c.label)}</span>${c.done ? '' : `<a href="#${c.tab}">Preencher</a>`}</li>`).join('')}</ul>
        </div>
      </div>`;
    bindRows(main);
  }

  function bookingTable(list, emptyMsg) {
    if (!list.length) return `<p class="empty">${emptyMsg}</p>`;
    return `<div class="table-wrap"><table><thead><tr><th>Hóspede</th><th>Período</th><th>Status</th><th class="num">Valor</th></tr></thead><tbody>
      ${list.map((b) => `<tr class="row" data-id="${b.id}">
        <td><strong>${esc(b.name)}</strong><small>${esc(b.code)} · ${b.guests} hósp.</small></td>
        <td>${brShort(b.check_in)} → ${brShort(b.check_out)}<small>${nightsOf(b.check_in, b.check_out)} noites</small></td>
        <td>${badge(b.status)}${b.status === 'pending' && b.hold_until ? '<small>com retenção</small>' : ''}</td>
        <td class="num">${brl(b.total)}${b.paid ? `<small>pago ${brl(b.paid)}</small>` : ''}</td></tr>`).join('')}
    </tbody></table></div>`;
  }
  function bindRows(root) { $$('tr.row', root).forEach((tr) => tr.addEventListener('click', () => openBooking(Number(tr.dataset.id)))); }

  // ============================================================ reservas
  async function viewBookings(main) {
    let status = 'all'; let q = '';
    main.innerHTML = `
      <div class="head"><div><h1>Reservas</h1><p>Solicitações recebidas pelo site e reservas lançadas por você.</p></div>
        <button class="b b--primary" id="newBooking">+ Nova reserva manual</button></div>
      <div class="filters">
        <div class="seg" id="seg">${[['all', 'Todas'], ['pending', 'Aguardando'], ['confirmed', 'Confirmadas'], ['completed', 'Concluídas'], ['declined', 'Recusadas'], ['cancelled', 'Canceladas']]
          .map(([k, l]) => `<button data-s="${k}" class="${k === 'all' ? 'is-on' : ''}">${l}</button>`).join('')}</div>
        <input class="in" id="search" placeholder="Buscar por nome, e-mail, telefone ou código">
      </div>
      <div class="card" id="list"></div>`;
    const load = async () => {
      const list = await api(`/api/admin/bookings?status=${status}&q=${encodeURIComponent(q)}`);
      $('#list').innerHTML = bookingTable(list, 'Nenhuma reserva encontrada.'); bindRows($('#list'));
    };
    $('#seg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; status = b.dataset.s; $$('#seg button').forEach((x) => x.classList.toggle('is-on', x === b)); load().catch(fail); });
    let t; $('#search').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { q = e.target.value; load().catch(fail); }, 250); });
    $('#newBooking').addEventListener('click', () => manualBooking());
    await load();
  }

  // ---------- gaveta
  function openDrawer(html) {
    $('#drawerBody').innerHTML = html; const d = $('#drawer'); d.hidden = false; document.body.style.overflow = 'hidden';
  }
  function closeDrawer() { $('#drawer').hidden = true; document.body.style.overflow = ''; }
  $('#drawer').addEventListener('click', (e) => { if (e.target.id === 'drawer' || e.target.closest('[data-close]')) closeDrawer(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#drawer').hidden) closeDrawer(); });

  async function openBooking(id) {
    const b = await api(`/api/admin/bookings/${id}`).catch(fail); if (!b) return;
    renderBooking(b);
  }

  function renderBooking(b) {
    const nights = nightsOf(b.check_in, b.check_out);
    const q = b.quote || {};
    const pending = b.total != null ? Math.max(0, b.total - b.paid) : null;
    const phoneDigits = String(b.phone).replace(/\D/g, '');
    const waNum = phoneDigits.length <= 11 ? '55' + phoneDigits : phoneDigits;
    const actions = {
      pending: [['confirmed', 'Confirmar reserva', 'b--ok'], ['declined', 'Recusar', 'b--danger'], ['cancelled', 'Cancelar', '']],
      confirmed: [['completed', 'Marcar como concluída', ''], ['cancelled', 'Cancelar reserva', 'b--danger'], ['pending', 'Voltar para aguardando', '']],
      declined: [['pending', 'Reabrir solicitação', '']], cancelled: [['pending', 'Reabrir', '']], completed: [['confirmed', 'Desfazer conclusão', '']],
    }[b.status];
    openDrawer(`
      ${badge(b.status)}
      <h2>${esc(b.name)}</h2>
      <p class="muted">${esc(b.code)} · recebida em ${brDateTime(b.created_at)}</p>
      <dl class="kv">
        <dt>Entrada</dt><dd>${br(b.check_in)}</dd>
        <dt>Saída</dt><dd>${br(b.check_out)} · ${nights} noite${nights > 1 ? 's' : ''}</dd>
        <dt>Hóspedes</dt><dd>${b.guests}</dd>
        <dt>Telefone</dt><dd>${esc(b.phone)}${!b.anonymized && phoneDigits.length >= 10 ? ` · <a href="https://wa.me/${waNum}" target="_blank" rel="noopener">abrir WhatsApp</a>` : ''}</dd>
        <dt>E-mail</dt><dd>${b.anonymized || b.email === '-' ? esc(b.email) : `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>`}</dd>
        ${b.notes ? `<dt>Observações</dt><dd>${esc(b.notes)}</dd>` : ''}
        ${b.hold_until && b.status === 'pending' ? `<dt>Retenção</dt><dd>Datas retidas até ${brDateTime(b.hold_until)}</dd>` : ''}
      </dl>
      <div class="box"><h3>Status</h3>
        <div class="actions">${actions.map(([s, l, c]) => `<button class="b b--sm ${c}" data-status="${s}">${l}</button>`).join('')}</div>
        ${b.status === 'pending' ? '<p class="muted" style="margin:10px 0 0;font-size:13px">Ao confirmar, as datas ficam bloqueadas no calendário. O sistema impede a confirmação se houver conflito.</p>' : ''}
      </div>
      <div class="box"><h3>Valores</h3>
        ${q.priced ? `${(q.lines || []).map((l) => `<div class="money-row"><span>${esc(l.label)} · ${brl(l.rate)} × ${l.nights}</span><span>${brl(l.subtotal)}</span></div>`).join('')}
          ${(q.fees || []).map((f) => `<div class="money-row"><span>${esc(f.label)}</span><span>${brl(f.amount)}</span></div>`).join('')}
          ${q.discount ? `<div class="money-row"><span>${esc(q.discount.label)}</span><span>− ${brl(q.discount.amount)}</span></div>` : ''}
          <div class="money-row total"><span>Estimativa no momento do pedido</span><span>${brl(q.total)}</span></div>` : '<p class="muted" style="margin:0 0 8px">Sem estimativa automática (valores não estavam configurados).</p>'}
        <label class="f" style="margin-top:14px"><span>Valor combinado <em>(pode ajustar)</em></span>
          <div style="display:flex;gap:8px"><input class="in" id="totalIn" type="number" min="0" step="0.01" value="${b.total ?? ''}"><button class="b" id="saveTotal">Salvar</button></div></label>
        <div class="money-row"><span>Pago</span><span>${brl(b.paid)}</span></div>
        <div class="money-row total"><span>Pendente</span><span>${pending == null ? '—' : brl(pending)}</span></div>
      </div>
      <div class="box"><h3>Pagamentos</h3>
        ${b.payments.length ? b.payments.map((p) => `<div class="money-row"><span>${br(p.paid_at)} · ${esc(p.method || 'sem forma informada')}${p.note ? ` · ${esc(p.note)}` : ''}</span><span>${brl(p.amount)} <button class="linkish" data-delpay="${p.id}">remover</button></span></div>`).join('') : '<p class="muted" style="margin:0">Nenhum pagamento registrado.</p>'}
        <form class="pay-form" id="payForm">
          <input class="in" name="amount" type="number" min="0.01" step="0.01" placeholder="Valor" required>
          <select class="in" name="method"><option value="">Forma</option><option>Pix</option><option>Transferência</option><option>Dinheiro</option><option>Cartão</option><option>Outro</option></select>
          <input class="in" name="paidAt" type="date" value="${new Date().toISOString().slice(0, 10)}">
          <button class="b b--primary">Registrar</button>
          <input class="in" name="note" placeholder="Observação (ex.: sinal de 50%)" style="grid-column:1/-1">
        </form>
      </div>
      <div class="box"><h3>Anotações internas</h3>
        <textarea class="in" id="adminNotes" rows="3" placeholder="Visível só para você">${esc(b.admin_notes)}</textarea>
        <div style="margin-top:8px"><button class="b b--sm" id="saveNotes">Salvar anotações</button></div>
      </div>
      <div class="box"><h3>Histórico</h3>
        <ul class="history">${b.history.map((h) => `<li>${esc(h.action)}${h.detail ? ` — ${esc(h.detail)}` : ''}<small>${brDateTime(h.at)}</small></li>`).join('')}</ul>
      </div>
      ${b.anonymized ? '' : '<button class="linkish" id="anon">Remover dados pessoais deste hóspede (pedido LGPD)</button>'}
    `);
    const body = $('#drawerBody');
    const reload = (nb) => { renderBooking(nb); if (!location.hash.startsWith('#calendario')) route(); else route(); };
    $$('[data-status]', body).forEach((btn) => btn.addEventListener('click', async () => {
      const s = btn.dataset.status;
      if ((s === 'cancelled' || s === 'declined') && !confirm(`${s === 'declined' ? 'Recusar' : 'Cancelar'} esta ${b.status === 'pending' ? 'solicitação' : 'reserva'}? As datas voltam a ficar livres.`)) return;
      try { const nb = await api(`/api/admin/bookings/${b.id}/status`, { method: 'POST', body: { status: s } }); toast(`Status: ${STATUS[s]}`); reload(nb); } catch (e) { fail(e); }
    }));
    $('#saveTotal').addEventListener('click', async () => {
      try { const nb = await api(`/api/admin/bookings/${b.id}`, { method: 'PATCH', body: { total: $('#totalIn').value } }); toast('Valor atualizado.'); reload(nb); } catch (e) { fail(e); }
    });
    $('#saveNotes').addEventListener('click', async () => {
      try { await api(`/api/admin/bookings/${b.id}`, { method: 'PATCH', body: { adminNotes: $('#adminNotes').value } }); toast('Anotações salvas.'); } catch (e) { fail(e); }
    });
    $('#payForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target;
      try { const nb = await api(`/api/admin/bookings/${b.id}/payments`, { method: 'POST', body: { amount: f.amount.value, method: f.method.value, paidAt: f.paidAt.value, note: f.note.value } }); toast('Pagamento registrado.'); reload(nb); } catch (ex) { fail(ex); }
    });
    $$('[data-delpay]', body).forEach((x) => x.addEventListener('click', async () => {
      if (!confirm('Remover este pagamento?')) return;
      try { const nb = await api(`/api/admin/payments/${x.dataset.delpay}`, { method: 'DELETE' }); reload(nb); } catch (e) { fail(e); }
    }));
    const anon = $('#anon');
    if (anon) anon.addEventListener('click', async () => {
      if (!confirm('Isso apaga definitivamente nome, telefone, e-mail e observações deste hóspede. O período e os valores continuam registrados. Continuar?')) return;
      try { const nb = await api(`/api/admin/bookings/${b.id}/anonymize`, { method: 'POST' }); toast('Dados pessoais removidos.'); reload(nb); } catch (e) { fail(e); }
    });
  }

  function manualBooking(range) {
    openDrawer(`
      <p class="muted">Para hospedagens combinadas por telefone ou outros canais</p>
      <h2>Nova reserva</h2>
      <form id="mbForm" style="margin-top:20px">
        <label class="f"><span>Nome do hóspede</span><input name="name" required></label>
        <div class="grid2">
          <label class="f"><span>Telefone</span><input name="phone"></label>
          <label class="f"><span>E-mail</span><input name="email" type="email"></label>
          <label class="f"><span>Entrada</span><input name="checkIn" type="date" required value="${range ? range[0] : ''}"></label>
          <label class="f"><span>Saída</span><input name="checkOut" type="date" required value="${range ? addDays(range[1], 1) : ''}"></label>
          <label class="f"><span>Hóspedes</span><input name="guests" type="number" min="1" value="2" required></label>
          <label class="f"><span>Valor combinado <em>(opcional)</em></span><input name="total" type="number" min="0" step="0.01" placeholder="Usa a tabela se vazio"></label>
        </div>
        <label class="f"><span>Observações</span><textarea name="notes" rows="3"></textarea></label>
        <p class="alert" hidden></p>
        <button class="b b--primary b--block">Criar reserva confirmada</button>
      </form>`);
    $('#mbForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.alert', f); err.hidden = true;
      try {
        const nb = await api('/api/admin/bookings', { method: 'POST', body: Object.fromEntries(new FormData(f)) });
        toast('Reserva criada.'); renderBooking(nb); route();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  }

  // ============================================================ calendário
  let calMonth = null;
  async function viewCalendar(main) {
    const now = new Date();
    if (!calMonth) calMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
    let sel = []; // [inicio, fim] inclusivos
    main.innerHTML = `
      <div class="head"><div><h1>Calendário</h1><p>Clique em um dia e depois em outro para selecionar um período e bloquear ou lançar uma reserva.</p></div></div>
      <div class="card">
        <div class="acal__bar">
          <button class="b b--sm" id="cPrev">←</button><h2 id="cTitle"></h2><button class="b b--sm" id="cNext">→</button>
          <button class="b b--sm b--ghost" id="cToday">Hoje</button>
        </div>
        <div class="acal" id="acal"></div>
        <div class="acal__legend">
          <span><i style="background:var(--ok-bg)"></i>Confirmada</span>
          <span><i style="background:var(--warn-bg)"></i>Aguardando (não bloqueia, exceto com retenção)</span>
          <span><i style="background:repeating-linear-gradient(135deg,var(--bad-bg) 0 4px,#fff 4px 7px)"></i>Bloqueio manual</span>
        </div>
        <div class="selbar" id="selbar" hidden>
          <strong id="selLabel"></strong>
          <input class="in" id="blockReason" placeholder="Motivo do bloqueio (opcional)">
          <button class="b" id="doBlock">Bloquear período</button>
          <button class="b" id="doBook">Lançar reserva</button>
          <button class="linkish" id="selClear" style="color:#cfe0c9">limpar</button>
        </div>
      </div>`;

    let data = { bookings: [], blocks: [], today: '' };
    const iso = (d) => d.toISOString().slice(0, 10);
    async function load() {
      const start = new Date(calMonth); start.setUTCDate(1 - start.getUTCDay());
      const from = iso(start); const to = addDays(from, 42);
      data = await api(`/api/admin/calendar?from=${from}&to=${to}`);
      paint(from);
    }
    function paint(from) {
      const t0 = calMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      $('#cTitle').textContent = t0.charAt(0).toUpperCase() + t0.slice(1);
      let html = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map((d) => `<div class="acal__dow">${d}</div>`).join('');
      const [s0, s1] = sel.length === 2 ? sel : [sel[0], sel[0]];
      for (let i = 0; i < 42; i++) {
        const d = addDays(from, i);
        const out = Number(d.slice(5, 7)) !== calMonth.getUTCMonth() + 1;
        const evs = [];
        for (const b of data.bookings) if (d >= b.check_in && d < b.check_out) {
          const hold = b.status === 'pending' && b.hold_until && new Date(b.hold_until.replace(' ', 'T') + 'Z') > new Date();
          evs.push(`<div class="ev ev--${b.status} ${hold ? 'ev--hold' : ''}" data-b="${b.id}" title="${esc(b.name)} · ${STATUS[b.status]}">${d === b.check_in ? '→ ' : ''}${esc(b.name.split(' ')[0])}</div>`);
        }
        for (const k of data.blocks) if (d >= k.start_date && d < k.end_date) evs.push(`<div class="ev ev--block" data-k="${k.id}" title="Bloqueado${k.reason ? ': ' + esc(k.reason) : ''}">Bloqueado${k.reason ? ' · ' + esc(k.reason) : ''}</div>`);
        const isSel = sel.length && d >= s0 && d <= s1;
        html += `<div class="acal__day ${out ? 'is-out' : ''} ${d < data.today ? 'is-past' : ''} ${d === data.today ? 'is-today' : ''} ${isSel ? 'is-sel' : ''}" data-d="${d}"><span class="acal__n">${Number(d.slice(8))}</span>${evs.join('')}</div>`;
      }
      $('#acal').innerHTML = html;
      const bar = $('#selbar');
      if (sel.length) {
        const a = sel[0]; const b = sel[1] || sel[0];
        $('#selLabel').textContent = a === b ? `${br(a)} (1 noite)` : `${br(a)} a ${br(b)} · ${nightsOf(a, b) + 1} noites`;
        bar.hidden = false;
      } else bar.hidden = true;
    }

    $('#acal').addEventListener('click', async (e) => {
      const ev = e.target.closest('.ev');
      if (ev && ev.dataset.b) { openBooking(Number(ev.dataset.b)); return; }
      if (ev && ev.dataset.k) {
        const k = data.blocks.find((x) => x.id === Number(ev.dataset.k));
        if (confirm(`Desbloquear ${br(k.start_date)} a ${br(addDays(k.end_date, -1))}?`)) {
          try { await api(`/api/admin/blocks/${k.id}`, { method: 'DELETE' }); toast('Período desbloqueado.'); await load(); } catch (ex) { fail(ex); }
        }
        return;
      }
      const day = e.target.closest('.acal__day'); if (!day) return;
      const d = day.dataset.d;
      if (sel.length !== 1 || d < sel[0]) sel = [d]; else sel = [sel[0], d];
      paint($('.acal__day').dataset.d);
    });
    $('#cPrev').addEventListener('click', () => { calMonth.setUTCMonth(calMonth.getUTCMonth() - 1); load().catch(fail); });
    $('#cNext').addEventListener('click', () => { calMonth.setUTCMonth(calMonth.getUTCMonth() + 1); load().catch(fail); });
    $('#cToday').addEventListener('click', () => { calMonth = new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)); load().catch(fail); });
    $('#selClear').addEventListener('click', () => { sel = []; paint($('.acal__day').dataset.d); });
    $('#doBlock').addEventListener('click', async () => {
      const [a, b = a] = sel;
      try { await api('/api/admin/blocks', { method: 'POST', body: { start: a, end: b, reason: $('#blockReason').value } }); toast('Período bloqueado.'); sel = []; $('#blockReason').value = ''; await load(); }
      catch (ex) { fail(ex); }
    });
    $('#doBook').addEventListener('click', () => { const [a, b = a] = sel; manualBooking([a, b]); });
    await load();
  }

  // ============================================================ preços
  async function viewPricing(main) {
    const { pricing: p, rules } = await api('/api/admin/pricing');
    const days = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    main.innerHTML = `
      <div class="head"><div><h1>Preços</h1><p>Diárias, taxas, descontos e preços especiais. Tudo é usado automaticamente na simulação do site.</p></div></div>
      <form id="priceForm">
        <div class="card"><h2>Diárias padrão</h2><p class="muted">Valem para qualquer noite sem preço especial.</p>
          <div class="grid2">
            <label class="f"><span>Diária em dia de semana (R$)</span><input name="weekdayRate" type="number" min="0" step="0.01" value="${p.weekdayRate ?? ''}" placeholder="Ex.: 450"></label>
            <label class="f"><span>Diária de fim de semana (R$)</span><input name="weekendRate" type="number" min="0" step="0.01" value="${p.weekendRate ?? ''}"></label>
          </div>
          <span class="f"><span>Noites cobradas como fim de semana</span></span>
          <div class="chips">${days.map((d, i) => `<label class="chip"><input type="checkbox" name="wk" value="${i}" ${p.weekendNights.includes(i) ? 'checked' : ''}>${d}</label>`).join('')}</div>
          <div class="grid2">
            <label class="f"><span>Estadia mínima (noites)</span><input name="minNights" type="number" min="1" value="${p.minNights}"></label>
            <label class="f"><span>Retenção temporária de datas (horas)</span><input name="holdHours" type="number" min="0" max="168" value="${p.holdHours}">
              <small>0 = solicitações não bloqueiam datas até você confirmar. Acima de 0, o pedido segura as datas por esse tempo.</small></label>
          </div>
        </div>
        <div class="card"><h2>Taxas adicionais</h2>
          <div class="grid3">
            <label class="f"><span>Taxa de limpeza (R$)</span><input name="cleaningFee" type="number" min="0" step="0.01" value="${p.cleaningFee || 0}"></label>
            <label class="f"><span>Hóspedes incluídos na diária</span><input name="includedGuests" type="number" min="1" value="${p.includedGuests ?? ''}" placeholder="Sem limite"></label>
            <label class="f"><span>Por hóspede extra, por noite (R$)</span><input name="extraGuestFee" type="number" min="0" step="0.01" value="${p.extraGuestFee || 0}"></label>
          </div>
        </div>
        <div class="card"><h2>Descontos para estadias longas</h2><p class="muted">Aplicado sobre o valor das diárias. Vale o maior desconto que se encaixar.</p>
          <div class="list-ed" id="discList"></div>
          <button type="button" class="b b--sm" id="addDisc">+ Adicionar desconto</button>
        </div>
        <div class="save-bar"><button class="b b--primary">Salvar preços</button></div>
      </form>

      <div class="card"><div class="card__head"><div><h2>Temporadas, feriados e datas especiais</h2>
        <p class="muted" style="margin:4px 0 0">Prioridade: data especial › feriado › temporada › diária padrão.</p></div></div>
        <div class="table-wrap"><table><thead><tr><th>Nome</th><th>Tipo</th><th>Período</th><th class="num">Diária</th><th>Mín.</th><th></th></tr></thead>
          <tbody id="rulesBody"></tbody></table></div>
        <form id="ruleForm" class="grid3" style="margin-top:18px;align-items:end">
          <label class="f"><span>Nome</span><input name="name" placeholder="Ex.: Réveillon" required></label>
          <label class="f"><span>Tipo</span><select name="kind"><option value="season">Temporada</option><option value="holiday">Feriado</option><option value="special">Data especial</option></select></label>
          <label class="f"><span>Diária (R$)</span><input name="nightly" type="number" min="0" step="0.01" required></label>
          <label class="f"><span>Primeira noite</span><input name="start_date" type="date" required></label>
          <label class="f"><span>Última noite</span><input name="end_date" type="date" required></label>
          <label class="f"><span>Estadia mínima <em>(opcional)</em></span><input name="min_nights" type="number" min="1"></label>
          <div><input type="hidden" name="id"><button class="b b--primary" id="ruleSubmit">Adicionar</button> <button type="button" class="linkish" id="ruleCancel" hidden>cancelar edição</button></div>
        </form>
      </div>`;

    const KIND = { season: 'Temporada', holiday: 'Feriado', special: 'Data especial' };
    const discRow = (d = {}) => `<div class="list-ed__row two"><input class="in" type="number" min="2" placeholder="A partir de N noites" value="${d.minNights ?? ''}" data-k="minNights"><input class="in" type="number" min="1" max="90" placeholder="% de desconto" value="${d.percent ?? ''}" data-k="percent"><button type="button" class="x" aria-label="Remover">×</button></div>`;
    $('#discList').innerHTML = (p.discounts || []).map(discRow).join('');
    $('#addDisc').addEventListener('click', () => $('#discList').insertAdjacentHTML('beforeend', discRow()));
    $('#discList').addEventListener('click', (e) => { if (e.target.classList.contains('x')) e.target.parentElement.remove(); });

    $('#priceForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target;
      const body = {
        weekdayRate: f.weekdayRate.value, weekendRate: f.weekendRate.value,
        weekendNights: $$('input[name=wk]:checked', f).map((x) => Number(x.value)),
        minNights: f.minNights.value, holdHours: f.holdHours.value, cleaningFee: f.cleaningFee.value,
        includedGuests: f.includedGuests.value, extraGuestFee: f.extraGuestFee.value,
        discounts: $$('#discList .list-ed__row').map((r) => ({ minNights: $('[data-k=minNights]', r).value, percent: $('[data-k=percent]', r).value })).filter((d) => d.minNights && d.percent),
      };
      try { await api('/api/admin/pricing', { method: 'PUT', body }); toast('Preços salvos.'); } catch (ex) { fail(ex); }
    });

    let list = rules;
    const paintRules = () => {
      $('#rulesBody').innerHTML = list.length ? list.map((r) => `<tr><td><strong>${esc(r.name)}</strong></td><td>${KIND[r.kind]}</td><td>${br(r.start_date)} – ${br(r.end_date)}</td><td class="num">${brl(r.nightly)}</td><td>${r.min_nights || '—'}</td>
        <td class="num"><button class="b b--sm" data-edit="${r.id}">Editar</button> <button class="b b--sm b--danger" data-del="${r.id}">Excluir</button></td></tr>`).join('')
        : '<tr><td colspan="6" class="empty">Nenhum preço especial cadastrado.</td></tr>';
    };
    paintRules();
    const rf = $('#ruleForm');
    const resetRule = () => { rf.reset(); rf.id.value = ''; $('#ruleSubmit').textContent = 'Adicionar'; $('#ruleCancel').hidden = true; };
    $('#ruleCancel').addEventListener('click', resetRule);
    $('#rulesBody').addEventListener('click', async (e) => {
      const ed = e.target.closest('[data-edit]'); const del = e.target.closest('[data-del]');
      if (ed) {
        const r = list.find((x) => x.id === Number(ed.dataset.edit));
        ['name', 'kind', 'nightly', 'start_date', 'end_date', 'id'].forEach((k) => { rf[k].value = r[k]; }); rf.min_nights.value = r.min_nights || '';
        $('#ruleSubmit').textContent = 'Salvar alteração'; $('#ruleCancel').hidden = false; rf.name.focus();
      }
      if (del && confirm('Excluir este preço especial?')) {
        try { await api(`/api/admin/price-rules/${del.dataset.del}`, { method: 'DELETE' }); list = list.filter((x) => x.id !== Number(del.dataset.del)); paintRules(); } catch (ex) { fail(ex); }
      }
    });
    rf.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(rf)); const id = body.id; delete body.id;
      try {
        const r = await api(id ? `/api/admin/price-rules/${id}` : '/api/admin/price-rules', { method: id ? 'PUT' : 'POST', body });
        list = id ? list.map((x) => x.id === r.id ? r : x) : [...list, r];
        list.sort((a, b) => a.start_date.localeCompare(b.start_date)); paintRules(); resetRule(); toast('Preço especial salvo.');
      } catch (ex) { fail(ex); }
    });
  }

  // ============================================================ propriedade
  async function viewProperty(main) {
    const p = await api('/api/admin/property');
    const am = p.amenities || {}; const f = p.facts || {};
    const AM = [['kitchen', 'Estrutura da cozinha', 'Ex.: fogão 4 bocas, geladeira, liquidificador…'], ['airConditioning', 'Ar-condicionado', 'Ex.: não possui / nos quartos'],
      ['leisure', 'Áreas de lazer', ''], ['pool', 'Piscina', 'Deixe em branco se não houver'], ['bbq', 'Churrasqueira', 'Deixe em branco se não houver'],
      ['parking', 'Garagem', ''], ['wifi', 'Wi-Fi', 'Ex.: disponível, 100 Mb'], ['linens', 'Roupas de cama e banho', 'Ex.: fornecidas / trazer'], ['appliances', 'Utensílios e eletrodomésticos', '']];
    main.innerHTML = `
      <div class="head"><div><h1>Casa e textos</h1><p>Tudo o que aparece no site. Campos vazios ficam ocultos para o visitante.</p></div></div>
      <form id="propForm">
        <div class="card"><h2>Apresentação</h2>
          <label class="f"><span>Nome da propriedade</span><input name="name" value="${esc(p.name)}" required></label>
          <label class="f"><span>Frase de destaque (abaixo do nome)</span><input name="tagline" value="${esc(p.tagline)}" maxlength="160"></label>
          <label class="f"><span>Texto de abertura</span><textarea name="intro" rows="3">${esc(p.intro)}</textarea></label>
          <label class="f"><span>Descrição da casa</span><textarea name="description" rows="5">${esc(p.description)}</textarea></label>
          <span class="f"><span>Diferenciais (até 8)</span></span>
          <div class="list-ed" id="hlList"></div><button type="button" class="b b--sm" data-add="hl">+ Diferencial</button>
        </div>

        <div class="card"><h2>Contato</h2>
          <div class="grid2">
            <label class="f"><span>WhatsApp <em>(com país e DDD)</em></span><input name="whatsapp" value="${esc(p.contact.whatsapp)}" placeholder="55 81 99999-9999"><small>Ativa o botão flutuante do site.</small></label>
            <label class="f"><span>E-mail de contato</span><input name="email" type="email" value="${esc(p.contact.email)}"></label>
          </div>
          <label class="f"><span>Mensagem inicial do WhatsApp</span><input name="whatsappMessage" value="${esc(p.whatsappMessage)}"></label>
        </div>

        <div class="card"><h2>Capacidade e estrutura</h2>
          <div class="grid3">
            <label class="f"><span>Capacidade máxima de hóspedes</span><input name="maxGuests" type="number" min="1" value="${f.maxGuests ?? ''}"></label>
            <label class="f"><span>Quartos</span><input name="bedrooms" type="number" min="0" value="${f.bedrooms ?? ''}"></label>
            <label class="f"><span>Banheiros</span><input name="bathrooms" type="number" min="0" value="${f.bathrooms ?? ''}"></label>
            <label class="f"><span>Camas</span><input name="beds" value="${esc(f.beds)}" placeholder="Ex.: 3 de casal e 2 de solteiro"></label>
            <label class="f"><span>Vagas de garagem</span><input name="parkingSpots" type="number" min="0" value="${f.parkingSpots ?? ''}"></label>
          </div>
          <div class="grid2">${AM.map(([k, l, ph]) => `<label class="f"><span>${l}</span><input name="am_${k}" value="${esc(am[k])}" placeholder="${esc(ph)}"></label>`).join('')}</div>
        </div>

        <div class="card"><h2>Regras e horários</h2>
          <div class="grid2">
            <label class="f"><span>Check-in</span><input name="checkInTime" value="${esc(p.checkInTime)}" placeholder="Ex.: a partir das 14h"></label>
            <label class="f"><span>Check-out</span><input name="checkOutTime" value="${esc(p.checkOutTime)}" placeholder="Ex.: até as 12h"></label>
            <label class="f"><span>Animais de estimação</span><textarea name="petsPolicy" rows="2">${esc(p.petsPolicy)}</textarea></label>
            <label class="f"><span>Festas e eventos</span><textarea name="partiesPolicy" rows="2">${esc(p.partiesPolicy)}</textarea></label>
          </div>
          <span class="f"><span>Regras da casa</span></span>
          <div class="list-ed" id="rulesList"></div><button type="button" class="b b--sm" data-add="rule">+ Regra</button>
        </div>

        <div class="card"><h2>Localização</h2><p class="muted">O endereço exato nunca aparece no site. Informe apenas um ponto aproximado (ex.: o centro do bairro ou da cidade).</p>
          <div class="grid3">
            <label class="f"><span>Cidade</span><input name="city" value="${esc(p.city)}"></label>
            <label class="f"><span>Estado</span><input name="state" value="${esc(p.state)}"></label>
            <label class="f"><span>Região ou bairro</span><input name="region" value="${esc(p.region)}"></label>
            <label class="f"><span>Latitude aproximada</span><input name="lat" value="${p.map.lat ?? ''}" placeholder="-8.2000"></label>
            <label class="f"><span>Longitude aproximada</span><input name="lng" value="${p.map.lng ?? ''}" placeholder="-35.5000"></label>
            <label class="f"><span>Aproximação do mapa</span><select name="zoom">${[[11, 'Região ampla'], [12, 'Cidade'], [13, 'Bairro'], [14, 'Mais próximo']].map(([z, l]) => `<option value="${z}" ${p.map.zoom === z ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          </div>
          <small class="muted" style="display:block;margin:-6px 0 14px">Dica: no Google Maps, clique com o botão direito em um ponto próximo (não na casa) para copiar as coordenadas.</small>
          <span class="f"><span>Proximidades</span></span>
          <div class="list-ed" id="nearList"></div><button type="button" class="b b--sm" data-add="near">+ Local próximo</button>
        </div>

        <div class="card"><h2>Perguntas frequentes</h2>
          <div class="list-ed" id="faqList"></div><button type="button" class="b b--sm" data-add="faq">+ Pergunta</button>
        </div>
        <div class="save-bar"><a class="b" href="/" target="_blank" rel="noopener">Ver o site ↗</a><button class="b b--primary">Salvar alterações</button></div>
      </form>`;

    const rows = {
      hl: (x = {}) => `<div class="list-ed__row two"><input class="in" data-k="title" placeholder="Título" value="${esc(x.title)}"><input class="in" data-k="text" placeholder="Texto curto" value="${esc(x.text)}"><button type="button" class="x">×</button></div>`,
      rule: (x = '') => `<div class="list-ed__row"><input class="in" data-k="v" placeholder="Ex.: Silêncio após as 22h" value="${esc(x)}"><button type="button" class="x">×</button></div>`,
      near: (x = {}) => `<div class="list-ed__row three"><input class="in" data-k="name" placeholder="Local" value="${esc(x.name)}"><input class="in" data-k="distance" placeholder="Distância (ex.: 5 km)" value="${esc(x.distance)}"><input class="in" data-k="kind" placeholder="Tipo (opcional)" value="${esc(x.kind)}"><button type="button" class="x">×</button></div>`,
      faq: (x = {}) => `<div class="list-ed__row"><div style="display:grid;gap:6px"><input class="in" data-k="q" placeholder="Pergunta" value="${esc(x.q)}"><textarea class="in" data-k="a" placeholder="Resposta">${esc(x.a)}</textarea></div><button type="button" class="x">×</button></div>`,
    };
    const box = { hl: '#hlList', rule: '#rulesList', near: '#nearList', faq: '#faqList' };
    $(box.hl).innerHTML = (p.highlights || []).map(rows.hl).join('');
    $(box.rule).innerHTML = (p.rules || []).map(rows.rule).join('');
    $(box.near).innerHTML = (p.nearby || []).map(rows.near).join('');
    $(box.faq).innerHTML = (p.faq || []).map(rows.faq).join('');
    $('#propForm').addEventListener('click', (e) => {
      const add = e.target.closest('[data-add]'); if (add) $(box[add.dataset.add]).insertAdjacentHTML('beforeend', rows[add.dataset.add]());
      if (e.target.classList.contains('x')) e.target.closest('.list-ed__row').remove();
    });
    const collect = (sel, keys) => $$(`${sel} .list-ed__row`).map((r) => Object.fromEntries(keys.map((k) => [k, $(`[data-k=${k}]`, r).value.trim()])));

    $('#propForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const F = e.target;
      const body = {
        name: F.name.value, tagline: F.tagline.value, intro: F.intro.value, description: F.description.value,
        city: F.city.value, state: F.state.value, region: F.region.value,
        map: { lat: F.lat.value.replace(',', '.').trim(), lng: F.lng.value.replace(',', '.').trim(), zoom: Number(F.zoom.value) },
        highlights: collect(box.hl, ['title', 'text']),
        facts: { maxGuests: F.maxGuests.value, bedrooms: F.bedrooms.value, beds: F.beds.value, bathrooms: F.bathrooms.value, parkingSpots: F.parkingSpots.value },
        amenities: Object.fromEntries(AM.map(([k]) => [k, F['am_' + k].value])),
        checkInTime: F.checkInTime.value, checkOutTime: F.checkOutTime.value, petsPolicy: F.petsPolicy.value, partiesPolicy: F.partiesPolicy.value,
        rules: collect(box.rule, ['v']).map((r) => r.v),
        nearby: collect(box.near, ['name', 'distance', 'kind']),
        faq: collect(box.faq, ['q', 'a']),
        contact: { whatsapp: F.whatsapp.value, email: F.email.value }, whatsappMessage: F.whatsappMessage.value,
      };
      try { await api('/api/admin/property', { method: 'PUT', body }); toast('Informações salvas e publicadas no site.'); } catch (ex) { fail(ex); }
    });
  }

  // ============================================================ fotos
  async function viewPhotos(main) {
    let photos = await api('/api/admin/photos');
    main.innerHTML = `
      <div class="head"><div><h1>Fotos</h1><p>Organize a galeria por ambiente. A foto marcada como capa aparece no topo do site.</p></div></div>
      <div class="upload">
        <p>Adicione fotos em JPG, PNG ou WEBP. Fotos muito grandes são reduzidas automaticamente antes do envio.</p>
        <select class="in" id="upCat" style="width:auto">${Object.entries(CATS).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
        <label class="b b--primary">Escolher fotos<input type="file" id="upFile" accept="image/jpeg,image/png,image/webp" multiple hidden></label>
      </div>
      <div class="photos" id="photos"></div>`;
    const paint = () => {
      $('#photos').innerHTML = photos.map((p, i) => `
        <div class="ph" data-id="${p.id}">
          <div class="ph__img"><img src="${esc(p.file)}" alt="" loading="lazy">${p.is_hero ? '<span class="ph__hero">Capa</span>' : ''}</div>
          <div class="ph__body">
            <input class="in" data-f="caption" value="${esc(p.caption)}" placeholder="Legenda">
            <select class="in" data-f="category">${Object.entries(CATS).map(([k, l]) => `<option value="${k}" ${k === p.category ? 'selected' : ''}>${l}</option>`).join('')}</select>
            <div class="ph__actions">
              <button class="b b--sm" data-a="up" ${i === 0 ? 'disabled' : ''} aria-label="Mover para trás">←</button>
              <button class="b b--sm" data-a="down" ${i === photos.length - 1 ? 'disabled' : ''} aria-label="Mover para frente">→</button>
              ${p.is_hero ? '' : '<button class="b b--sm" data-a="hero">Usar como capa</button>'}
              <button class="b b--sm b--danger" data-a="del">Excluir</button>
            </div>
          </div>
        </div>`).join('');
    };
    paint();
    $('#photos').addEventListener('change', async (e) => {
      const el = e.target.closest('[data-f]'); if (!el) return;
      const id = Number(el.closest('.ph').dataset.id);
      try { const r = await api(`/api/admin/photos/${id}`, { method: 'PATCH', body: { [el.dataset.f]: el.value } }); photos = photos.map((p) => p.id === id ? r : p); toast('Foto atualizada.'); } catch (ex) { fail(ex); }
    });
    $('#photos').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-a]'); if (!b) return;
      const id = Number(b.closest('.ph').dataset.id); const i = photos.findIndex((p) => p.id === id);
      try {
        if (b.dataset.a === 'del') {
          if (!confirm('Excluir esta foto do site?')) return;
          await api(`/api/admin/photos/${id}`, { method: 'DELETE' }); photos.splice(i, 1);
        } else if (b.dataset.a === 'hero') {
          await api(`/api/admin/photos/${id}`, { method: 'PATCH', body: { is_hero: true } }); photos.forEach((p) => { p.is_hero = p.id === id ? 1 : 0; });
        } else {
          const j = b.dataset.a === 'up' ? i - 1 : i + 1; [photos[i], photos[j]] = [photos[j], photos[i]];
          await api('/api/admin/photos/order', { method: 'POST', body: { ids: photos.map((p) => p.id) } });
        }
        paint();
      } catch (ex) { fail(ex); }
    });
    $('#upFile').addEventListener('change', async (e) => {
      const files = [...e.target.files]; let ok = 0;
      for (const original of files) {
        try {
          const file = await shrinkImage(original);
          const r = await api('/api/admin/photos', { method: 'POST', raw: file, headers: { 'Content-Type': file.type, 'X-Category': $('#upCat').value, 'X-Caption': encodeURIComponent(file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ')) } });
          photos.push(r); ok++;
        } catch (ex) { fail(ex); }
      }
      e.target.value = ''; paint(); if (ok) toast(`${ok} foto${ok > 1 ? 's' : ''} adicionada${ok > 1 ? 's' : ''}. Ajuste as legendas.`);
    });
  }

  // ============================================================ conta
  async function viewAccount(main) {
    const me = await api('/api/admin/me');
    main.innerHTML = `
      <div class="head"><div><h1>Conta</h1><p>Conectado como <strong>${esc(me.username)}</strong>.</p></div></div>
      <div class="card" style="max-width:520px"><h2>Trocar senha</h2>
        <form id="pwForm" style="margin-top:16px">
          <label class="f"><span>Senha atual</span><input name="current" type="password" autocomplete="current-password" required></label>
          <label class="f"><span>Nova senha <em>(mínimo 10 caracteres)</em></span><input name="next" type="password" minlength="10" autocomplete="new-password" required></label>
          <label class="f"><span>Repita a nova senha</span><input name="confirm" type="password" minlength="10" autocomplete="new-password" required></label>
          <button class="b b--primary">Salvar nova senha</button>
        </form>
        <p class="muted" style="font-size:13px;margin:16px 0 0">Ao trocar a senha, outras sessões abertas em outros aparelhos são encerradas.</p>
      </div>`;
    $('#pwForm').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target;
      if (f.next.value !== f.confirm.value) return toast('As senhas não conferem.', true);
      try { await api('/api/admin/password', { method: 'POST', body: { current: f.current.value, next: f.next.value } }); f.reset(); toast('Senha atualizada.'); } catch (ex) { fail(ex); }
    });
  }
})();
