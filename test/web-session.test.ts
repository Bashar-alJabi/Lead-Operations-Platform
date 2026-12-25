import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { ApiError, createApi } from '../web/src/api.js';

type Call = { path: string; method: string };
let calls: Call[], alive: boolean, hold: Promise<void> | null;
const original = { fetch: globalThis.fetch, document: (globalThis as { document?: unknown }).document };
beforeEach(() => {
  calls = []; alive = true; hold = null;
  Object.assign(globalThis, { document: { documentElement: { lang: 'en' } } });
  globalThis.fetch = async (path, options) => {
    const seen = alive; calls.push({ path: String(path), method: options?.method ?? 'GET' });
    if (hold) await hold;
    return seen || String(path).startsWith('/api/auth/') ? Response.json({ path }) : Response.json({ error: 'AUTH_REQUIRED' }, { status: 401 });
  };
});
afterEach(() => { Object.assign(globalThis, original); });
const settled = () => new Promise((resolve) => setImmediate(resolve));
const refused = (failure: unknown) => failure instanceof ApiError && failure.status === 401 && failure.code === 'AUTH_REQUIRED';

test('a read waits for the same person and then runs; a change is refused and never repeated', async () => {
  let ended = 0; const api = createApi(() => { ended++; }); api.resume(); alive = false;
  const reads = [api('/api/leads'), api('/api/tasks')]; let answered = 0; for (const read of reads) void read.then(() => { answered++; });
  await settled(); assert.equal(ended, 1, 'the person is told once'); assert.equal(answered, 0);
  await assert.rejects(api('/api/leads/1/notes', { method: 'POST', body: '{}' }), refused);
  assert.equal(calls.filter((call) => call.method === 'POST').length, 0, 'nothing is sent after the session ended');
  await api('/api/auth/me'); // signing in again is not held back
  alive = true; api.resume(); assert.deepEqual(await Promise.all(reads), [{ path: '/api/leads' }, { path: '/api/tasks' }]);
  assert.equal(calls.filter((call) => call.method === 'POST').length, 0, 'the person repeats the change; the page does not');
});
test('a change that meets the ended session is refused with a clear sentence', async () => {
  let ended = 0; const api = createApi(() => { ended++; }); api.resume(); alive = false;
  await assert.rejects(api('/api/leads/1', { method: 'PATCH', body: '{}' }), (failure: unknown) => refused(failure) && /did not run/.test(String(failure)));
  assert.equal(ended, 1); assert.equal(calls.length, 1);
});
test('another account never receives what the previous one waited for', async () => {
  const api = createApi(); api.resume(); alive = false;
  const waiting = api('/api/leads'); await settled(); api.release();
  await assert.rejects(waiting, (failure: unknown) => failure instanceof DOMException && failure.name === 'AbortError');
  alive = true; assert.equal(calls.filter((call) => call.path === '/api/leads').length, 1);
});
test('a late answer to the old session does not end the new one', async () => {
  let ended = 0, release!: () => void; const api = createApi(() => { ended++; }); api.resume(); alive = false;
  hold = new Promise((resolve) => { release = resolve; }); const slow = api('/api/slow'); await settled();
  alive = true; api.resume(); hold = null; release(); assert.deepEqual(await slow, { path: '/api/slow' }); assert.equal(ended, 0);
});
test('before sign-in a refusal is only an answer, and an unreachable server is explained', async () => {
  let ended = 0; const api = createApi(() => { ended++; }); alive = false;
  await assert.rejects(api('/api/leads'), refused); assert.equal(ended, 0);
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(api('/api/leads'), (failure: unknown) => failure instanceof ApiError && failure.code === 'NETWORK_UNREACHABLE' && !/fetch/.test(String(failure)));
});
