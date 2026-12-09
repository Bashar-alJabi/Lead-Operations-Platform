import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import type { Database } from '../src/db.js';

test('Application logs correlate failures without storing raw errors, credentials, or customer data', async t => {
  const entries: string[] = [];
  const app = await buildApp((() => { throw new Error('unexpected database call'); }) as unknown as Database,
    { logStream: { write: (line: string) => { entries.push(line); } } });
  t.after(() => app.close());
  const values = ['synthetic-cookie', 'synthetic-authorization', 'synthetic-customer@test.invalid', 'synthetic-password',
    'synthetic-db-detail', 'synthetic-db-position', 'synthetic-token-in-query', 'synthetic-untrusted-code', 'synthetic-oauth-code'];
  app.post('/log-fixture/:id', async () => {
    throw Object.assign(new Error(values[2]), { code: '23505', detail: values[4], position: values[5] });
  });
  app.get('/log-fixture-unknown-error', async () => { throw Object.assign(new Error(values[2]), { code: values[7] }); });
  const response = await app.inject({ method: 'POST', url: `/log-fixture/${values[2]}?hub.verify_token=${values[6]}`,
    headers: { cookie: `other=${values[0]}`, authorization: values[1], 'request-id': values[7] }, payload: { password: values[3] } });
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), { error: 'INTERNAL_ERROR' });
  assert.equal((await app.inject(`/missing?code=${values[8]}`)).statusCode, 404);
  assert.equal((await app.inject('/log-fixture-unknown-error')).statusCode, 500);
  const logged = entries.join('');
  assert.ok(logged.length > 0);
  for (const value of values) assert.equal(logged.includes(value), false, value);
  const errors = logged.trim().split('\n').map(line => JSON.parse(line)).filter(entry => entry.level === 50);
  assert.equal(errors.length, 2);
  assert.equal(errors[0].route, '/log-fixture/:id');
  assert.equal(errors[0].code, '23505');
  assert.equal(errors[0].reqId, response.headers['x-request-id']);
  assert.equal(errors[1].code, 'UNEXPECTED_ERROR');
});
