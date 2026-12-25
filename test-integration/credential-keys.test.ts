import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { beginAuthenticator } from '../src/authenticator.js';
import { checkCredentialStores, confirmCredentialKeys, credentialStores, resealCredentials } from '../src/credential-stores.js';
import { openOpaque, openSecret, sealOpaque, sealSecret } from '../src/credentials.js';
import { createDatabase } from '../src/db.js';
import { notificationLinkButton, notificationLinkEvent } from '../src/notification-link.js';
import { passwordHash, sha256 } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated test DB is required');
const first = randomBytes(32).toString('hex'), second = randomBytes(32).toString('hex');
const before = () => { process.env.CREDENTIAL_ENCRYPTION_KEY = first; delete process.env.CREDENTIAL_KEY_VERSION; delete process.env.CREDENTIAL_PREVIOUS_KEYS; };
const after = () => { process.env.CREDENTIAL_ENCRYPTION_KEY = second; process.env.CREDENTIAL_KEY_VERSION = '2'; process.env.CREDENTIAL_PREVIOUS_KEYS = `1:${first}`; };

function codeNow(secret: string) {
  const bits = [...secret].map((letter) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2))), counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1)! & 15) & 0x7fff_ffff) % 1_000_000).padStart(6, '0');
}

test('every sealed column of the database is known to the key check', async (t) => {
  const db = createDatabase(url); t.after(() => db.end());
  const columns = await db`SELECT table_name||'.'||column_name AS name FROM information_schema.columns
    WHERE table_schema='public' AND column_name LIKE '%ciphertext' ORDER BY 1`;
  assert.deepEqual(columns.map((row) => row.name),
    credentialStores.map((store) => `${store.table}.${'prefix' in store ? store.prefix : ''}ciphertext`).sort());
});

test('replacing the key keeps every record readable, seals the credentials in use again, and changes nothing else', async (t) => {
  before(); process.env.APP_ORIGIN = 'http://127.0.0.1:5173'; process.env.SMTP_ALLOWED_DESTINATIONS = 'smtp.example.test:465';
  const db = createDatabase(url), app = await buildApp(db, { logger: false, globalRateLimitMax: 10_000 });
  t.after(async () => { await app.close(); await db.end(); });
  const password = 'Synthetic valid password 123!', email = 'rotation@fixture.test';
  const [org] = await db`INSERT INTO organization(name) VALUES('Synthetic rotation') RETURNING id`;
  const [branch] = await db`INSERT INTO branch(organization_id,name) VALUES(${org!.id},'Synthetic Branch') RETURNING id`;
  const [user] = await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash)
    VALUES(${org!.id},${branch!.id},'MANAGER','Synthetic manager',${email},${await passwordHash(password)}) RETURNING id`;
  const token = randomBytes(32).toString('hex');
  const [session] = await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${user!.id},${sha256(token)},clock_timestamp()+interval '1 hour') RETURNING id`;
  const api = async (path: string, payload: object) => {
    const answer = await app.inject({ method: 'POST', url: path, headers: { origin: process.env.APP_ORIGIN!, cookie: 'lop_session=' + token }, payload });
    assert.equal(answer.statusCode, 201, answer.body); return answer.json();
  };
  // Three kinds of connection whose own rules refuse a changed credential without a recorded change by a person.
  const mail = await api('/api/email/connections', { name: 'Synthetic mail', branchId: branch!.id, password: 'SyntheticEmailPassword', reason: 'Synthetic setup',
    settings: { host: 'smtp.example.test', port: 465, secure: true, username: 'synthetic', fromAddress: 'notifications@example.test' } });
  const google = await api('/api/google/connections', { name: 'Synthetic Google', branchId: branch!.id, clientId: '123-synthetic.apps.googleusercontent.com',
    clientSecret: 'SyntheticGoogleSecret_123', reason: 'Synthetic setup' });
  const generic = await api('/api/sources/generic/connections', { branchId: branch!.id, name: 'Synthetic webhook', reason: 'Synthetic setup' });
  const secrets = new Map<string, string>([[mail.id, 'SyntheticEmailPassword'], [google.id, 'SyntheticGoogleSecret_123'], [generic.id, generic.signingSecret]]);
  const setup = await db.begin(async (tx) => beginAuthenticator(tx, user!.id, session!.id)) as { secret: string };
  await db`UPDATE user_authenticator SET confirmed_at=clock_timestamp(),last_step=0,setup_session_id=NULL,setup_expires_at=NULL WHERE user_id=${user!.id}`;
  const link = notificationLinkButton([{ type: 'BODY' }, { type: 'BUTTONS', buttons: [{ type: 'URL', url: 'https://office.example.test/#notice={{1}}' }] }],
    randomUUID(), user!.id, 'https://office.example.test')!;
  await confirmCredentialKeys(db); await confirmCredentialKeys(db);
  const history = async () => (await db`SELECT (SELECT count(*) FROM audit_log)::int AS audit,
    (SELECT jsonb_agg(jsonb_build_array(id,version,status,updated_at) ORDER BY id) FROM integration_connection) AS connections`)[0]!;
  const unchanged = await history();

  // The same version with another key, and a missing earlier key, are both refused before anything is sealed with them.
  process.env.CREDENTIAL_ENCRYPTION_KEY = second;
  await assert.rejects(confirmCredentialKeys(db), /not version 1 of this database/);
  after(); process.env.CREDENTIAL_PREVIOUS_KEYS = `1:${randomBytes(32).toString('hex')}`;
  await assert.rejects(confirmCredentialKeys(db), /not version 1 of this database/);
  after(); await confirmCredentialKeys(db);

  const stored = async (id: string) => { const [row] = await db`SELECT * FROM connection_secret WHERE connection_id=${id}`;
    return { version: row!.key_version as number, text: openSecret(id, { ciphertext: row!.ciphertext, nonce: row!.nonce, authTag: row!.auth_tag, keyVersion: row!.key_version }) }; };
  for (const [id, text] of secrets) assert.deepEqual(await stored(id), { version: 1, text });
  assert.ok(notificationLinkEvent(link.suffix, user!.id));

  // Without the receipt of the reseal command, the same change is still refused.
  for (const id of secrets.keys()) {
    const sealed = sealSecret(id, 'Another synthetic value');
    await assert.rejects(db`UPDATE connection_secret SET ciphertext=${sealed.ciphertext},nonce=${sealed.nonce},auth_tag=${sealed.authTag},key_version=2 WHERE connection_id=${id}`,
      /REVISION_REQUIRED|ROTATION_REQUIRED/);
  }
  const resealed = await resealCredentials(db);
  assert.deepEqual(resealed.map((store) => [store.table, store.resealed, store.unreadable]), [['connection_secret', 3, 0], ['source_resource_secret', 0, 0], ['user_authenticator', 1, 0]]);
  for (const [id, text] of secrets) assert.deepEqual(await stored(id), { version: 2, text });
  assert.deepEqual(await history(), unchanged);
  assert.deepEqual((await resealCredentials(db)).map((store) => store.resealed), [0, 0, 0]);
  await assert.rejects(db`DELETE FROM credential_reseal`, /CREDENTIAL_KEY_HISTORY_IMMUTABLE/);

  // The live credentials no longer need the earlier key, and the person signs in with the same authenticator.
  delete process.env.CREDENTIAL_PREVIOUS_KEYS;
  for (const [id, text] of secrets) assert.deepEqual(await stored(id), { version: 2, text });
  const signIn = await app.inject({ method: 'POST', url: '/api/auth/login', headers: { origin: process.env.APP_ORIGIN! },
    payload: { email, password, authenticatorCode: codeNow(setup.secret) } });
  assert.equal(signIn.statusCode, 200, signIn.body);
  assert.deepEqual((await checkCredentialStores(db)).filter((store) => store.unreadable), []);

  // Evidence stays under the key it was sealed with, and the check says so when that key is missing.
  after(); const old = { id: randomUUID(), text: 'Synthetic picker key' };
  process.env.CREDENTIAL_ENCRYPTION_KEY = first; process.env.CREDENTIAL_KEY_VERSION = '1'; delete process.env.CREDENTIAL_PREVIOUS_KEYS;
  const evidence = sealOpaque('payment-event:' + old.id, old.text); after();
  assert.equal(openOpaque('payment-event:' + old.id, evidence), old.text);
  assert.throws(() => openOpaque('payment-event:other', evidence));
  delete process.env.CREDENTIAL_PREVIOUS_KEYS;
  assert.throws(() => openOpaque('payment-event:' + old.id, evidence), /version 1 is not configured/);
});
