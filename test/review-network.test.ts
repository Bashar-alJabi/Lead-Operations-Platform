import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createTcpServer, type AddressInfo } from 'node:net';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

// The guard changes the whole process, so each check runs in a process of its own.
const probe = `
import net from 'node:net'; import tls from 'node:tls'; import https from 'node:https'; import dgram from 'node:dgram';
import dns, { lookup } from 'node:dns'; import { Resolver, resolve4 } from 'node:dns/promises';
const out = {}; const code = (e) => e?.code ?? e?.cause?.code ?? String(e);
const attempt = async (name, run) => { try { out[name] = await run() ?? 'open'; } catch (e) { out[name] = code(e); } };
const socket = (make) => new Promise((done, fail) => { const s = make(); s.on('error', fail); s.on('connect', () => { s.destroy(); done('open'); }); });
await attempt('provider', async () => (await fetch('https://graph.facebook.com/v25.0/1/messages?a=b', { method: 'POST', body: 'x' })).text());
for (const [name, url] of [['website', 'https://example.com/'], ['plainProvider', 'http://graph.facebook.com/'], ['otherPort', 'https://api.openai.com:8443/'], ['similar', 'https://graph.facebook.com.example.com/'], ['address', 'http://192.0.2.1/']])
  await attempt(name, async () => (await fetch(url)).status);
await attempt('tcp', () => socket(() => net.connect(443, '192.0.2.1')));
await attempt('tcpOptions', () => socket(() => net.connect({ host: 'example.com', port: 443 })));
await attempt('tls', () => socket(() => tls.connect({ host: '192.0.2.1', port: 443 })));
await attempt('https', () => new Promise((done, fail) => https.get('https://example.com/', () => done('open')).on('error', fail)));
await attempt('udp', () => { dgram.createSocket('udp4').send('x', 53, '192.0.2.1'); });
await attempt('lookup', () => new Promise((done, fail) => lookup('example.com', (e) => e ? fail(e) : done('open'))));
await attempt('resolve', () => resolve4('example.com'));
await attempt('resolver', () => new Resolver().resolveMx('example.com'));
await attempt('callbackResolver', () => new Promise((done, fail) => new dns.Resolver().resolve4('example.com', (e) => e ? fail(e) : done('open'))));
await attempt('mailName', async () => (await new Resolver().resolve6('mail.review.example.')).join());
await attempt('mail', () => new Promise((done, fail) => { const s = net.connect({ host: '2000::25', port: 587 }); s.on('error', fail); s.on('data', (d) => { s.destroy(); done(String(d)); }); }));
await attempt('mailOtherPort', () => socket(() => net.connect({ host: '2000::25', port: 465 })));
console.log(JSON.stringify(out)); process.exit(0);`;

test('a review process reaches the simulator on this computer and nothing else', async (t) => {
  const seen: string[] = [];
  const simulator = createServer((request, response) => { seen.push(`${request.method} ${request.url}`); response.end('simulated'); });
  const mail = createTcpServer((socket) => { socket.on('error', () => undefined); socket.end('220 simulated'); });
  await Promise.all([simulator, mail].map((server) => new Promise<void>((done) => server.listen(0, '127.0.0.1', done))));
  t.after(() => { simulator.close(); mail.close(); });
  const port = (server: { address(): unknown }) => (server.address() as AddressInfo).port;
  const guard = pathToFileURL(fileURLToPath(new URL('../scripts/review/network.js', import.meta.url))).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--import', guard, '--input-type=module', '-e', probe], {
    timeout: 30_000, windowsHide: true, env: { ...process.env, REVIEW_SIMULATOR: `http://127.0.0.1:${port(simulator)}`, REVIEW_SMTP_PORT: String(port(mail)) } });
  const { provider, mail: greeting, mailName, ...refused } = JSON.parse(stdout) as Record<string, string>;
  assert.equal(provider, 'simulated');
  assert.deepEqual(seen, ['POST /provider/graph.facebook.com/v25.0/1/messages?a=b']);
  assert.equal(greeting, '220 simulated');
  assert.equal(mailName, '2000::25');
  assert.equal(Object.keys(refused).length, 15);
  for (const [name, result] of Object.entries(refused)) assert.equal(result, 'REVIEW_NETWORK_BLOCKED', name);
});
