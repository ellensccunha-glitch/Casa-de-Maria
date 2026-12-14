'use strict';
// Utilitários HTTP mínimos. A API usa Request/Response (padrão Web), que funciona
// igual no Node local e nas Netlify Functions.
const fs = require('node:fs');
const path = require('node:path');

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  });
}

function tooBig(req, limit) {
  const len = Number(req.headers.get('content-length') || 0);
  if (len > limit) throw new HttpError(413, 'Conteúdo grande demais.');
}

async function readJson(req, limit = 100 * 1024) {
  const ct = String(req.headers.get('content-type') || '');
  if (!ct.startsWith('application/json')) throw new HttpError(415, 'Envie os dados em JSON.');
  tooBig(req, limit);
  const text = await req.text();
  if (Buffer.byteLength(text) > limit) throw new HttpError(413, 'Conteúdo grande demais.');
  try { return text.length ? JSON.parse(text) : {}; }
  catch { throw new HttpError(400, 'JSON inválido.'); }
}

async function readBinary(req, limit) {
  tooBig(req, limit);
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > limit) throw new HttpError(413, 'Imagem grande demais.');
  return buf;
}

// ---------------------------------------------------------------- só no servidor local
function readNodeBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Conteúdo grande demais.')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, root, urlPath, { maxAge = 3600 } = {}) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return false; }
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(path.normalize(root + path.sep))) return false;
  let stat;
  try { stat = fs.statSync(file); } catch { return false; }
  if (!stat.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const etag = `"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304); res.end(); return true; }
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': ext === '.html' ? 'no-cache' : `public, max-age=${maxAge}`,
    ETag: etag,
  });
  if (req.method === 'HEAD') { res.end(); return true; }
  fs.createReadStream(file).pipe(res);
  return true;
}

module.exports = { HttpError, json, readJson, readBinary, readNodeBody, serveStatic, MIME };
