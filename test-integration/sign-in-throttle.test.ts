import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { passwordHash, passwordVerify } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated test DB is required');
const password = 'Synthetic valid password 123!';

async function fixture(t: TestContext, options = {}) {
  process.env.APP_ORIGIN = 'http://127.0.0.1:5173';
  const db = createDatabase(url), app = await buildApp(db, { logger: false, globalRateLimitMax: 10_000, rateLimitKeyGenerator: () => randomBytes(4).toString('hex'), ...options });
  t.after(async () => { try { await app.close(); } finally { await db.end(); } });
  await db`DELETE FROM sign_in_throttle`;
  const [org] = await db`INSERT INTO organization(name) VALUES('Synthetic sign-in') RETURNING id`, hash = await passwordHash(password);
  const person = async (name: string) => {
    const email = `${name}-${randomBytes(6).toString('hex')}@fixture.test`;
    await db`INSERT INTO user_account(organization_id,role,name,email,password_hash) VALUES(${org!.id},'SUPER_ADMIN',${name},${email},${hash})`;
    return email;
  };
  const login = (email: string, secret: string, remoteAddress: string, extra: { headers?: Record<string, string>; authenticatorCode?: string } = {}) => app.inject({ method: 'POST', url: '/api/auth/login',
    remoteAddress, headers: { origin: process.env.APP_ORIGIN!, ...extra.headers }, payload: { email, password: secret, ...(extra.authenticatorCode ? { authenticatorCode: extra.authenticatorCode } : {}) } });
  // Time passes: move what is stored, never the clock.
  const pass = (seconds: number) => db`UPDATE sign_in_throttle SET blocked_until=blocked_until-make_interval(secs=>${seconds}),changed_at=changed_at-make_interval(secs=>${seconds})`;
  return { db, app, person, login, pass };
}

test('guessing one account slows down the guesser, while the owner signs in elsewhere', async (t) => {
  const f = await fixture(t), email = await f.person('Owner');
  for (let n = 0; n < 5; n += 1) assert.equal((await f.login(email, 'wrong password ' + n, '192.0.2.10')).statusCode, 401);
  const refused = await f.login(email, password, '192.0.2.10');
  assert.equal(refused.statusCode, 429); assert.equal(refused.json().error, 'SIGN_IN_DELAYED');
  assert.ok(Number(refused.headers['retry-after']) >= 1 && Number(refused.headers['retry-after']) <= 5);
  // A refused attempt was never checked, so it does not lengthen the wait either.
  for (let n = 0; n < 5; n += 1) await f.login(email, 'wrong again', '192.0.2.10');
  await f.pass(5);
  assert.equal((await f.login(email, 'wrong again', '192.0.2.10')).statusCode, 401);
  assert.ok(Number((await f.login(email, password, '192.0.2.10')).headers['retry-after']) > 5);

  assert.equal((await f.login(email, password, '192.0.2.20')).statusCode, 200);
  await f.pass(10);
  assert.equal((await f.login(email.toUpperCase(), password, '192.0.2.10')).statusCode, 200);
  // A successful sign-in starts from zero.
  for (let n = 0; n < 4; n += 1) assert.equal((await f.login(email, 'one more typo', '192.0.2.10')).statusCode, 401);
  assert.equal((await f.login(email, password, '192.0.2.10')).statusCode, 200);
});

test('many attempts at once are all counted, and an account that does not exist behaves the same', async (t) => {
  const f = await fixture(t), known = await f.person('Known');
  for (const [index, email] of [known, 'absent-' + randomBytes(6).toString('hex') + '@fixture.test'].entries()) {
    const codes = (await Promise.all(Array.from({ length: 30 }, () => f.login(email, 'wrong password', `192.0.2.${30 + index}`)))).map((r) => r.statusCode);
    assert.deepEqual([codes.filter((c) => c === 401).length, codes.filter((c) => c === 429).length], [5, 25]);
  }
});

test('one account guessed from many computers waits at most half a minute', async (t) => {
  const f = await fixture(t), email = await f.person('Target');
  for (let n = 1; n <= 45; n += 1) {
    const answer = await f.login(email, 'wrong password', `198.51.100.${n}`);
    if (answer.statusCode === 429) { assert.ok(Number(answer.headers['retry-after']) <= 30); await f.pass(30); }
  }
  await f.pass(30);
  assert.equal((await f.login(email, password, '203.0.113.5')).statusCode, 200);
});

test('one computer trying many accounts slows down; colleagues behind a trusted proxy do not', async (t) => {
  const f = await fixture(t, { trustedProxy: '10.0.0.5' }), email = await f.person('Colleague');
  const through = (client: string, address: string, secret: string) => f.login(address, secret, '10.0.0.5', { headers: { 'x-forwarded-for': `1.2.3.4, ${client}` } });
  for (let n = 0; n < 20; n += 1) assert.equal((await through('198.51.100.9', `nobody-${n}@fixture.test`, 'wrong password')).statusCode, 401);
  assert.equal((await through('198.51.100.9', email, password)).statusCode, 429);
  assert.equal((await through('198.51.100.10', email, password)).statusCode, 200);
  // Without the proxy setting, the header changes nothing.
  const direct = await fixture(t), other = await direct.person('Other');
  for (let n = 0; n < 20; n += 1) await direct.login(`nobody-${n}@fixture.test`, 'wrong password', '10.0.0.5', { headers: { 'x-forwarded-for': `198.51.100.${n}` } });
  assert.equal((await direct.login(other, password, '10.0.0.5', { headers: { 'x-forwarded-for': '198.51.100.99' } })).statusCode, 429);
});

test('asking for the second step does not erase wrong codes', async (t) => {
  const f = await fixture(t), email = await f.person('Factor');
  const [user] = await f.db`SELECT id FROM user_account WHERE email=${email}`;
  process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  const { beginAuthenticator } = await import('../src/authenticator.js');
  await f.db.begin(async (tx) => { await beginAuthenticator(tx, user!.id, null); });
  await f.db`UPDATE user_authenticator SET confirmed_at=clock_timestamp(),last_step=0,setup_session_id=NULL,setup_expires_at=NULL WHERE user_id=${user!.id}`;
  let refused = 0;
  for (let n = 0; n < 8; n += 1) {
    const first = await f.login(email, password, '192.0.2.60');
    if (first.statusCode === 429) { refused += 1; continue; }
    assert.equal(first.json().error, 'AUTHENTICATOR_REQUIRED');
    assert.equal((await f.login(email, password, '192.0.2.60', { authenticatorCode: 'AAAAAA' })).json().error, 'INVALID_AUTHENTICATOR_CODE');
  }
  assert.equal(refused, 3);
});

test('a team signing in at the same moment waits in line instead of being refused', async () => {
  const hash = await passwordHash(password);
  const results = await Promise.allSettled(Array.from({ length: 24 }, () => passwordVerify(hash, password)));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 20);
  for (const result of results) if (result.status === 'rejected') assert.equal(result.reason.code, 'RATE_LIMITED');
  assert.equal(await passwordVerify(hash, password), true);
});

test('old counters are removed, and nothing readable is stored', async (t) => {
  const f = await fixture(t), email = await f.person('Private');
  await f.login(email, 'wrong password', '192.0.2.70');
  assert.ok((await f.db`SELECT count(*)::int AS n FROM sign_in_throttle WHERE octet_length(key)=32`)[0]!.n >= 3);
  await f.pass(2 * 86_400); await f.login('someone-else@fixture.test', 'wrong password', '192.0.2.71');
  assert.equal((await f.db`SELECT count(*)::int AS n FROM sign_in_throttle WHERE changed_at<clock_timestamp()-interval '1 day'`)[0]!.n, 0);
});
