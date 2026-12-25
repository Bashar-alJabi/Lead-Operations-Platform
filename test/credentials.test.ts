import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { credentialKeys, openSecret, sealSecret } from '../src/credentials.js';

test('credentials are authenticated and bound to their connection', () => {
  const key = randomBytes(32);
  const sealed = sealSecret('connection-a', 'test credential', key);
  assert.equal(openSecret('connection-a', sealed, key), 'test credential');
  assert.notEqual(sealed.ciphertext.toString('utf8'), 'test credential');
  assert.throws(() => openSecret('connection-b', sealed, key));
  assert.throws(() => openSecret('connection-a', { ...sealed, ciphertext: Buffer.from(sealed.ciphertext.map((byte, index) => index === 0 ? byte ^ 1 : byte)) }, key));
});

test('the server names a wrong key setting instead of sealing with it', () => {
  const saved = { key: process.env.CREDENTIAL_ENCRYPTION_KEY, version: process.env.CREDENTIAL_KEY_VERSION, previous: process.env.CREDENTIAL_PREVIOUS_KEYS };
  const hex = () => randomBytes(32).toString('hex'), set = (key: string, version: string, previous: string) =>
    Object.assign(process.env, { CREDENTIAL_ENCRYPTION_KEY: key, CREDENTIAL_KEY_VERSION: version, CREDENTIAL_PREVIOUS_KEYS: previous });
  try {
    set(hex(), '3', `1:${hex()}, 2:${hex()}`);
    assert.deepEqual([...credentialKeys().keys()], [3, 1, 2]);
    assert.equal(sealSecret('connection-a', 'test credential').keyVersion, 3);
    for (const [version, previous] of [['0', ''], ['1.5', ''], ['2', `2:${hex()}`], ['2', `3:${hex()}`], ['3', `1:${hex()},1:${hex()}`], ['2', '1:short'], ['2', hex()]] as const) {
      set(hex(), version, previous); assert.throws(() => credentialKeys(), /CREDENTIAL_/, version + previous.slice(0, 3));
    }
  } finally {
    for (const [name, value] of [['CREDENTIAL_ENCRYPTION_KEY', saved.key], ['CREDENTIAL_KEY_VERSION', saved.version], ['CREDENTIAL_PREVIOUS_KEYS', saved.previous]] as const)
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
  }
});
