import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { clientAddress, rememberSession, requestLimitKey, trustedProxy } from '../src/client-address.js';
import { sessionCookie } from '../src/config.js';
import { signInWait } from '../src/sign-in-throttle.js';

test('no proxy is trusted by default, and a setting that would trust everyone stops the start', () => {
  assert.equal(trustedProxy(undefined), false); assert.equal(trustedProxy('  '), false);
  assert.deepEqual(trustedProxy('10.0.0.5, 10.1.0.0/16,fd00::/64'), ['10.0.0.5', '10.1.0.0/16', 'fd00::/64']);
  for (const value of ['true', '*', '1', 'proxy.example.test', '0.0.0.0/0', '::/0', '10.0.0.0/4', '10.0.0.0/33', '10.0.0.0/8/1', '10.0.0.0/', 'fd00::/129'])
    assert.throws(() => trustedProxy(value), /TRUSTED_PROXY/, value);
});

test('the address in front of the trusted proxy counts, whatever a client writes in the header', async (t) => {
  const seen = async (trust: string | undefined, remoteAddress: string, forwarded: string) => {
    const app = Fastify({ trustProxy: trustedProxy(trust ?? '') }); t.after(() => app.close());
    app.get('/', (request) => request.ip);
    return (await app.inject({ url: '/', remoteAddress, headers: { 'x-forwarded-for': forwarded } })).body;
  };
  assert.equal(await seen(undefined, '10.0.0.5', '198.51.100.7'), '10.0.0.5');
  assert.equal(await seen('10.0.0.5', '10.0.0.5', '198.51.100.7'), '198.51.100.7');
  // The proxy appends the real address at the end. An invented one in front of it is ignored.
  assert.equal(await seen('10.0.0.5', '10.0.0.5', '1.1.1.1, 198.51.100.7'), '198.51.100.7');
  assert.equal(await seen('10.0.0.5', '10.0.0.5', '10.0.0.5, 198.51.100.7'), '198.51.100.7');
  // Someone who reaches the server directly cannot claim to be the proxy.
  assert.equal(await seen('10.0.0.5', '203.0.113.9', '198.51.100.7'), '203.0.113.9');
});

test('one IPv6 network counts once and a mapped IPv4 address is that address', () => {
  assert.equal(clientAddress('192.0.2.1'), '192.0.2.1'); assert.equal(clientAddress('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(clientAddress('2001:db8:1:2:3:4:5:6'), clientAddress('2001:0db8:0001:0002::9'));
  assert.notEqual(clientAddress('2001:db8:1:2::1'), clientAddress('2001:db8:1:3::1'));
  assert.equal(clientAddress('::1'), '0:0:0:0::/64');
});

test('people behind one address have their own allowance; an invented session does not', () => {
  const request = (token?: string, ip = '192.0.2.1') => ({ ip, cookies: token ? { [sessionCookie]: token } : {} });
  rememberSession('token-of-one', 'one', 1000); rememberSession('token-of-two', 'two', 1000);
  assert.notEqual(requestLimitKey(request('token-of-one'), 2000), requestLimitKey(request('token-of-two'), 2000));
  assert.equal(requestLimitKey(request('invented'), 2000), '192.0.2.1'); assert.equal(requestLimitKey(request(), 2000), '192.0.2.1');
  assert.equal(requestLimitKey(request('token-of-one'), 1000 + 10 * 60_000), '192.0.2.1');
});

test('waits grow, start late for a colleague of the owner, and never become a lock', () => {
  assert.deepEqual([1, 4, 5, 6, 7, 8, 12, 13, 500].map((failures) => signInWait('pair', failures)), [0, 0, 5, 10, 20, 40, 640, 900, 900]);
  assert.deepEqual([19, 20, 21, 22, 23, 500].map((failures) => signInWait('account', failures)), [0, 5, 10, 20, 30, 30]);
  assert.deepEqual([19, 20, 500].map((failures) => signInWait('address', failures)), [0, 5, 900]);
});
