import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase } from '../src/db.js';
import { workerHealth } from '../src/worker-health.js';
import { confirmInstallation, platformServices, runServices } from '../scripts/run-services.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated TEST_DATABASE_URL required');

test('the whole platform starts, reports healthy workers within its connection budget, and stops tidily', { timeout: 120000 }, async (t) => {
  const db = createDatabase(url), services = await platformServices(), lines: Record<string, unknown>[] = [];
  const media = await mkdtemp(join(tmpdir(), 'lop-services-media-')), previous = process.env.CREDENTIAL_ENCRYPTION_KEY;
  t.after(async () => { process.env.CREDENTIAL_ENCRYPTION_KEY = previous; await db.end(); await rm(media, { recursive: true, force: true }); });
  process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  await confirmInstallation(db, services, (line) => lines.push(line));
  assert.deepEqual([lines[0]!.event, lines[0]!.most, lines[0]!.enough], ['connection_budget', 10 + 15 * 3, true]);
  const key = process.env.CREDENTIAL_ENCRYPTION_KEY;
  process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  await assert.rejects(confirmInstallation(db, services, () => undefined), /not version 1 of this database/);
  process.env.CREDENTIAL_ENCRYPTION_KEY = key;
  const [last] = await db`DELETE FROM schema_migration WHERE version=(SELECT max(version) FROM schema_migration) RETURNING *`;
  await assert.rejects(confirmInstallation(db, services, () => undefined), /MIGRATIONS_PENDING 1/);
  await db`INSERT INTO schema_migration ${db(last!)}`;

  const port = await new Promise<number>((done) => { const probe = createServer(); probe.listen(0, '127.0.0.1', () => { const { port: free } = probe.address() as { port: number }; probe.close(() => done(free)); }); });
  await db`DELETE FROM worker_pulse`;
  const platform = runServices(services, { report: (line) => lines.push(line), env: { ...process.env, DATABASE_URL: url, APP_ORIGIN: `http://127.0.0.1:${port}`, HOST: '127.0.0.1', PORT: String(port),
    MEDIA_STORAGE_BACKEND: 'local', MEDIA_LOCAL_ROOT: media, CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: '1', NODE_ENV: 'test' } });
  try {
    const until = Date.now() + 60000; let health = await workerHealth(db);
    while (health.missing.length && Date.now() < until) { await new Promise((done) => setTimeout(done, 250)); health = await workerHealth(db); }
    assert.deepEqual([health.missing, health.failed, health.ok], [[], [], true]);
    let answered = false; while (!answered && Date.now() < until) { answered = await fetch(`http://127.0.0.1:${port}/health/ready`).then((r) => r.ok, () => false); if (!answered) await new Promise((done) => setTimeout(done, 250)); }
    assert.equal(answered, true);
    const [used] = await db`SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type='client backend'`;
    assert.ok(used!.n <= 10 + 15 * 3 + 10, `${used!.n} connections`); t.diagnostic(`${used!.n} connections with ${services.length} processes`);
  } finally { await platform.stop(); }
  assert.deepEqual(lines.filter((line) => line.event === 'service_ended'), []);
  assert.deepEqual(lines.filter((line) => line.event === 'service_stopped').map(({ code }) => code), services.map(() => 0));
});
