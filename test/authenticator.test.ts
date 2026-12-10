import assert from 'node:assert/strict';
import {test} from 'node:test';
import {encodeAuthenticatorSecret,matchAuthenticatorCode} from '../src/authenticator.js';

test('Authenticator uses interoperable RFC 6238 steps and rejects replay',()=>{
  const secret=Buffer.from('12345678901234567890');
  assert.equal(encodeAuthenticatorSecret(secret),'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(matchAuthenticatorCode(secret,'287082',59_000,null),1);
  assert.equal(matchAuthenticatorCode(secret,'287082',59_000,1),null);
  assert.equal(matchAuthenticatorCode(secret,'287082',90_000,null),null);
  assert.equal(matchAuthenticatorCode(secret,'287082',60_000,null),1);
  assert.equal(matchAuthenticatorCode(secret,'not-a-code',59_000,null),null);
});
