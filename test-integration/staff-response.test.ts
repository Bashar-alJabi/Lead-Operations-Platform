import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { sampleHumanPerformance } from '../src/performance-routing.js';
import { processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { sha256 } from '../src/security.js';
import { accept, messagingFixture } from './messaging-fixture.js';

// CR-DEC-11, finding 045: a person answers for the time since they received the conversation; the customer's whole wait stays visible.
const hour = 3600;
async function fixture(t: Parameters<typeof messagingFixture>[0]) {
  const f = await messagingFixture(t); const { db } = f;
  const token = randomBytes(32).toString('hex');
  const [second] = await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash)
    VALUES(${f.org},${f.branch},'second','AGENT','second@faults.test','fixture-not-a-login-hash') RETURNING id`;
  await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${second!.id},${sha256(token)},now()+interval '1 hour')`;
  f.users.second = { id: second!.id, cookie: `lop_session=${token}` };
  const ok = async (...args: Parameters<typeof f.api>) => { const r = await f.api(...args); assert.ok(r.statusCode < 300, `${args[1]} ${args[2]} ${r.body}`); return r.json(); };
  const say = async (line: number) => {
    const from = f.lines[line]!.phone.slice(1);
    assert.equal((await f.hook([f.change({ messages: [f.text({ from })] }, 'messages', f.lines[line]!.external)])).statusCode, 200);
    while (await processOneInboundEvent(db)) { /* drain */ }
  };
  // Time passes: everything recorded so far becomes older by this many hours.
  const later = (line: number, hours: number) => db.begin(async (tx) => {
    const cv = f.lines[line]!.cv, by = tx`make_interval(hours=>${hours})`;
    await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE conversation_message SET received_at=received_at-${by},sent_at=sent_at-${by} WHERE conversation_id=${cv}`;
    await tx`UPDATE conversation_responsibility SET since=since-${by} WHERE conversation_id=${cv}`;
  });
  const assign = async (line: number, who: string | null) => {
    const [lead] = await db`SELECT version FROM lead WHERE id=${f.lines[line]!.lead}`;
    return ok('POST', `/api/leads/${f.lines[line]!.lead}/assignment`, 'manager', { version: lead!.version, agentId: who && f.users[who]!.id, reason: 'Synthetic redistribution' });
  };
  const reply = async (line: number, who: string) => {
    await ok('POST', `/api/conversations/${f.lines[line]!.cv}/messages`, who, { body: 'Staff reply', idempotencyKey: randomUUID() });
    assert.equal(await processOneMessagingJob(db, accept()), true);
  };
  const history = async (line: number) => (await db`SELECT u.name FROM conversation_responsibility r LEFT JOIN user_account u ON u.id=r.user_id
    WHERE r.conversation_id=${f.lines[line]!.cv} ORDER BY r.id`).map((row) => row.name as string | null);
  const people = async (): Promise<Record<string, { samples: string; hours: number }>> => Object.fromEntries(
    (await ok('GET', '/api/analytics/agents', 'manager')).items.map((p: { name: string; response_samples: string; response_seconds: string | null }) =>
      [p.name, { samples: p.response_samples, hours: Number(p.response_seconds) / hour }]));
  const overview = async (who = 'manager') => (await ok('GET', '/api/analytics/overview', who)).communication as Record<string, string | null>;
  const routing = (who: string) => db.begin(async (tx) => (await sampleHumanPerformance(tx, f.campaign, f.branch, [f.users[who]!.id],
    { version: 1, response_weight: 100, follow_up_weight: 0, lookback_days: 30, minimum_samples: 1 } as Parameters<typeof sampleHumanPerformance>[4], new Date(Date.now() + 1000)))[0]!);
  return { ...f, ok, say, later, assign, reply, history, people, overview, routing };
}
const near = (actual: number, hours: number, what: string) => assert.ok(Math.abs(actual - hours) < 0.02, `${what}: ${actual} instead of ${hours}`);

test('an inherited conversation counts from the hand-over for the person, and from the first message for the branch', { timeout: 90000 }, async (t) => {
  const f = await fixture(t);
  await f.later(0, 20); await f.assign(0, 'second'); await f.later(0, 1);
  await f.reply(0, 'second');
  const people = await f.people();
  assert.deepEqual(Object.keys(people), ['second']); near(people.second!.hours, 1, 'second');
  const branch = await f.overview();
  near(Number(branch.humanResponseSeconds) / hour, 21, 'customer wait'); near(Number(branch.staffResponseSeconds) / hour, 1, 'staff response');
  assert.equal(branch.staffResponseSamples, '1');
  // Routing uses the same measurement, and the person sees the same figure as the manager.
  const sample = await f.routing('second'); assert.equal(sample.replies, 1); near(sample.responseSeconds! / hour, 1, 'routing');
  near(Number((await f.overview('second')).staffResponseSeconds) / hour, 1, 'own report');
  const detail = (await f.ok('GET', '/api/analytics/leads?metric=HUMAN_CONTACTED', 'manager')).items[0];
  near(Number(detail.human_response_seconds) / hour, 21, 'detail wait'); near(Number(detail.staff_response_seconds) / hour, 1, 'detail response');
});

test('repeated reassignment and an unowned period count only the latest receipt', { timeout: 90000 }, async (t) => {
  const f = await fixture(t);
  await f.later(0, 2); await f.assign(0, 'second'); await f.later(0, 3); await f.assign(0, 'agent'); await f.later(0, 1);
  await f.reply(0, 'agent');
  await f.later(1, 2); await f.assign(1, null); await f.later(1, 5); await f.assign(1, 'second'); await f.later(1, 2);
  await f.reply(1, 'second');
  assert.deepEqual(await f.history(0), ['agent', 'second', 'agent']);
  assert.deepEqual(await f.history(1), ['agent', null, 'second']);
  const people = await f.people();
  near(people.agent!.hours, 1, 'agent'); near(people.second!.hours, 2, 'second');
  near(Number((await f.overview()).humanResponseSeconds) / hour, (6 + 9) / 2, 'customer wait');
});

test('a message that answers nobody is no response, and a customer who writes later starts a new wait', { timeout: 90000 }, async (t) => {
  const f = await fixture(t);
  await f.reply(0, 'agent'); await f.later(0, 4); await f.assign(0, 'second');
  await f.reply(0, 'second'); // nobody was waiting
  assert.equal((await f.people()).second!.samples, '0');
  await f.later(0, 1); await f.say(0); await f.later(0, 3); await f.reply(0, 'second');
  const people = await f.people();
  assert.deepEqual([people.agent!.samples, people.second!.samples], ['1', '1']);
  near(people.second!.hours, 3, 'the customer wrote after the hand-over');
});

test('taking over from the queue, ending and reopening each start a new responsibility', { timeout: 90000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const line = f.lines[0]!;
  // The assistant held it, then asked for a person: the lead's owner answers for it from that moment.
  await db`UPDATE conversation SET state='AI_ACTIVE',controller_type='AI',controller_user_id=NULL WHERE id=${line.cv}`;
  await f.later(0, 6);
  await db`UPDATE conversation SET state='WAITING_FOR_HUMAN',controller_type='NONE' WHERE id=${line.cv}`;
  assert.deepEqual(await f.history(0), ['agent', null, 'agent']);
  await f.later(0, 1);
  const version = (await db`SELECT version FROM conversation WHERE id=${line.cv}`)[0]!.version;
  await f.ok('POST', `/api/conversations/${line.cv}/takeover`, 'agent', { version, reason: 'I answer this customer' });
  assert.deepEqual(await f.history(0), ['agent', null, 'agent'], 'the owner was already responsible while it waited');
  await f.reply(0, 'agent'); near((await f.people()).agent!.hours, 1, 'after the assistant');

  const ended = f.lines[1]!;
  await f.later(1, 2);
  await f.ok('POST', `/api/leads/${ended.lead}/lifecycle`, 'manager', { lifecycle: 'CLOSED' });
  assert.deepEqual(await f.history(1), ['agent', null]);
  await f.later(1, 5);
  await f.ok('POST', `/api/leads/${ended.lead}/lifecycle`, 'manager', { lifecycle: 'OPEN' });
  assert.deepEqual(await f.history(1), ['agent', null, 'agent']);
  await f.later(1, 1); await f.reply(1, 'agent');
  near((await f.people()).agent!.hours, 1, 'after reopening');
});

test('an unowned waiting conversation follows the lead, and nobody can rewrite who was responsible', { timeout: 90000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const line = f.lines[0]!;
  await f.assign(0, null); assert.deepEqual(await f.history(0), ['agent', null]);
  await f.assign(0, 'second'); assert.deepEqual(await f.history(0), ['agent', null, 'second']);
  await assert.rejects(db`UPDATE conversation_responsibility SET since=now() WHERE conversation_id=${line.cv}`, /CONVERSATION_RESPONSIBILITY_IMMUTABLE/);
  await assert.rejects(db`DELETE FROM conversation_responsibility WHERE conversation_id=${line.cv}`, /CONVERSATION_RESPONSIBILITY_IMMUTABLE/);
  await assert.rejects(db`INSERT INTO conversation_responsibility(conversation_id,user_id,since) VALUES(${line.cv},${f.users.agent!.id},now())`, /CONVERSATION_RESPONSIBILITY_IMMUTABLE/);
});

test('the upgrade rebuilds the same history from the records kept before it', { timeout: 90000 }, async (t) => {
  const f = await fixture(t); const { db } = f;
  await f.assign(0, 'second'); await f.assign(0, null); await f.assign(0, 'agent');
  await f.assign(1, 'second'); await f.ok('POST', `/api/leads/${f.lines[1]!.lead}/lifecycle`, 'manager', { lifecycle: 'CLOSED' });
  await f.ok('POST', `/api/leads/${f.lines[1]!.lead}/lifecycle`, 'manager', { lifecycle: 'OPEN' });
  await f.assign(2, 'second'); await f.ok('POST', `/api/leads/${f.lines[2]!.lead}/lifecycle`, 'manager', { lifecycle: 'CLOSED' });
  const rows = (tx: typeof db | Parameters<Parameters<typeof db.begin>[1]>[0]) => tx`SELECT conversation_id,user_id,since,rebuilt FROM conversation_responsibility ORDER BY conversation_id,id`;
  const recorded = await rows(db); const undo = new Error('undo');
  await assert.rejects(db.begin(async (tx) => {
    await tx`SET LOCAL client_min_messages TO warning`;
    for (const [name, table] of [['started', 'conversation'], ['changed', 'conversation']]) await tx.unsafe(`DROP TRIGGER conversation_responsibility_${name} ON ${table}`);
    await tx.unsafe(`DROP TRIGGER lead_responsibility_changed ON lead; DROP TABLE conversation_responsibility CASCADE;
      DROP FUNCTION note_conversation_responsibility(),note_lead_responsibility(),guard_conversation_responsibility();
      DROP FUNCTION IF EXISTS record_conversation_responsibility(conversation); DROP FUNCTION conversation_responsible(conversation)`);
    await tx.unsafe(await readFile('migrations/298_conversation_responsibility.sql', 'utf8'));
    const rebuilt = await rows(tx);
    assert.ok(rebuilt.every((row) => row.rebuilt));
    assert.deepEqual(rebuilt.map((row) => [row.conversation_id, row.user_id]), recorded.map((row) => [row.conversation_id, row.user_id]));
    rebuilt.forEach((row, index) => assert.ok(Math.abs(row.since - recorded[index]!.since) < 2000, 'within the same action'));
    throw undo;
  }), undo);
});
