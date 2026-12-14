'use strict';
const crypto = require('node:crypto');
const { nextId, nowSql } = require('./state');

const SESSION_HOURS = 12;
const COOKIE = 'lmc_admin';

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

function verifyPassword(password, stored) {
  const [alg, saltB64, keyB64] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const key = Buffer.from(keyB64, 'base64');
  const test = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), key.length, { N: 16384, r: 8, p: 1 });
  return crypto.timingSafeEqual(key, test);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Cria o administrador dentro de uma transação (só se ainda não existir nenhum)
function addAdmin(st, username, passHash) {
  if (st.admins.length) return false;
  st.admins.push({ id: nextId(st, 'admins'), username, pass_hash: passHash, must_change: 1, created_at: nowSql() });
  return true;
}

// Sessão: o cookie leva um token aleatório; só o hash dele fica armazenado
function newSessionToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: sha256(token), expires: Date.now() + SESSION_HOURS * 3600 * 1000 };
}
function storeSession(st, adminId, s) {
  st.sessions = st.sessions.filter((x) => x.expires_at > Date.now());
  st.sessions.push({ token_hash: s.tokenHash, admin_id: adminId, expires_at: s.expires });
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignora */ } }
  }
  return out;
}
const tokenHashOf = (req) => { const t = parseCookies(req)[COOKIE]; return t ? sha256(t) : null; };

function sessionCookie(token, expires, secure) {
  const attrs = [`${COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (secure) attrs.push('Secure');
  attrs.push(token ? `Expires=${new Date(expires).toUTCString()}` : 'Max-Age=0');
  return attrs.join('; ');
}

function currentAdmin(st, req) {
  const h = tokenHashOf(req);
  if (!h) return null;
  const s = st.sessions.find((x) => x.token_hash === h);
  if (!s || s.expires_at < Date.now()) return null;
  const a = st.admins.find((x) => x.id === s.admin_id);
  if (!a) return null;
  return { id: a.id, username: a.username, must_change: a.must_change, expires_at: s.expires_at, tokenHash: h };
}

module.exports = {
  hashPassword, verifyPassword, addAdmin, newSessionToken, storeSession, tokenHashOf, sessionCookie, currentAdmin, sha256,
};
