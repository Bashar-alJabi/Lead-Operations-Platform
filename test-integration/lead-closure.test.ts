import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { emptyAIBehaviorPolicy } from '../src/ai/behavior-policy.js';
import { processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { accept, messagingFixture } from './messaging-fixture.js';

type Fixture = Awaited<ReturnType<typeof messagingFixture>>;
const conversation = async (f: Fixture, id: string) => (await f.db`SELECT state,controller_type,controller_user_id,needs_attention_reason
  FROM conversation WHERE id=${id}`)[0]!;
const task = async (f: Fixture, line: number, owner: string|null, title: string) => (await f.db`INSERT INTO follow_up(lead_id,owner_user_id,note,due_at)
  VALUES(${f.lines[line]!.lead},${owner},${title},now()+interval '1 day') RETURNING id`)[0]!.id as string;
const taskState = async (f: Fixture, id: string) => (await f.db`SELECT status FROM follow_up WHERE id=${id}`)[0]!.status;
const lifecycle = (f: Fixture, line: number, value: string, actor = 'manager') =>
  f.api('POST', `/api/leads/${f.lines[line]!.lead}/lifecycle`, actor, { lifecycle: value });
async function customerWrites(f: Fixture, extra: object = {}) {
  const message = f.text(extra);
  assert.equal((await f.hook([f.change({ messages: [message] })])).statusCode, 200);
  while (await processOneInboundEvent(f.db));
  return (await f.db`SELECT id,state,failure_code,lead_id,conversation_id FROM integration_event WHERE payload->'message'->>'id'=${message.id}`)[0]!;
}
const secondLead = async (f: Fixture) => (await f.db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id)
  VALUES(${f.org},${f.branch},${f.campaign},${f.lines[0]!.contact},'MANUAL',${f.users.agent!.id}) RETURNING id`)[0]!.id as string;

test('Closing a lead shows and ends its own work, keeps independent tasks, and reopening gives the conversation back', async (t) => {
  const f = await messagingFixture(t); const line = f.lines[0]!;
  const own = await task(f, 0, f.users.agent!.id, 'Call the customer'); const unowned = await task(f, 0, null, 'Nobody yet');
  const administrative = await task(f, 0, f.users.manager!.id, 'Check the contract file');
  const queued = await f.write(0, 'Written before the closure');

  const impact = await f.api('GET', `/api/leads/${line.lead}/closure-impact`, 'manager');
  assert.deepEqual(impact.json(), { conversations: 1, awaitingReply: 0, followUps: { closed: 2, archived: 3 }, contactUnfinished: false });
  assert.equal((await f.api('GET', `/api/leads/${line.lead}/closure-impact`, 'other')).statusCode, 404);
  assert.equal((await f.api('GET', `/api/leads/${line.lead}/closure-impact`, 'agent')).statusCode, 403);

  assert.equal((await lifecycle(f, 0, 'CLOSED')).statusCode, 200);
  assert.deepEqual(await conversation(f, line.cv), { state: 'CLOSED', controller_type: 'NONE', controller_user_id: null, needs_attention_reason: null });
  assert.deepEqual([await taskState(f, own), await taskState(f, unowned), await taskState(f, administrative)], ['CANCELLED', 'CANCELLED', 'OPEN']);
  const [history] = await f.db`SELECT event_type,actor_user_id,detail->>'reason' AS reason FROM follow_up_history WHERE follow_up_id=${own} ORDER BY id DESC LIMIT 1`;
  assert.deepEqual({ ...history }, { event_type: 'CANCELLED', actor_user_id: f.users.manager!.id, reason: 'LEAD_CLOSED' });
  assert.equal((await f.db`SELECT count(*)::int AS n FROM conversation_message WHERE conversation_id=${line.cv}`)[0]!.n, 2);
  assert.equal((await f.db`SELECT count(*)::int AS n FROM audit_log WHERE action='CONVERSATION_CLOSED' AND target_id=${line.cv}`)[0]!.n, 1);

  // A message that was waiting when the lead closed is never sent, not even after the lead is open again.
  const seen: string[] = [];
  await processOneMessagingJob(f.db, accept(seen));
  assert.equal((await lifecycle(f, 0, 'OPEN')).statusCode, 200);
  assert.deepEqual(await conversation(f, line.cv), { state: 'HUMAN_ACTIVE', controller_type: 'HUMAN', controller_user_id: f.users.agent!.id, needs_attention_reason: null });
  while (await processOneMessagingJob(f.db, accept(seen)));
  assert.deepEqual(seen, []); assert.notEqual((await f.message(queued)).delivery_state, 'SENT');
  assert.equal(await taskState(f, own), 'CANCELLED');

  // Staff ended this conversation themselves, so reopening the lead does not bring it back.
  const { version } = (await f.db`SELECT version FROM conversation WHERE id=${line.cv}`)[0]!;
  assert.equal((await f.api('POST', `/api/conversations/${line.cv}/close`, 'agent', { version, reason: 'Finished by staff' })).statusCode, 200);
  assert.equal((await lifecycle(f, 0, 'CLOSED')).statusCode, 200); assert.equal((await lifecycle(f, 0, 'OPEN')).statusCode, 200);
  assert.equal((await conversation(f, line.cv)).state, 'CLOSED');

  // Archiving ends every open task, as before, and an unconfirmed send keeps its review.
  await f.db`UPDATE conversation SET needs_attention_reason='SEND_OUTCOME_UNKNOWN' WHERE id=${f.lines[1]!.cv}`;
  const archived = await task(f, 1, f.users.manager!.id, 'Administrative task');
  assert.equal((await lifecycle(f, 1, 'ARCHIVED')).statusCode, 200);
  assert.equal(await taskState(f, archived), 'CANCELLED');
  assert.deepEqual(await conversation(f, f.lines[1]!.cv), { state: 'CLOSED', controller_type: 'NONE', controller_user_id: null, needs_attention_reason: 'SEND_OUTCOME_UNKNOWN' });
  await f.db`UPDATE lead SET assigned_agent_id=NULL WHERE id=${f.lines[1]!.lead}`;
  assert.equal((await lifecycle(f, 1, 'OPEN')).statusCode, 200);
  assert.deepEqual(await conversation(f, f.lines[1]!.cv), { state: 'WAITING_FOR_HUMAN', controller_type: 'NONE', controller_user_id: null, needs_attention_reason: 'SEND_OUTCOME_UNKNOWN' });
});

test('A closure waits for the outcome of an external contact', async (t) => {
  const f = await messagingFixture(t); const line = f.lines[0]!;
  await f.db`INSERT INTO external_contact_attempt(id,lead_id,conversation_id,channel,started_by,phone_consent_source)
    VALUES(${randomUUID()},${line.lead},${line.cv},'PHONE',${f.users.agent!.id},'Asked for a call')`;
  assert.equal((await f.api('GET', `/api/leads/${line.lead}/closure-impact`, 'manager')).json().contactUnfinished, true);
  const refused = await lifecycle(f, 0, 'CLOSED');
  assert.equal(refused.statusCode, 409, refused.body); assert.equal(refused.json().error, 'EXTERNAL_CONTACT_OUTCOME_REQUIRED');
  assert.equal((await f.db`SELECT lifecycle FROM lead WHERE id=${line.lead}`)[0]!.lifecycle, 'OPEN');
  assert.equal((await conversation(f, line.cv)).state, 'HUMAN_ACTIVE');
});

test('A returning customer reaches the only open lead without manual matching', async (t) => {
  const f = await messagingFixture(t); const line = f.lines[0]!;
  assert.equal((await lifecycle(f, 0, 'CLOSED')).statusCode, 200);
  const next = await secondLead(f);
  const first = await customerWrites(f);
  assert.deepEqual([first.state, first.lead_id], ['PROCESSED', next]); assert.notEqual(first.conversation_id, line.cv);
  // Two open leads are a real ambiguity and stay with a person.
  await secondLead(f);
  await f.db`UPDATE conversation SET state='CLOSED',controller_type='NONE',controller_user_id=NULL,closed_at=clock_timestamp() WHERE id=${first.conversation_id}`;
  assert.equal((await customerWrites(f)).failure_code, 'MULTIPLE_RETURNING_CONVERSATIONS');
});

test('The campaign rule reopens a returning customer while the campaign takes no new requests', async (t) => {
  const f = await messagingFixture(t); const line = f.lines[0]!;
  const rule = await f.app.inject({ method: 'PUT', url: `/api/ai/campaigns/${f.campaign}/behavior-policy`,
    headers: { origin: process.env.APP_ORIGIN!, cookie: f.users.manager!.cookie }, payload: { version: 0, reason: 'Returning customers',
      definition: { ...emptyAIBehaviorPolicy(), returningContact: { closedConversation: 'REOPEN_EXISTING', closedLead: 'REOPEN_EXISTING' } } } });
  assert.equal(rule.statusCode, 200, rule.body);
  assert.equal((await lifecycle(f, 0, 'CLOSED')).statusCode, 200);
  await f.db`UPDATE campaign SET status='INACTIVE' WHERE id=${f.campaign}`;
  const back = await customerWrites(f);
  assert.deepEqual([back.state, back.lead_id, back.conversation_id], ['PROCESSED', line.lead, line.cv]);
  assert.equal((await f.db`SELECT lifecycle FROM lead WHERE id=${line.lead}`)[0]!.lifecycle, 'OPEN');
  assert.deepEqual(await conversation(f, line.cv), { state: 'WAITING_FOR_HUMAN', controller_type: 'NONE', controller_user_id: null, needs_attention_reason: 'NO_HUMAN_CONTROLLER' });
});

test('A manager reopens an ended lead and attaches its message in one step', async (t) => {
  const f = await messagingFixture(t); const line = f.lines[0]!;
  assert.equal((await lifecycle(f, 0, 'CLOSED')).statusCode, 200);
  const waiting = await customerWrites(f);
  assert.equal(waiting.failure_code, 'CLOSED_LEAD_REQUIRES_REVIEW');
  const path = `/api/messaging/connections/${f.connection}/inbound-review/${waiting.id}`;
  const detail = (await f.api('GET', path, 'manager')).json();
  assert.deepEqual([detail.leads, detail.conversations], [[], []]);
  assert.deepEqual(detail.endedLeads.map((lead: { id: string; lifecycle: string }) => [lead.id, lead.lifecycle]), [[line.lead, 'CLOSED']]);
  // Without the explicit choice nothing is reopened, and another customer's lead is never accepted.
  assert.equal((await f.api('POST', path + '/resolve', 'manager', { leadId: line.lead })).statusCode, 409);
  assert.equal((await f.api('POST', path + '/resolve', 'manager', { leadId: f.lines[1]!.lead, reopen: true })).statusCode, 404);
  assert.equal((await f.api('POST', path + '/resolve', 'other', { leadId: line.lead, reopen: true })).statusCode, 404);
  assert.equal((await f.db`SELECT lifecycle FROM lead WHERE id=${line.lead}`)[0]!.lifecycle, 'CLOSED');
  const attached = await f.api('POST', path + '/resolve', 'manager', { leadId: line.lead, reopen: true });
  assert.equal(attached.statusCode, 200, attached.body);
  assert.deepEqual([attached.json().leadId, attached.json().conversationId], [line.lead, line.cv]);
  assert.deepEqual(await conversation(f, line.cv), { state: 'HUMAN_ACTIVE', controller_type: 'HUMAN', controller_user_id: f.users.agent!.id, needs_attention_reason: null });
  assert.equal((await f.db`SELECT count(*)::int AS n FROM conversation_message WHERE conversation_id=${line.cv} AND direction='OUTBOUND'`)[0]!.n, 0);
});
