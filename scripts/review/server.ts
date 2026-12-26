// The unchanged platform with the part that a web server and a secure proxy do in production: it serves the interface,
// and the addresses of this computer stand for the public address. Only the review environment starts this file.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { confirmCredentialKeys } from '../../src/credential-stores.js';
import { createDatabase, type Database } from '../../src/db.js';
import { reviewDatabase } from './settings.js';

const policy = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const types: Record<string, string> = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png' };

export async function reviewServer(db: Database, port: number, options: Parameters<typeof buildApp>[1] = {}): Promise<FastifyInstance> {
  // This file must never run against another database, whatever its settings say.
  if ((await db`SELECT current_database() AS name`)[0]!.name !== reviewDatabase) throw new Error('This is not the review database');
  const app = await buildApp(db, options);
  // agent.localhost, manager.localhost and admin.localhost keep their own sign-in, so three roles can be open side by side.
  const own = new RegExp(`^http://(127\\.0\\.0\\.1|localhost|[a-z]+\\.localhost):${port}$`);
  app.server.prependListener('request', (request) => { if (own.test(request.headers.origin ?? '')) request.headers.origin = process.env.APP_ORIGIN; });
  const page = async () => readFile(resolve('dist-web/index.html'));
  app.get('/', { config: { rateLimit: false } }, async (_request, reply) => reply.type('text/html; charset=utf-8').header('Content-Security-Policy', policy).header('Cache-Control', 'no-store').send(await page()));
  app.get('/favicon.ico', async (_request, reply) => reply.code(204).send());
  // A web server serves these files in production, so they do not count towards the request limit of the platform.
  app.get<{ Params: { name: string } }>('/assets/:name', { config: { rateLimit: false } }, async (request, reply) => {
    const type = /^[A-Za-z0-9_.-]+\.([a-z0-9]+)$/.exec(request.params.name)?.[1];
    if (!type || !types[type]) return reply.code(404).send({ error: 'NOT_FOUND' });
    return reply.type(types[type]).header('Cache-Control', 'public, max-age=31536000, immutable').send(await readFile(resolve('dist-web/assets', request.params.name)));
  });
  return app;
}

if (process.env.REVIEW_SERVER_PORT) {
  const port = Number(process.env.REVIEW_SERVER_PORT), db = createDatabase();
  await confirmCredentialKeys(db);
  const app = await reviewServer(db, port);
  await app.listen({ host: '127.0.0.1', port });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, async () => { await app.close(); await db.end(); });
}
