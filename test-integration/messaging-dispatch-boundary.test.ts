import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import type postgres from 'postgres';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { accept, answer, messagingFixture, unknown } from './messaging-fixture.js';

// The boundary is the committed PREPARED attempt. Before it, a change wins and nothing leaves. After it, the provider may
// already have the message, so the change applies to the next message and the outcome of this one is recorded as it happened.
type Change = (tx: postgres.TransactionSql, f: Fixture) => Promise<unknown>;
type Fixture = Awaited<ReturnType<typeof fixture>>;
async function fixture(t: TestContext) {
  const f = await messagingFixture(t);
  const [second] = await f.db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash)
    VALUES(${f.org},${f.branch},'second','AGENT','second@faults.test','fixture-not-a-login-hash') RETURNING id`;
  const send = async (method: 'POST'|'PUT', path: string, who: string, payload: object) => f.app.inject({ method, url: path, payload,
    headers: { origin: process.env.APP_ORIGIN!, cookie: f.users[who]!.cookie } });
  const state = async (id: string) => { const message = await f.message(id);
    const [job] = await f.db`SELECT j.status FROM outbound_delivery_job l JOIN background_job j ON j.id=l.job_id WHERE l.message_id=${id}`;
    const attempts = (await f.db`SELECT state FROM outbound_send_attempt WHERE message_id=${id} ORDER BY id`).map((row) => row.state as string);
    return { state: message.delivery_state as string, code: message.last_error_code as string | null, job: job!.status as string, attempts }; };
  return { ...f, second: second!.id as string, send, state };
}
const waitingForLock = async (f: Fixture) => { for (let i = 0; i < 400; i++) { await delay(25);
  if ((await f.db`SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`).length) return; }
  assert.fail('the worker never reached the held lead'); };

const changes: Record<string, { change: Change; code: string | null }> = {
  'no change (control)': { change: async () => {}, code: null },
  'the lead moves to another agent': { change: (tx, f) => tx`UPDATE lead SET assigned_agent_id=${f.second},version=version+1 WHERE id=${f.lines[0]!.lead}`, code: 'AUTHOR_NO_LONGER_AUTHORIZED' },
  'a colleague takes the conversation': { change: (tx, f) => tx`UPDATE conversation SET controller_user_id=${f.users.manager!.id} WHERE id=${f.lines[0]!.cv}`, code: 'HUMAN_CONTROLLER_REQUIRED' },
  'the customer withdraws permission': { change: (tx, f) => tx`UPDATE messaging_consent SET status='REVOKED' WHERE contact_id=${f.lines[0]!.contact}`, code: 'DO_NOT_CONTACT' },
  'a restriction is recorded': { change: (tx, f) => tx`UPDATE messaging_consent SET do_not_contact=true WHERE contact_id=${f.lines[0]!.contact}`, code: 'DO_NOT_CONTACT' },
};
for (const [name, { change, code }] of Object.entries(changes)) {
  test(`before the send boundary: ${name}`, { timeout: 60000 }, async (t) => {
    const f = await fixture(t); const id = await f.write(0); const seen: string[] = [];
    let release = () => {}; const gate = new Promise<void>((r) => { release = r; }); let held = () => {}; const holding = new Promise<void>((r) => { held = r; });
    // The change is made but not committed while the worker, which already claimed the message, waits for the same lead.
    const holder = f.db.begin(async (tx) => { await tx`SELECT 1 FROM lead WHERE id=${f.lines[0]!.lead} FOR UPDATE`; await change(tx, f); held(); await gate; });
    await holding; const sending = processOneMessagingJob(f.db, accept(seen));
    await waitingForLock(f); assert.equal(seen.length, 0); release(); await holder; assert.equal(await sending, true);
    assert.deepEqual(await f.state(id), code ? { state: 'FAILED', code, job: 'DEAD', attempts: [] } : { state: 'SENT', code: null, job: 'SUCCEEDED', attempts: ['ACKNOWLEDGED'] });
    assert.equal(seen.length, code ? 0 : 1);
    assert.equal(await processOneMessagingJob(f.db, accept(seen)), false, 'A stopped message is not taken up again'); assert.equal(seen.length, code ? 0 : 1);
  });
}

test('after the send boundary: reassignment, withdrawal and sign-out finish without waiting for the provider, and the outcome is recorded once', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const [line, other] = f.lines; const id = await f.write(0); let calls = 0;
  let reached = () => {}; const atProvider = new Promise<void>((r) => { reached = r; }); let release = () => {}; const gate = new Promise<void>((r) => { release = r; });
  const sending = processOneMessagingJob(f.db, answer(async () => { calls++; reached(); await gate; return { providerMessageId: 'wamid.accepted-late' }; }));
  await atProvider; assert.deepEqual((await f.state(id)).attempts, ['PREPARED'], 'The call really reached the simulated provider');
  const [lead] = await f.db`SELECT version FROM lead WHERE id=${line!.lead}`;
  const moved = await f.send('POST', `/api/leads/${line!.lead}/assignment`, 'manager', { version: lead!.version, agentId: f.second, reason: 'Moved while a message was leaving' });
  assert.equal(moved.statusCode, 200, moved.body);
  const [consent] = await f.db`SELECT version FROM messaging_consent WHERE contact_id=${line!.contact}`;
  const stopped = await f.send('PUT', `/api/leads/${line!.lead}/messaging-consent`, 'manager', { version: consent!.version, status: 'REVOKED', doNotContact: true, source: 'Phone call', evidence: 'The customer asked by phone' });
  assert.equal(stopped.statusCode, 200, stopped.body);
  await f.db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=${f.users.agent!.id}`;
  assert.equal((await f.state(id)).state, 'QUEUED', 'Nothing claims an outcome before the provider answers');
  release(); assert.equal(await sending, true);
  assert.deepEqual(await f.state(id), { state: 'SENT', code: null, job: 'SUCCEEDED', attempts: ['ACKNOWLEDGED'] });
  assert.equal(await processOneMessagingJob(f.db, answer(() => { calls++; return { providerMessageId: 'wamid.second' }; })), false); assert.equal(calls, 1);
  // The history keeps who wrote the message, and the next message to this customer is refused.
  const [saved] = await f.db`SELECT m.author_user_id,l.assigned_agent_id FROM conversation_message m JOIN conversation c ON c.id=m.conversation_id JOIN lead l ON l.id=c.lead_id WHERE m.id=${id}`;
  assert.deepEqual({ ...saved }, { author_user_id: f.users.agent!.id, assigned_agent_id: f.second });
  assert.equal((await f.send('POST', `/api/conversations/${line!.cv}/messages`, 'agent', { body: 'One more', idempotencyKey: randomUUID() })).statusCode, 401);
  await f.db`UPDATE conversation SET controller_type='HUMAN',controller_user_id=${f.users.manager!.id},state='HUMAN_ACTIVE' WHERE id=${line!.cv}`;
  const refused = await f.send('POST', `/api/conversations/${line!.cv}/messages`, 'manager', { body: 'One more', idempotencyKey: randomUUID() });
  assert.equal(refused.statusCode, 409, refused.body); assert.equal(refused.json().error, 'DO_NOT_CONTACT');
  assert.equal((await f.db`SELECT count(*)::int AS n FROM messaging_consent WHERE contact_id=${other!.contact} AND do_not_contact`)[0]!.n, 0);
});

test('signing out keeps a message already handed over, while a deactivated account stops it', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const seen: string[] = [];
  const kept = await f.write(0, 'Written before signing out'); const stopped = await f.write(1, 'Written before deactivation');
  await f.db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=${f.users.agent!.id}`;
  await processOneMessagingJob(f.db, accept(seen)); assert.equal((await f.state(kept)).state, 'SENT'); assert.deepEqual(seen, ['Written before signing out']);
  await f.db`UPDATE user_account SET active=false WHERE id=${f.users.agent!.id}`;
  await processOneMessagingJob(f.db, accept(seen)); assert.deepEqual(await f.state(stopped), { state: 'FAILED', code: 'AUTHOR_NO_LONGER_AUTHORIZED', job: 'DEAD', attempts: [] }); assert.equal(seen.length, 1);
});

test('a staff message that missed the sending hours is kept, never sent by itself, and sent only when its author decides', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const seen: string[] = []; const id = await f.write(0, 'Answer written at closing time');
  const at = (hours: number) => `${String((new Date().getUTCHours() + hours) % 24).padStart(2, '0')}:00`;
  const window = (value: object) => f.db`UPDATE branch SET timezone='UTC',messaging_window=${f.db.json(value as postgres.JSONValue)} WHERE id=${f.branch}`;
  const root = `/api/conversations/${f.lines[0]!.cv}/messages/${id}`; const detail = async () => (await f.api('GET', root + '/delivery', 'agent')).json();
  const again = (version: number) => f.api('POST', root + '/retry', 'agent', { version, reason: 'The customer still needs this answer' });
  await window({ start: at(2), end: at(3) }); await processOneMessagingJob(f.db, accept(seen));
  assert.deepEqual(await f.state(id), { state: 'FAILED', code: 'OUTSIDE_SENDING_WINDOW', job: 'DEAD', attempts: [] });
  assert.deepEqual([(await detail()).outcome, (await detail()).canRequestRecovery], ['NOT_SENT', true]);
  assert.equal((await again(1)).json().error, 'OUTSIDE_SENDING_WINDOW');
  await window({}); // The hours open again. The saved text waits for a person.
  assert.equal(await processOneMessagingJob(f.db, accept(seen)), false); assert.equal(seen.length, 0);
  assert.equal((await f.db`SELECT body FROM conversation_message WHERE id=${id}`)[0]!.body, 'Answer written at closing time');
  assert.equal((await again(1)).statusCode, 202); await processOneMessagingJob(f.db, accept(seen));
  assert.deepEqual(seen, ['Answer written at closing time']); assert.equal((await detail()).outcome, 'ACCEPTED');
  // When the provider may have received it, nobody can send it again from here.
  const uncertain = await f.write(1); await processOneMessagingJob(f.db, unknown());
  const path = `/api/conversations/${f.lines[1]!.cv}/messages/${uncertain}`; const info = (await f.api('GET', path + '/delivery', 'agent')).json();
  assert.deepEqual([info.outcome, info.canRequestRecovery], ['UNCERTAIN', false]);
  assert.equal((await f.api('POST', path + '/retry', 'agent', { version: 1, reason: 'Trying to send it again anyway' })).statusCode, 409);
});
