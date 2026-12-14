'use strict';
const crypto = require('node:crypto');
const { addDays, diffDays, eachNight, weekday, todayIso } = require('./dates');
const { nowSql, nextId } = require('./state');

const KIND_PRIORITY = { special: 3, holiday: 2, season: 1 };
const KIND_LABEL = { special: 'Data especial', holiday: 'Feriado', season: 'Temporada' };

// ------------------------------------------------------------ disponibilidade
// Ocupam datas: reservas confirmadas/concluídas, bloqueios manuais e solicitações
// pendentes com retenção temporária ainda válida. Períodos são [início, fim).
function occupiedRanges(st, from, to, { excludeBookingId = null } = {}) {
  const now = nowSql();
  const bookings = st.bookings
    .filter((b) => b.check_out > from && b.check_in < to && b.id !== excludeBookingId &&
      (b.status === 'confirmed' || b.status === 'completed' || (b.status === 'pending' && b.hold_until && b.hold_until > now)))
    .map((b) => ({ id: b.id, start: b.check_in, end: b.check_out, status: b.status, hold_until: b.hold_until }));
  const blocks = st.blocks
    .filter((k) => k.end_date > from && k.start_date < to)
    .map((k) => ({ id: k.id, start: k.start_date, end: k.end_date, reason: k.reason }));
  return { bookings, blocks };
}

function hasConflict(st, checkIn, checkOut, opts) {
  const { bookings, blocks } = occupiedRanges(st, checkIn, checkOut, opts);
  return bookings.length > 0 || blocks.length > 0;
}

// Noites indisponíveis (para o calendário público — sem dados pessoais)
function unavailableNights(st, from, to) {
  const { bookings, blocks } = occupiedRanges(st, from, to);
  const set = new Set();
  for (const r of [...bookings, ...blocks]) {
    for (const n of eachNight(r.start < from ? from : r.start, r.end > to ? to : r.end)) set.add(n);
  }
  return [...set].sort();
}

// ------------------------------------------------------------ preços
function nightlyRate(night, pricing, rules) {
  let best = null;
  for (const r of rules) {
    if (night >= r.start_date && night <= r.end_date) {
      if (!best || KIND_PRIORITY[r.kind] > KIND_PRIORITY[best.kind]) best = r;
    }
  }
  if (best) return { rate: best.nightly, label: best.name, kind: best.kind, minNights: best.min_nights };
  const isWeekend = (pricing.weekendNights || []).includes(weekday(night));
  if (isWeekend && pricing.weekendRate != null) return { rate: pricing.weekendRate, label: 'Fim de semana', kind: 'weekend' };
  if (pricing.weekdayRate != null) return { rate: pricing.weekdayRate, label: 'Dia de semana', kind: 'weekday' };
  return null;
}

const round2 = (n) => Math.round(n * 100) / 100;

/** Calcula a simulação. Nunca cria reserva. */
function quote(st, checkIn, checkOut, guests) {
  const { pricing, property } = st.settings;
  const errors = [];
  const nights = diffDays(checkIn, checkOut);
  const today = todayIso();

  if (checkIn < today) errors.push('A data de entrada não pode estar no passado.');
  if (nights < 1) errors.push('A data de saída precisa ser posterior à de entrada.');
  if (nights > 90) errors.push('Para estadias acima de 90 noites, fale diretamente com o anfitrião.');
  const max = property.facts && property.facts.maxGuests;
  if (max && guests > max) errors.push(`A casa recebe no máximo ${max} hóspedes.`);
  if (guests < 1) errors.push('Informe ao menos 1 hóspede.');
  if (errors.length) return { ok: false, errors, nights: Math.max(nights, 0) };

  const available = !hasConflict(st, checkIn, checkOut);

  const rules = st.priceRules.filter((r) => r.end_date >= checkIn && r.start_date < checkOut);
  const perNight = [];
  let minNights = pricing.minNights || 1;
  for (const n of eachNight(checkIn, checkOut)) {
    const r = nightlyRate(n, pricing, rules);
    if (!r) {
      return { ok: false, available, nights, priced: false,
        errors: ['Os valores das diárias ainda não foram definidos para este período. Fale com o anfitrião pelo WhatsApp.'] };
    }
    if (r.minNights) minNights = Math.max(minNights, r.minNights);
    perNight.push({ night: n, ...r });
  }
  if (nights < minNights) errors.push(`Para este período, a estadia mínima é de ${minNights} noites.`);

  const groups = new Map();
  for (const p of perNight) {
    const key = p.label + '|' + p.rate;
    const g = groups.get(key) || { label: p.label, rate: p.rate, nights: 0 };
    g.nights += 1;
    groups.set(key, g);
  }
  const lines = [...groups.values()].map((g) => ({ ...g, subtotal: round2(g.rate * g.nights) }));
  const lodging = round2(lines.reduce((s, l) => s + l.subtotal, 0));

  const fees = [];
  const included = pricing.includedGuests;
  if (included && guests > included && pricing.extraGuestFee > 0) {
    const extra = guests - included;
    fees.push({ label: `Hóspede adicional (${extra} × ${nights} noite${nights > 1 ? 's' : ''})`,
      amount: round2(extra * nights * pricing.extraGuestFee) });
  }
  if (pricing.cleaningFee > 0) fees.push({ label: 'Taxa de limpeza', amount: round2(pricing.cleaningFee) });

  let discount = null;
  const tiers = (pricing.discounts || []).filter((d) => nights >= d.minNights).sort((a, b) => b.percent - a.percent);
  if (tiers.length) {
    const t = tiers[0];
    discount = { label: `Desconto de ${t.percent}% (a partir de ${t.minNights} noites)`, percent: t.percent,
      amount: round2(lodging * t.percent / 100) };
  }

  const total = round2(lodging + fees.reduce((s, f) => s + f.amount, 0) - (discount ? discount.amount : 0));
  return {
    ok: errors.length === 0, errors, available, priced: true,
    checkIn, checkOut, guests, nights,
    averageNightly: round2(lodging / nights),
    lines, lodging, fees, discount, total, minNights,
  };
}

// ------------------------------------------------------------ reservas
function genCode(st) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (;;) {
    let s = 'LMC-';
    for (const b of crypto.randomBytes(6)) s += alphabet[b % alphabet.length];
    if (!st.bookings.some((b) => b.code === s)) return s;
  }
}

function addHistory(st, bookingId, action, detail = '') {
  st.history.push({ id: nextId(st, 'history'), booking_id: bookingId, action, detail, at: nowSql() });
}

module.exports = { occupiedRanges, hasConflict, unavailableNights, quote, genCode, addHistory, KIND_LABEL, addDays };
