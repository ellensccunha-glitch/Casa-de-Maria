'use strict';
const { HttpError } = require('./http');
const { isIsoDate } = require('./dates');

const str = (v, { max = 500, required = false, field = 'campo' } = {}) => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
  if (required && !s) throw new HttpError(422, `Preencha ${field}.`, { field });
  if (s.length > max) throw new HttpError(422, `${field} está longo demais.`, { field });
  return s;
};

const int = (v, { min = 0, max = 1e6, field = 'número', nullable = false } = {}) => {
  if (nullable && (v === null || v === '' || v === undefined)) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(422, `${field} inválido.`, { field });
  return n;
};

const money = (v, { field = 'valor', nullable = false } = {}) => {
  if (nullable && (v === null || v === '' || v === undefined)) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1e7) throw new HttpError(422, `${field} inválido.`, { field });
  return Math.round(n * 100) / 100;
};

const date = (v, field = 'data') => {
  if (!isIsoDate(v)) throw new HttpError(422, `${field} inválida.`, { field });
  return v;
};

const email = (v) => {
  const s = str(v, { max: 160, required: true, field: 'o e-mail' }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new HttpError(422, 'E-mail inválido.', { field: 'email' });
  return s;
};

const phone = (v) => {
  const s = str(v, { max: 30, required: true, field: 'o telefone' });
  const digits = s.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 13) throw new HttpError(422, 'Telefone inválido. Inclua o DDD.', { field: 'phone' });
  return s;
};

const list = (v, mapFn, { max = 50 } = {}) => {
  if (!Array.isArray(v)) return [];
  return v.slice(0, max).map(mapFn);
};

module.exports = { str, int, money, date, email, phone, list };
