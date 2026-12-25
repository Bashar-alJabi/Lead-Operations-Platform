import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { accept, messagingFixture, unknown } from './messaging-fixture.js';

async function fixture(t: TestContext) {
  const f = await messagingFixture(t); const { db, app, org, branch, users } = f; let ip = 0;
  const second = (await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash)
    VALUES(${org},${branch},'second','AGENT','second@faults.test','fixture') RETURNING id`)[0]!.id as string;
  const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object, name = 'manager') => app.inject({ method, url, payload,
    remoteAddress: `127.8.0.${++ip}`, headers: { cookie: users[name]!.cookie, origin: process.env.APP_ORIGIN! } });
  const cv = async (line: number) => (await db`SELECT controller_type,controller_user_id,state,needs_attention_reason AS reason,version FROM conversation WHERE id=${f.lines[line]!.cv}`)[0]!;
  const assign = async (line: number, agentId: string | null) => {
    const [lead] = await db`SELECT version FROM lead WHERE id=${f.lines[line]!.lead}`;
    const response = await call('POST', `/api/leads/${f.lines[line]!.lead}/assignment`, { version: lead!.version, agentId, reason: 'Synthetic redistribution' });
    assert.equal(response.statusCode, 200, response.body);
  };
  const send = (line: number, extra: object = { body: 'Staff reply' }, name = 'agent') =>
    call('POST', `/api/conversations/${f.lines[line]!.cv}/messages`, { idempotencyKey: randomUUID(), ...extra }, name);
  const takeover = async (line: number, name = 'agent') => {
    const response = await call('POST', `/api/conversations/${f.lines[line]!.cv}/takeover`, { version: (await cv(line)).version, reason: 'Continue the service' }, name);
    assert.equal(response.statusCode, 200, response.body); return response.json();
  };
  return { ...f, second, call, cv, assign, send, takeover };
}

test('conversations nobody holds follow the lead to its new owner', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db, users } = f; const agent = users.agent!.id;
  // Owner removed, then someone else assigned.
  await f.assign(0, null);
  assert.deepEqual({ ...await f.cv(0) }, { controller_type: 'NONE', controller_user_id: null, state: 'WAITING_FOR_HUMAN', reason: 'LEAD_UNASSIGNED', version: 2 });
  await f.assign(0, f.second);
  assert.deepEqual({ ...await f.cv(0) }, { controller_type: 'HUMAN', controller_user_id: f.second, state: 'HUMAN_ACTIVE', reason: null, version: 3 });
  assert.deepEqual((await db`SELECT from_controller,from_user_id,to_controller,to_user_id FROM conversation_handoff WHERE conversation_id=${f.lines[0]!.cv} ORDER BY id`).map((row) => ({ ...row })), [
    { from_controller: 'HUMAN', from_user_id: agent, to_controller: 'NONE', to_user_id: null }, { from_controller: 'NONE', from_user_id: null, to_controller: 'HUMAN', to_user_id: f.second }]);
  assert.equal((await f.send(0)).statusCode, 404, 'the previous owner no longer sees the conversation');

  // An unconfirmed send keeps its review through the same two steps, although the new owner now holds the conversation.
  await f.write(1); assert.equal(await processOneMessagingJob(db, unknown()), true);
  await f.assign(1, null); await f.assign(1, agent);
  const uncertain = await f.cv(1); assert.deepEqual([uncertain.controller_user_id, uncertain.reason], [agent, 'SEND_OUTCOME_UNKNOWN']);
  assert.equal((await f.send(1)).json().error, 'SEND_OUTCOME_UNKNOWN'); await f.takeover(1);
  assert.equal((await f.cv(1)).reason, 'SEND_OUTCOME_UNKNOWN', 'taking over is not a review');
  assert.equal((await f.call('POST', `/api/conversations/${f.lines[1]!.cv}/attention/acknowledge`, { version: (await f.cv(1)).version,
    expectedReason: 'SEND_OUTCOME_UNKNOWN', reviewNote: 'Checked with the provider', reviewConfirmed: true })).statusCode, 200);
  assert.equal((await f.send(1)).statusCode, 202);

  // An assistant handoff keeps its own acceptance: assigning the lead does not accept it for the person.
  await db`UPDATE conversation SET controller_type='NONE',controller_user_id=NULL,state='WAITING_FOR_HUMAN',needs_attention_reason='AI_HUMAN_HANDOFF_REQUESTED' WHERE id=${f.lines[2]!.cv}`;
  await f.assign(2, f.second);
  assert.deepEqual([(await f.cv(2)).controller_type, (await f.cv(2)).reason], ['NONE', 'AI_HUMAN_HANDOFF_REQUESTED']);
});

test('conversations of a departed employee in a stopped campaign can be handed out', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db, users } = f; const agent = users.agent!.id;
  assert.equal((await f.call('POST', `/api/campaigns/${f.campaign}/deactivate`)).statusCode, 200);
  const left = await f.call('PATCH', `/api/users/${agent}/status`, { active: false, workPlan: { strategy: 'REVIEW', reason: 'Employee left', scopeVersion: 0 } });
  assert.equal(left.statusCode, 200, left.body); assert.equal(left.json().review, 3);
  for (const line of [0, 1, 2]) {
    assert.equal((await f.cv(line)).state, 'WAITING_FOR_HUMAN'); await f.assign(line, f.second);
    const now = await f.cv(line); assert.deepEqual([now.controller_user_id, now.state, now.reason], [f.second, 'HUMAN_ACTIVE', null]);
  }
  assert.equal((await db`SELECT count(*)::integer AS n FROM conversation WHERE controller_user_id=${agent}`)[0]!.n, 0);
});

test('a cause that has gone no longer blocks staff, and one that remains still does', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const [first, second, third] = f.lines; const sent: string[] = [];
  const list = async (line: number) => (await f.call('GET', `/api/leads/${f.lines[line]!.lead}/conversations`, undefined, 'agent')).json().items[0];
  // The assistant's first message was blocked for lack of consent. Consent is recorded and a person continues.
  await db`UPDATE messaging_consent SET status='UNKNOWN' WHERE contact_id=${first!.contact}`;
  await db`UPDATE conversation SET controller_type='AI',controller_user_id=NULL,state='AI_HANDOFF_REQUIRED',needs_attention_reason='AI_INITIAL_CONTACT_BLOCKED' WHERE id=${first!.cv}`;
  await f.takeover(0); assert.equal((await f.cv(0)).reason, null);
  assert.equal((await f.send(0)).json().error, 'CONSENT_REQUIRED', 'control does not replace consent');
  await db`UPDATE messaging_consent SET status='GRANTED' WHERE contact_id=${first!.contact}`;
  assert.equal((await f.send(0)).statusCode, 202);
  // A leftover reason on a conversation the person already holds is cleared by the same action.
  await db`UPDATE conversation SET needs_attention_reason='AI_INITIAL_CONTACT_BLOCKED' WHERE id=${first!.cv}`;
  await f.takeover(0); assert.equal((await f.cv(0)).reason, null);

  // The reply window ended while the message waited. The message fails, the conversation stays usable.
  const late = await f.write(1, 'Too late');
  await db.begin(async (tx) => { await tx`SET LOCAL session_replication_role=replica`; // Customer messages cannot be edited; only the clock is moved here.
    await tx`UPDATE conversation_message SET received_at=now()-interval '25 hours' WHERE conversation_id=${second!.cv} AND direction='INBOUND'`; });
  assert.equal(await processOneMessagingJob(db, accept(sent)), true); assert.equal(await processOneMessagingJob(db, accept(sent)), true);
  assert.deepEqual([(await f.message(late)).delivery_state, (await f.message(late)).last_error_code, (await f.cv(1)).reason], ['FAILED', 'TEMPLATE_REQUIRED', 'TEMPLATE_REQUIRED']);
  assert.equal((await list(1)).attention_blocks_reply, false);
  assert.equal((await f.send(1)).json().error, 'TEMPLATE_REQUIRED', 'still outside the window');
  const hook = await f.hook([f.change({ messages: [f.text({ from: second!.phone.slice(1), text: { body: 'I am back' } })] }, 'messages', second!.external)]);
  assert.equal(hook.statusCode, 200); while (await processOneInboundEvent(db)) { /* drain */ }
  assert.equal((await f.cv(1)).reason, null);
  assert.equal((await f.message(late)).delivery_state, 'FAILED', 'the late message is never sent by itself');
  assert.equal((await f.send(1, { body: 'Good to hear from you' })).statusCode, 202);
  assert.equal(await processOneMessagingJob(db, accept(sent)), true); assert.deepEqual(sent, ['Staff reply', 'Good to hear from you']);

  // The sending number was off and came back. Sending checks it again; nobody has to reopen the conversation.
  await db`UPDATE messaging_sender SET operator_enabled=false WHERE id=${third!.sender}`;
  assert.equal((await f.send(2)).json().error, 'PINNED_SENDER_DISABLED'); assert.equal((await f.cv(2)).reason, 'PINNED_SENDER_DISABLED');
  assert.equal((await f.send(2)).json().error, 'PINNED_SENDER_DISABLED');
  await db`UPDATE messaging_sender SET operator_enabled=true WHERE id=${third!.sender}`;
  assert.equal((await f.send(2)).statusCode, 202); assert.equal((await f.cv(2)).reason, null);
  // A failed delivery hidden behind a checked reason is not lost with it.
  const failed = await f.send(2, { body: 'Will fail' }); assert.equal(await processOneMessagingJob(db, accept()), true); assert.equal(await processOneMessagingJob(db, accept()), true);
  await db`UPDATE conversation_message SET delivery_rank=2,delivery_state='FAILED' WHERE id=${failed.json().id}`;
  await db`UPDATE conversation SET needs_attention_reason='TEMPLATE_REQUIRED' WHERE id=${third!.cv}`;
  assert.equal((await f.send(2)).json().error, 'DELIVERY_FAILED'); assert.equal((await list(2)).attention_blocks_reply, true);
  // The customer's number changed in the record: still refused, because the check fails again.
  await db`UPDATE contact SET phone='+15559990000',phone_normalized='+15559990000' WHERE id=${first!.contact}`;
  assert.equal((await f.send(0)).json().error, 'PARTICIPANT_CHANGED'); assert.equal((await f.send(0)).json().error, 'PARTICIPANT_CHANGED');
});
