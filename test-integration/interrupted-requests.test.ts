import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sha256 } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated TEST_DATABASE_URL required');

// A report that runs into its time limit is not a broken platform, and the person must be able to tell the two apart.
test('a request the database stopped answers with its own reason, tells nothing internal, and the next one works', { timeout: 60000 }, async (t) => {
  process.env.APP_ORIGIN = 'http://127.0.0.1:5173'; process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  let release: undefined | (() => void);
  const db = createDatabase(url), app = await buildApp(db, { logger: false, globalRateLimitMax: 10000 });
  t.after(async () => { release?.(); await app.close(); await db.end(); });
  const org = (await db`INSERT INTO organization(name) VALUES('Interrupted') RETURNING id`)[0]!.id;
  const user = (await db`INSERT INTO user_account(organization_id,role,name,email,password_hash) VALUES(${org},'SUPER_ADMIN','Admin','interrupted@example.test','synthetic') RETURNING id`)[0]!.id;
  const token = randomBytes(32).toString('hex');
  await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${user},${sha256(token)},now()+interval '1 hour')`;
  const get = (path: string) => app.inject({ method: 'GET', url: path, headers: { cookie: 'lop_session=' + token } });

  let held!: () => void;
  const holding = new Promise<void>((done) => { held = done; }), free = new Promise<void>((done) => { release = done; });
  const other = db.begin(async (tx) => { await tx`LOCK TABLE campaign IN ACCESS EXCLUSIVE MODE`; held(); await free; });
  // Released in every case: a failed check must not leave the clean-up waiting for this lock.
  t.after(async () => { release!(); await other; });
  await holding;
  // A page of leads may take 8 seconds. The dashboard and the reports refuse to wait for a lock longer than 750 ms.
  const [slow, busy, board] = await Promise.all([get('/api/leads?page=1'), get('/api/analytics/overview'), get('/api/dashboard')]);
  assert.deepEqual([slow.statusCode, slow.json()], [503, { error: 'TIME_LIMIT_REACHED' }]);
  for (const answer of [busy, board]) assert.deepEqual([answer.statusCode, answer.json()], [503, { error: 'TEMPORARILY_BUSY' }]);
  release!(); await other;
  for (const path of ['/api/leads?page=1', '/api/analytics/overview', '/api/dashboard']) assert.equal((await get(path)).statusCode, 200, path);
});
