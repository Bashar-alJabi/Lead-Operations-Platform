import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { readIsolation } from './read-isolation.js';

type Account = { role: string; name: string; email: string; password: string; branch: string | null };
type Prepared = { role: string; title: string; customer: string | null; look: string };
type Overview = { lines: { phoneId: string; name: string; branch: string }[]; customers: { name: string; phone: string; phoneId: string | null }[]; forms: { id: string; name: string; branch: string; campaign: string | null; fields: string[] }[];
  bank: { id: string; customer: string; amount: string }[]; accounts: Account[]; cases: Prepared[]; sent: { to: string; text: string; status: string }[]; mail: { to: string; text: string }[] };

const command = resolve('dist/scripts/review/environment.js');
const free = (port: number) => new Promise<boolean>((done) => { const probe = createServer(); probe.once('error', () => done(false)); probe.listen(port, '127.0.0.1', () => probe.close(() => done(true))); });
async function freePorts(): Promise<number> {
  for (let base = 20_000 + Math.floor(Math.random() * 20_000); ; base += 7) if ((await Promise.all([0, 1, 2, 3, 4].map((step) => free(base + step)))).every(Boolean)) return base;
}
async function until<T>(what: string, read: () => Promise<T | false | null | undefined>, seconds = 45): Promise<T> {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await delay(250)) { const found = await read(); if (found) return found; }
  throw new Error(`Did not happen: ${what}`);
}

test('the review environment prepares itself, serves the three roles, answers as the outside world and keeps its data', { timeout: 900_000 }, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lop-review-')), base = await freePorts();
  // What another installation on this computer could have set. None of it may reach the environment.
  const env = { ...process.env, REVIEW_ROOT: root, REVIEW_PORT: String(base), DATABASE_URL: 'postgres://someone:else@127.0.0.1:1/other', OPENAI_API_KEY: 'not-for-the-review', APP_ORIGIN: 'https://real.example' };
  const read = async <T>(name: string) => JSON.parse(await readFile(join(root, name), 'utf8')) as T;
  const log = () => readFile(join(root, 'output.log'), 'utf8');
  const run = (...words: string[]) => promisify(execFile)(process.execPath, [command, ...words], { env, windowsHide: true });
  const state = async () => (await read<{ state: string }>('status.json').catch(() => null))?.state;
  let ended: Promise<number | null> = Promise.resolve(0);
  async function start(): Promise<void> {
    const child = spawn(process.execPath, [command, 'supervise'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (part) => { output += String(part); });
    ended = new Promise((done) => child.once('exit', (code) => { void writeFile(join(root, 'output.log'), output).then(() => done(code), () => done(code)); }));
    await until('the environment is ready', async () => { const now = await state(); if (now === 'FAILED' || child.exitCode !== null) throw new Error(`It ended: ${output.slice(-1500)}`); return now === 'READY'; }, 600);
  }
  t.after(async () => { await run('stop').catch(() => undefined); await ended; await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); });
  await start();

  const app = `http://127.0.0.1:${base}`, desk = `http://127.0.0.1:${base + 1}`;
  const overview = async () => await (await fetch(`${desk}/overview`)).json() as Overview;
  const act = async (name: string, body: unknown, headers: Record<string, string> = { origin: desk }) => (await fetch(`${desk}/do/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })).status;
  async function signIn(account: Account, host = '127.0.0.1') {
    const origin = `http://${host}:${base}`;
    const answer = await fetch(`${app}/api/auth/login`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ email: account.email, password: account.password }) });
    const cookie = answer.headers.getSetCookie()[0]?.split(';')[0] ?? '';
    return { status: answer.status, call: async (method: string, path: string, body?: unknown) => {
      const result = await fetch(`${app}${path}`, { method, headers: { origin, cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: result.status, body: await result.json() as Record<string, any> };
    } };
  }
  const settings = await read<{ databasePassword: string }>('settings.json');
  const db = postgres({ host: '127.0.0.1', port: base + 4, user: 'lead_operations_review', password: settings.databasePassword, database: 'lead_operations_review', max: 1, onnotice() {} });
  const first = await overview();

  await t.test('everybody signs in with their own role, except the person whose account was stopped', async () => {
    const roles = new Map<string, number>();
    for (const account of first.accounts) {
      const { status, call } = await signIn(account);
      if (account.email.startsWith('paris.former@')) { assert.notEqual(status, 200); continue; }
      assert.equal(status, 200, account.email);
      const { body } = await call('GET', '/api/auth/me');
      assert.equal(body.role, account.role); roles.set(account.role, (roles.get(account.role) ?? 0) + 1);
    }
    assert.ok(roles.get('SUPER_ADMIN')! >= 1 && roles.get('MANAGER')! >= 3 && roles.get('AGENT')! >= 5, JSON.stringify([...roles]));
  });

  await t.test('every prepared case can be found by the person it is written for', async () => {
    const pick = (start: string) => first.accounts.find(({ email }) => email.startsWith(start))!;
    const people = { AGENT: await signIn(pick('paris.agent@')), MANAGER: await signIn(pick('paris.manager@')), SUPER_ADMIN: await signIn(pick('admin@')) };
    const elsewhere = new Set(['رقم جديد', 'رنا فهد', 'زياد حمدان واثنان غيره', 'مطر', 'فرع إسطنبول', 'فادي سرور', 'دورة الإنجليزية - مساعد آلي', 'سمير حداد', 'دورات الأعمال', 'واتساب المركز - رمز منتهٍ', 'سلمى رائد']);
    for (const { role, title, customer, look } of first.cases) {
      assert.ok(title && look, title);
      if (!customer || elsewhere.has(customer)) continue;
      const { body } = await people[role as keyof typeof people].call('GET', `/api/leads?q=${encodeURIComponent(customer.replace(' وثلاثة غيره', ''))}`);
      // Two branches know this customer. Only the administrator sees both records.
      assert.equal(body.items?.length, role === 'SUPER_ADMIN' && customer === 'سوسن عبود' ? 2 : 1, `${role} ${title}`);
    }
    const [other] = await db`SELECT (SELECT count(*)::int FROM integration_event WHERE event_kind='INBOUND_MESSAGE' AND state='NEEDS_ATTENTION') AS messages,
      (SELECT count(*)::int FROM source_processing WHERE state='NEEDS_ATTENTION' AND error_code='SOURCE_CAMPAIGN_INACTIVE') AS held,(SELECT count(*)::int FROM source_processing WHERE state='NEEDS_ATTENTION' AND error_code='CONTACT_AMBIGUOUS') AS identities,
      (SELECT count(*)::int FROM source_submission WHERE source_kind='MANUAL' AND state='NEEDS_ATTENTION' AND failure_code='CONTACT_SCOPE_REVIEW') AS shared,(SELECT count(*)::int FROM user_account WHERE name IN ('سلمى رائد','سمير حداد','رنا فهد')) AS staff,
      (SELECT count(*)::int FROM integration_connection WHERE name='واتساب المركز - رمز منتهٍ' AND status<>'CONNECTED') AS broken`;
    assert.ok(other!.messages >= 1); assert.equal(other!.held, 3); assert.ok(other!.identities >= 1); assert.ok(other!.shared >= 1); assert.equal(other!.staff, 3); assert.equal(other!.broken, 1);
  });

  await t.test('no route shows an employee a record of another branch or of another employee', async () => {
    const { leaks, reached, routes, noticed } = await readIsolation(`postgres://lead_operations_review:${settings.databasePassword}@127.0.0.1:${base + 4}/lead_operations_review`);
    assert.deepEqual(leaks, []);
    assert.ok(noticed > 10, 'the check notices other people\'s customers');
    assert.ok(reached.length >= 125, `${reached.length} of ${routes} routes had data`);
  });

  await t.test('a customer writes, the employee answers, and only then a message leaves', async () => {
    const agent = await signIn(first.accounts.find(({ email }) => email.startsWith('paris.agent@'))!, 'agent.localhost'), customer = first.customers.find(({ name }) => name === 'ماري دوبوا')!;
    const question = `سؤال ${randomUUID()}`, answer = `جواب ${randomUUID()}`;
    assert.equal(await act('message', { phoneId: customer.phoneId, phone: customer.phone, text: question }), 200);
    const [message] = await until('the message is in the conversation', async () => { const rows = await db`SELECT conversation_id AS id FROM conversation_message WHERE body=${question}`; return rows.length ? rows : null; });
    assert.equal((await agent.call('GET', `/api/conversations/${message!.id}`)).status, 200);
    const reply = await agent.call('POST', `/api/conversations/${message!.id}/messages`, { body: answer, idempotencyKey: randomUUID() });
    assert.ok(reply.status < 300, JSON.stringify(reply.body));
    const sent = await until('the simulated WhatsApp delivered the answer', async () => (await overview()).sent.find(({ text, status }) => text === answer && ['delivered', 'read'].includes(status)));
    assert.equal(sent.to, customer.phone);
    assert.equal((await overview()).sent.filter(({ text }) => text === answer).length, 1);
  });

  await t.test('a website form becomes a lead and a bank notice confirms the transfer it belongs to', async () => {
    const form = first.forms.find(({ campaign, fields }) => campaign && !campaign.includes('(') && fields.includes('phone'))!, name = `زائر ${randomUUID().slice(0, 8)}`;
    assert.equal(await act('form', { connectionId: form.id, fields: { name, phone: '+33755509901', email: 'visitor@example.com' } }), 200);
    await until('the form became a lead', async () => (await db`SELECT 1 FROM lead l JOIN contact c ON c.id=l.contact_id WHERE c.name=${name}`).length);
    const transfer = first.bank.find(({ customer }) => customer === 'تمارا يونس')!;
    assert.equal(await act('bank', { id: transfer.id }), 200);
    await until('the transfer is confirmed', async () => (await db`SELECT 1 FROM bank_transfer_confirmation WHERE request_id=${transfer.id}`).length);
  });

  await t.test('another website cannot use the console, and the console is not reachable under another name', async () => {
    assert.equal(await act('next-send', { result: 'REJECT' }, { origin: 'https://example.com' }), 403);
    assert.equal(await act('next-send', { result: 'REJECT' }, {}), 403);
    assert.equal((await fetch(`http://localhost:${base + 1}/overview`)).status, 200);
    assert.equal((await fetch(`http://admin.localhost:${base + 1}/overview`).catch(() => ({ status: 403 }))).status, 403);
  });

  // Stopping keeps everything; starting again prepares nothing a second time.
  const leads = async () => Number((await db`SELECT count(*) AS n FROM lead`)[0]!.n), before = await leads();
  assert.match((await run('status')).stdout, new RegExp(app));
  await db.end();
  assert.match((await run('stop')).stdout, /محفوظة/);
  assert.equal(await ended, 0, await log());
  assert.doesNotMatch(await log(), /REVIEW_NETWORK_BLOCKED|"level":"error"|not-for-the-review/, 'no worker failed or tried to leave this computer');
  assert.ok(await free(base) && await free(base + 1) && await free(base + 4), 'nothing keeps running');
  await start();
  const again = postgres({ host: '127.0.0.1', port: base + 4, user: 'lead_operations_review', password: settings.databasePassword, database: 'lead_operations_review', max: 1, onnotice() {} });
  assert.equal(Number((await again`SELECT count(*) AS n FROM lead`)[0]!.n), before);
  await again.end();
  assert.equal((await signIn(first.accounts[0]!)).status, 200);
});

test('reset deletes only a folder that belongs to the review environment', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'lop-review-other-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'somebody')); await writeFile(join(root, 'somebody', 'work.txt'), 'keep');
  await assert.rejects(promisify(execFile)(process.execPath, [command, 'reset'], { env: { ...process.env, REVIEW_ROOT: root }, windowsHide: true }), /was not created by this command\. Nothing was deleted\./);
  assert.ok(existsSync(join(root, 'somebody', 'work.txt')));
});
