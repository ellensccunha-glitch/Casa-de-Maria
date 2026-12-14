'use strict';
// Datas sempre no formato ISO "AAAA-MM-DD", tratadas em UTC para evitar
// problemas de fuso horário. Um período [entrada, saída) ocupa as NOITES
// de "entrada" até o dia anterior à "saída".

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDate(s) {
  if (typeof s !== 'string' || !ISO.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function toDate(s) { return new Date(s + 'T00:00:00Z'); }
function toIso(d) { return d.toISOString().slice(0, 10); }

function addDays(s, n) {
  const d = toDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return toIso(d);
}

function diffDays(a, b) {
  return Math.round((toDate(b) - toDate(a)) / 86400000);
}

function todayIso() {
  // Data local do servidor (America/Sao_Paulo por padrão, ver server.js)
  const now = new Date();
  const tz = process.env.TZ_OFFSET_MINUTES ? Number(process.env.TZ_OFFSET_MINUTES) : -180;
  return toIso(new Date(now.getTime() + tz * 60000));
}

function eachNight(checkIn, checkOut) {
  const out = [];
  for (let d = checkIn; d < checkOut; d = addDays(d, 1)) out.push(d);
  return out;
}

// 0 = domingo ... 6 = sábado
function weekday(s) { return toDate(s).getUTCDay(); }

module.exports = { isIsoDate, addDays, diffDays, todayIso, eachNight, weekday };
