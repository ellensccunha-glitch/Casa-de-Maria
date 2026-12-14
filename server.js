'use strict';
/*
 * Casa de Maria — servidor local (para rodar no próprio computador).
 * No Netlify este arquivo não é usado: a API roda em netlify/functions/api.mjs.
 *
 *   npm install
 *   npm start      → http://localhost:3000
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { createApp } = require('./src/app');
const { fileStorage } = require('./src/storage');
const { readNodeBody, serveStatic } = require('./src/http');
const auth = require('./src/auth');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');

const storage = fileStorage(DATA_DIR);
const app = createApp({ storage });

// Mesmos cabeçalhos de segurança configurados no netlify.toml
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "frame-src https://www.openstreetmap.org",
    "connect-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

// Primeiro uso local: cria o administrador e grava a senha inicial num arquivo.
async function ensureLocalAdmin() {
  const st = await storage.read();
  if (st.admins.length) return;
  const username = process.env.ADMIN_USER || 'admin';
  const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
  const hash = auth.hashPassword(password);
  const created = await storage.transact((s) => auth.addAdmin(s, username, hash));
  if (!created) return;
  const file = path.join(DATA_DIR, 'ACESSO-INICIAL-ADMIN.txt');
  fs.writeFileSync(file,
    `Acesso inicial ao painel da Casa de Maria\n\nUsuário: ${username}\nSenha:   ${password}\n\n` +
    'No primeiro acesso o painel pedirá uma nova senha. Depois disso, apague este arquivo.\n');
  console.log(`\n  Administrador criado. Usuário: ${username}`);
  console.log(`  A senha inicial foi gravada em: ${file}\n`);
}

const FORWARD_HEADERS = ['content-type', 'content-length', 'cookie', 'origin', 'x-category', 'x-caption', 'accept'];

const server = http.createServer(async (req, res) => {
  for (const [k, val] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, val);
  const pathname = new URL(req.url, 'http://localhost').pathname;

  if (pathname.startsWith('/api/') || pathname.startsWith('/uploads/')) {
    try {
      const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
      const body = hasBody ? await readNodeBody(req, 6 * 1024 * 1024) : undefined;
      const headers = new Headers();
      for (const k of FORWARD_HEADERS) if (typeof req.headers[k] === 'string') headers.set(k, req.headers[k]);
      const request = new Request(`http://${req.headers.host || 'localhost:' + PORT}${req.url}`, { method: req.method, headers, body });
      const r = await app.handle(request, { ip: req.socket.remoteAddress || 'unknown' });
      const out = {};
      r.headers.forEach((value, key) => { out[key] = value; });
      res.writeHead(r.status, out);
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) {
      const status = e.status || 500;
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: status === 413 ? 'Conteúdo grande demais.' : 'Erro interno. Tente novamente.' }));
    }
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end('Método não permitido'); return; }
  if (pathname.startsWith('/fotos/') && serveStatic(req, res, PUBLIC_DIR, pathname, { maxAge: 86400 * 30 })) return;
  if (pathname === '/admin' || pathname === '/admin/') { serveStatic(req, res, PUBLIC_DIR, '/admin/index.html'); return; }
  if (pathname === '/') { serveStatic(req, res, PUBLIC_DIR, '/index.html'); return; }
  if (serveStatic(req, res, PUBLIC_DIR, pathname)) return;
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(PUBLIC_DIR, '404.html')));
});

ensureLocalAdmin().then(() => {
  server.listen(PORT, () => {
    console.log(`\n  Casa de Maria no ar:  http://localhost:${PORT}`);
    console.log(`  Painel administrativo:   http://localhost:${PORT}/admin\n`);
  });
});
