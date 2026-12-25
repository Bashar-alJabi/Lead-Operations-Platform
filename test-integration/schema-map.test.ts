import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { mapDirectory, schemaMap } from '../scripts/schema-map.js';
import { storageReport } from '../scripts/storage-report.js';
import { createDatabase } from '../src/db.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated TEST_DATABASE_URL required');

// Triggers and functions hold rules that no single migration shows. The map is only worth reading while it is true.
test('the schema map in docs/schema is what the migrations build', { timeout: 60000 }, async (t) => {
  const db = createDatabase(url); t.after(() => db.end());
  const now = await schemaMap(db);
  assert.match(now['tables.sql'], /CREATE TABLE lead \(/); assert.match(now['functions.sql'], /-- 302_.*\n|-- \d+_/);
  for (const [name, text] of Object.entries(now)) {
    const kept = (await readFile(join(mapDirectory, name), 'utf8')).replaceAll('\r\n', '\n');
    assert.ok(kept === text, `${mapDirectory}/${name} is out of date. Run npm run db:map.`);
  }
});

test('the storage report counts finished technical records by age and changes nothing', { timeout: 60000 }, async (t) => {
  const db = createDatabase(url); t.after(() => db.end());
  const count = async () => { const report = await storageReport(db);
    return ([['ENDED_SESSION', 90], ['ENDED_SESSION', 365], ['SUCCEEDED_JOB', 90], ['SUCCEEDED_JOB', 365], ['PROCESSED_PROVIDER_EVENT_TEXT', 90]] as const)
      .map(([kind, days]) => Number(report.finished.find((row) => row.kind === kind && row.olderThanDays === days)!.records)); };
  const before = await count();
  const org = (await db`INSERT INTO organization(name) VALUES('Storage') RETURNING id`)[0]!.id;
  const user = (await db`INSERT INTO user_account(organization_id,role,name,email,password_hash) VALUES(${org},'SUPER_ADMIN','Admin','storage@example.test','synthetic') RETURNING id`)[0]!.id;
  // One session that ended long ago, one that was closed early, one that is still open.
  await db`INSERT INTO user_session(user_id,token_hash,created_at,expires_at,revoked_at) VALUES
    (${user},'\\x01',now()-interval '500 days',now()-interval '400 days',NULL),
    (${user},'\\x02',now()-interval '110 days',now()+interval '1 day',now()-interval '100 days'),
    (${user},'\\x03',now()-interval '500 days',now()+interval '1 day',NULL)`;
  await db`INSERT INTO background_job(queue,kind,payload,status,updated_at) VALUES('storage','TEST','{}','SUCCEEDED',now()-interval '100 days'),
    ('storage','TEST','{}','DEAD',now()-interval '100 days'),('storage','TEST','{}','SUCCEEDED',now())`;
  assert.deepEqual((await count()).map((value, at) => value - before[at]!), [2, 1, 1, 0, 0]);
  const report = await storageReport(db);
  assert.equal(report.largest.length, 12); assert.ok(Number(report.databaseBytes) > 0);
  assert.equal((await db`SELECT count(*)::int AS n FROM user_session WHERE user_id=${user}`)[0]!.n, 3);
});
