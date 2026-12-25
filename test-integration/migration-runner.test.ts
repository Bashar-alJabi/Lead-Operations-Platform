import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import postgres from 'postgres';
import { migrate, migrationFingerprint } from '../scripts/migrate.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated test DB is required');

// Each case owns an empty database next to the test database, so the real history is never touched.
async function empty(t: TestContext, name: string) {
  const admin = postgres(url!, { max: 1, onnotice() {} }), target = new URL(url!);
  await admin.unsafe(`DROP DATABASE IF EXISTS ${name}`); await admin.unsafe(`CREATE DATABASE ${name} ENCODING 'UTF8' TEMPLATE template0`);
  target.pathname = `/${name}`;
  const db = postgres(target.href, { max: 2, onnotice() {} }), directory = await mkdtemp(join(tmpdir(), 'lop-migrate-'));
  t.after(async () => { await db.end(); await admin.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await admin.end(); await rm(directory, { recursive: true }); });
  const lines: string[] = [];
  const run = (options = {}) => migrate({ db: postgres(target.href, { max: 3, onnotice() {} }), directory, report: (line) => { lines.push(line); }, ...options });
  return { db, lines, run, write: (file: string, sql: string) => writeFile(join(directory, file), sql) };
}

test('an edited or missing published migration stops the run before anything changes', async (t) => {
  const f = await empty(t, 'lop_migrate_history');
  await f.write('001_first.sql', 'CREATE TABLE first(id int);\n'); await f.run();
  assert.deepEqual(f.lines, ['Applied 001_first.sql']);
  assert.equal((await f.db`SELECT fingerprint FROM schema_migration`)[0]!.fingerprint, migrationFingerprint('CREATE TABLE first(id int);\n'));
  // The same file with Windows line endings is the same file.
  await f.write('001_first.sql', 'CREATE TABLE first(id int);\r\n'); await f.run();

  await f.write('001_first.sql', 'CREATE TABLE first(id bigint);\n'); await f.write('002_second.sql', 'CREATE TABLE second(id int);');
  await assert.rejects(f.run(), /MIGRATION_FILE_CHANGED 001_first\.sql/);
  assert.equal((await f.db`SELECT to_regclass('second') AS found`)[0]!.found, null);
  await f.write('001_first.sql', 'CREATE TABLE first(id int);\n'); await f.run();
  assert.equal(f.lines.at(-1), 'Applied 002_second.sql');

  await f.db`INSERT INTO schema_migration(version) VALUES('900_newer.sql')`;
  await assert.rejects(f.run(), /MIGRATION_FILE_MISSING 900_newer\.sql/);
});

test('a history from before fingerprints is adopted once and checked from then on', async (t) => {
  const f = await empty(t, 'lop_migrate_adopt');
  await f.db`CREATE TABLE schema_migration (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  await f.db`INSERT INTO schema_migration(version) VALUES('001_first.sql')`;
  await f.write('001_first.sql', 'CREATE TABLE first(id int);'); await f.run();
  assert.deepEqual(f.lines, []); assert.ok((await f.db`SELECT fingerprint FROM schema_migration`)[0]!.fingerprint);
  await f.write('001_first.sql', 'CREATE TABLE first(id text);');
  await assert.rejects(f.run(), /MIGRATION_FILE_CHANGED/);
});

test('a migration steps aside for people who are working, applies later, and leaves nothing half done', async (t) => {
  const f = await empty(t, 'lop_migrate_locks');
  await f.write('001_first.sql', 'CREATE TABLE first(id int);'); await f.run();
  await f.write('002_change.sql', 'CREATE TABLE early(id int); ALTER TABLE first ADD COLUMN name text;');
  let release!: () => void; const held = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void; const working = new Promise<void>((resolve) => { started = resolve; });
  const person = f.db.begin(async (tx) => { await tx`INSERT INTO first VALUES(1)`; started(); await held; });
  await working;
  await assert.rejects(f.run({ lockWait: '100ms', attempts: 2, pause: 20 }), /MIGRATION_TABLE_IN_USE 002_change\.sql/);
  assert.equal((await f.db`SELECT to_regclass('early') AS found`)[0]!.found, null);
  const later = f.run({ lockWait: '100ms', attempts: 50, pause: 20 });
  setTimeout(release, 400); await later; await person;
  assert.equal(f.lines.at(-1), 'Applied 002_change.sql');
  assert.equal((await f.db`SELECT name FROM first`).length, 1);
});

test('two runners at the same time apply every file once', async (t) => {
  const f = await empty(t, 'lop_migrate_twice');
  await f.write('001_first.sql', 'CREATE TABLE first(id int); SELECT pg_sleep(0.3);'); await f.write('002_second.sql', 'CREATE TABLE second(id int);');
  await f.db`CREATE TABLE schema_migration (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), fingerprint text)`;
  await Promise.all([f.run({ lockWait: '50ms', attempts: 1 }), f.run({ lockWait: '50ms', attempts: 1 })]);
  assert.deepEqual([...f.lines].sort(), ['Applied 001_first.sql', 'Applied 002_second.sql']);
});

test('large indexes are built without a transaction, and an interrupted build is replaced', async (t) => {
  const f = await empty(t, 'lop_migrate_indexes');
  await f.write('001_first.sql', 'CREATE TABLE first(id int); INSERT INTO first VALUES(1),(1);'); await f.run();
  // A unique build fails on the duplicate and leaves an unusable index with this name.
  await assert.rejects(f.db.unsafe('CREATE UNIQUE INDEX CONCURRENTLY first_id ON first(id)'));
  assert.equal((await f.db`SELECT indisvalid FROM pg_index WHERE indexrelid=to_regclass('first_id')`)[0]!.indisvalid, false);
  await f.write('002_index.sql', '-- migrate: outside transaction\n-- Search by number.\nCREATE INDEX CONCURRENTLY IF NOT EXISTS first_id ON first(id);\n'); await f.run();
  assert.equal((await f.db`SELECT indisvalid FROM pg_index WHERE indexrelid=to_regclass('first_id')`)[0]!.indisvalid, true);
  await f.write('003_wrong.sql', '-- migrate: outside transaction\nUPDATE first SET id=2;');
  await assert.rejects(f.run(), /MIGRATION_ONLY_INDEXES_OUTSIDE_TRANSACTION/);
  assert.equal((await f.db`SELECT count(*)::int AS n FROM first WHERE id=2`)[0]!.n, 0);
});
