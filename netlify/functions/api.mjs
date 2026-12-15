// Casa de Maria — API no Netlify (Netlify Functions + Netlify Blobs).
// A lógica é a mesma do servidor local: ver src/app.js.
import { getStore } from '@netlify/blobs';
import appModule from '../../src/app.js';
import storageModule from '../../src/storage.js';

const app = appModule.createApp({ storage: storageModule.blobsStorage({ getStore }), env: process.env });

export default async (req, context) => app.handle(req, { ip: context.ip || 'unknown' });

export const config = {
  path: ['/api/*', '/uploads/*'],
};
