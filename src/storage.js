'use strict';
/*
 * Armazenamento dos dados do site.
 *
 * Todo o estado (configurações, reservas, bloqueios, fotos...) fica em um único
 * documento JSON — o volume de dados de uma casa de temporada é pequeno.
 * Cada alteração passa por transact(fn): lê o estado, aplica fn e grava. Se outra
 * requisição gravou no meio do caminho, a gravação é recusada e fn roda de novo
 * sobre o estado atualizado. Assim duas solicitações simultâneas nunca ocupam o
 * mesmo período (o mesmo papel da transação do banco de dados).
 *
 * Dois "drivers" com a mesma interface:
 *   - fileStorage: arquivo data/state.json (uso local, `npm start`)
 *   - blobsStorage: Netlify Blobs (site publicado no Netlify)
 */
const fs = require('node:fs');
const path = require('node:path');
const { HttpError } = require('./http');
const { initialState } = require('./state');

const MIME = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// ------------------------------------------------------------------ local
function fileStorage(dir) {
  const file = path.join(dir, 'state.json');
  const uploads = path.join(dir, 'uploads');
  fs.mkdirSync(uploads, { recursive: true });

  const load = () => {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return initialState(); throw e; }
  };
  // Fila: uma gravação por vez dentro do processo
  let chain = Promise.resolve();

  return {
    kind: 'file',
    async read() { await chain; return load(); },
    transact(fn) {
      const run = chain.then(() => {
        const st = load();
        const result = fn(st);
        const tmp = file + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(st));
        fs.renameSync(tmp, file);
        return result;
      });
      chain = run.catch(() => {});
      return run;
    },
    async putFile(name, buf, type) { fs.writeFileSync(path.join(uploads, path.basename(name)), buf); },
    async getFile(name) {
      const base = path.basename(name);
      try { return { data: fs.readFileSync(path.join(uploads, base)), type: MIME[path.extname(base).toLowerCase()] || 'application/octet-stream' }; }
      catch { return null; }
    },
    async deleteFile(name) { fs.rm(path.join(uploads, path.basename(name)), { force: true }, () => {}); },
  };
}

// ------------------------------------------------------------------ Netlify
// getStore vem de `import { getStore } from '@netlify/blobs'` na função do Netlify
// (import estático, para o empacotador do Netlify incluir a biblioteca).
function blobsStorage({ getStore }) {
  // As lojas são abertas a cada uso: o contexto do Netlify é ligado à requisição.
  const db = () => getStore({ name: 'casa-de-maria', consistency: 'strong' });
  const files = () => getStore({ name: 'casa-de-maria-uploads', consistency: 'strong' });
  const KEY = 'state';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  return {
    kind: 'blobs',
    async read() {
      const e = await db().getWithMetadata(KEY, { type: 'json' });
      return e ? e.data : initialState();
    },
    async transact(fn) {
      for (let attempt = 0; attempt < 8; attempt++) {
        const store = db();
        const e = await store.getWithMetadata(KEY, { type: 'json' });
        const st = e ? e.data : initialState();
        const result = fn(st);
        const res = await store.setJSON(KEY, st, e ? { onlyIfMatch: e.etag } : { onlyIfNew: true });
        if (res.modified) return result;
        await sleep(40 + Math.random() * 120 * (attempt + 1)); // outra gravação venceu: tenta de novo
      }
      throw new HttpError(503, 'O sistema está ocupado. Tente novamente em instantes.');
    },
    async putFile(name, buf, type) { await files().set(name, buf, { metadata: { type } }); },
    async getFile(name) {
      const e = await files().getWithMetadata(name, { type: 'arrayBuffer' });
      return e ? { data: Buffer.from(e.data), type: (e.metadata && e.metadata.type) || 'application/octet-stream' } : null;
    },
    async deleteFile(name) { await files().delete(name); },
  };
}

module.exports = { fileStorage, blobsStorage };
