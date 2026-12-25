import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { applyDeliveryEvent, processOnePendingDeliveryEvent } from '../src/messaging/delivery-events.js';
import { processInboundEvent, processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOneIntegrationEvent } from '../src/messaging/event-processing.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { ProviderSendError } from '../src/messaging/providers.js';
import { accept, answer, fail, messagingFixture, sign, unknown, waba } from './messaging-fixture.js';

async function fixture(t: TestContext) {
  const f = await messagingFixture(t); const { db, connection } = f;
  const health = async () => (await db`SELECT c.status,c.unknown_outcome_streak AS streak,c.cooldown_until>now() AS paused,c.last_error_code,
      (SELECT array_agg(s.unknown_outcome_streak ORDER BY s.external_sender_id) FROM messaging_sender s WHERE s.connection_id=c.id) AS sender_streaks,
      (SELECT array_agg(COALESCE(s.cooldown_until>now(),false) ORDER BY s.external_sender_id) FROM messaging_sender s WHERE s.connection_id=c.id) AS sender_paused,
      (SELECT array_agg(s.health ORDER BY s.external_sender_id) FROM messaging_sender s WHERE s.connection_id=c.id) AS sender_health
    FROM integration_connection c WHERE c.id=${connection}`)[0]!;
  return { ...f, health };
}

test('a mixed signed callback stores every usable item and holds the rest without refusing its neighbours', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f;
  const good = f.text(); const nul = f.text({ text: { body: 'before \u0000 \ud800 after' } });
  const future = f.text({ type: 'hologram', hologram: { shape: 'cube' }, text: undefined });
  const changes = [
    f.change({ messages: [good, { from: '15550002221', type: 'text' }, nul, future, 'not an object'],
      statuses: [{ id: 'wamid.elsewhere', status: 'delivered', timestamp: f.now(), recipient_id: '15550002221' },
        { id: 'wamid.elsewhere', status: 'warehoused', timestamp: f.now(), recipient_id: '15550002221' }, { status: 'read' }] }),
    f.change({ event: 'APPROVED', message_template_id: 7 }, 'message_template_status_update'),
    f.change({ user_preferences: [{ wa_id: '15550002222', category: 'marketing_messages', value: 'stop', timestamp: f.now() }] }, 'user_preferences'),
    { field: 'messages', value: { messages: [f.text()] } }, 'broken',
  ];
  const others = [{ id: '999999999', changes: [f.change({ messages: [f.text({ text: { body: 'Another account' } })] })] }];
  const first = await f.hook(changes, others);
  assert.equal(first.statusCode, 200, first.body);
  const rows = await db`SELECT event_kind,state,failure_code,count(*)::integer AS n FROM integration_event WHERE connection_id=${f.connection} GROUP BY 1,2,3 ORDER BY 1,2,3`;
  assert.deepEqual(rows.map((r) => [r.event_kind, r.state, r.failure_code, r.n]), [
    ['CONTACT_PREFERENCE','RECEIVED',null,1], ['DELIVERY_STATUS','RECEIVED',null,1],
    ['INBOUND_MESSAGE','NEEDS_ATTENTION','INBOUND_PROCESSING_NOT_READY',3],
    ['UNRECOGNIZED','IGNORED','DELIVERY_STATUS_UNSUPPORTED',1], ['UNRECOGNIZED','IGNORED','WEBHOOK_ENTRY_OUT_OF_SCOPE',1],
    ['UNRECOGNIZED','IGNORED','WEBHOOK_FIELD_UNSUPPORTED',1], ['UNRECOGNIZED','NEEDS_ATTENTION','DELIVERY_STATUS_INVALID',1],
    ['UNRECOGNIZED','NEEDS_ATTENTION','INBOUND_ITEM_INVALID',2], ['UNRECOGNIZED','NEEDS_ATTENTION','WEBHOOK_CHANGE_INVALID',1],
    ['UNRECOGNIZED','NEEDS_ATTENTION','WEBHOOK_SENDER_INVALID',1]]);
  assert.equal(first.json().created, 13);
  assert.equal((await f.hook(changes, others)).json().created, 0, 'the provider may repeat the same callback');
  assert.equal((await db`SELECT count(*)::integer AS n FROM integration_event WHERE payload::text LIKE '%Another account%'`)[0]!.n, 0);
  // The two readable messages reach the conversation. The unfamiliar type waits for a person.
  while (await processOneInboundEvent(db)) { /* drain */ }
  const bodies = (await db`SELECT body FROM conversation_message WHERE direction='INBOUND' AND conversation_id=${f.lines[0]!.cv} ORDER BY created_at,id`).map((r) => r.body);
  assert.ok(bodies.includes('Hello')); assert.ok(bodies.some((body: string) => body?.startsWith('before \ufffd')));
  // Managers see unreadable items in the same review list, once, and may close them with a reason.
  const review = `/api/messaging/connections/${f.connection}/inbound-review`;
  assert.equal((await f.api('GET', review, 'agent')).statusCode, 403); assert.equal((await f.api('GET', review, 'other')).statusCode, 404);
  const items = (await f.api('GET', review + '?limit=50', 'manager')).json().items as { id: string; event_kind: string; failure_code: string }[];
  const unreadable = items.filter((item) => item.event_kind === 'UNRECOGNIZED'); assert.equal(unreadable.length, 5);
  const detail = (await f.api('GET', `${review}/${unreadable[0]!.id}`, 'manager')).json();
  assert.equal(detail.event.eventKind, 'UNRECOGNIZED'); assert.equal(detail.event.participantLast4, null); assert.deepEqual(detail.leads, []);
  assert.equal((await f.api('POST', `${review}/${unreadable[0]!.id}/resolve`, 'manager', { leadId: f.lines[0]!.lead })).statusCode, 404);
  assert.equal((await f.api('POST', `${review}/${unreadable[0]!.id}/ignore`, 'manager', { reason: 'Unknown provider content' })).statusCode, 200);
  const notices = await db`SELECT count(*)::integer AS n FROM operational_notification_source s JOIN integration_event e ON e.id=s.inbound_event_id WHERE e.event_kind='UNRECOGNIZED'`;
  assert.equal(notices[0]!.n, 1);
});

test('callback admission refuses unsigned, foreign, empty and oversized requests but accepts a large signed burst', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: waba, changes: [] }] });
  for (const signature of ['', 'sha256=zz', 'sha256=' + '0'.repeat(64)]) assert.equal((await f.post(raw, signature)).statusCode, 403);
  assert.equal((await f.post(raw)).statusCode, 400);
  assert.equal((await f.post(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '1', changes: [f.change({ messages: [f.text()] })] }] }))).statusCode, 400);
  assert.equal((await f.post('{"broken":')).statusCode, 400);
  assert.equal((await db`SELECT count(*)::integer AS n FROM integration_event`)[0]!.n, 0);
  const burst = Array.from({ length: 900 }, () => f.text({ text: { body: 'x'.repeat(1500) } })); // about 1.6 MB, refused before
  const large = await f.hook([f.change({ messages: burst })]); assert.equal(large.statusCode, 200, large.body); assert.equal(large.json().created, 900);
  assert.equal((await f.hook([f.change({ messages: [f.text({ text: { body: 'x'.repeat(3 * 1024 * 1024) } })] })])).statusCode, 413);
  // 150 callbacks inside one minute from one address exceed the old limit of 120.
  const codes = new Set<number>();
  for (let n = 0; n < 150; n++) { const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: waba, changes: [f.change({ messages: [f.text()] })] }] });
    codes.add((await f.app.inject({ method: 'POST', url: `/api/webhooks/messaging/meta/${f.connection}`, payload: body, remoteAddress: '127.9.9.9',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(body) } })).statusCode); }
  assert.deepEqual([...codes], [200]);
});

test('a customer without a phone number waits for proof, is linked once and is never guessed', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const user = 'FR.synthetic-user-1'; const line = f.lines[0]!;
  const hidden = (from_user_id = user) => ({ ...f.text({ from_user_id }), from: undefined });
  const receive = async (item: object) => { assert.equal((await f.hook([f.change({ messages: [item] })])).statusCode, 200);
    while (await processOneInboundEvent(db)) { /* drain */ } };
  const waiting = async () => (await db`SELECT id FROM integration_event WHERE failure_code='PARTICIPANT_PHONE_UNAVAILABLE' ORDER BY received_at,id`).map((r) => r.id as string);
  await receive(hidden()); const [event] = await waiting(); assert.ok(event);
  assert.equal(await processOneInboundEvent(db), false, 'an unlinked message must not spin in the queue');
  const review = `/api/messaging/connections/${f.connection}/inbound-review/${event}`;
  const detail = (await f.api('GET', review, 'manager')).json(); assert.equal(detail.event.phoneRequired, true); assert.deepEqual(detail.leads, []);
  assert.equal((await f.api('POST', review + '/candidates', 'agent', { phone: line.phone })).statusCode, 403);
  assert.equal((await f.api('POST', review + '/candidates', 'other', { phone: line.phone })).statusCode, 404);
  assert.equal((await f.api('POST', review + '/candidates', 'manager', { phone: '0555' })).statusCode, 400);
  const candidates = (await f.api('POST', review + '/candidates', 'manager', { phone: line.phone })).json();
  assert.equal(candidates.conversations[0].id, line.cv);
  assert.equal((await db`SELECT count(*)::integer AS n FROM messaging_participant_identity`)[0]!.n, 0, 'looking up a phone records nothing');
  const resolve = { conversationId: line.cv, participant: { phone: line.phone, reason: 'Customer confirmed the number by telephone' } };
  assert.equal((await f.api('POST', review + '/resolve', 'manager', { conversationId: line.cv })).statusCode, 409);
  const resolved = await f.api('POST', review + '/resolve', 'manager', resolve); assert.equal(resolved.statusCode, 200, resolved.body);
  assert.deepEqual((await db`SELECT method,participant_ref,confirmed_by FROM messaging_participant_identity`).map((r) => ({ ...r })),
    [{ method: 'STAFF_CONFIRMED', participant_ref: line.phone, confirmed_by: f.users.manager!.id }]);
  const audit = await db`SELECT detail FROM audit_log WHERE action='INBOUND_PARTICIPANT_CONFIRMED'`;
  assert.equal(audit.length, 1); assert.ok(!JSON.stringify(audit[0]!.detail).includes(line.phone));
  await receive(hidden()); assert.deepEqual(await waiting(), [], 'the confirmed link serves later messages');
  // A signed event that carries both identifiers proves another link and releases what was waiting for it.
  const second = 'FR.synthetic-user-2'; await receive(hidden(second)); assert.equal((await waiting()).length, 1);
  await receive(f.text({ from: f.lines[1]!.phone.slice(1), from_user_id: second })); assert.deepEqual(await waiting(), []);
  assert.equal((await db`SELECT method FROM messaging_participant_identity WHERE provider_user_id=${second}`)[0]!.method, 'SIGNED_EVENT');
  // Contradicting proof stops the link. Later messages return to a person instead of the wrong customer.
  await receive(f.text({ from: f.lines[2]!.phone.slice(1), from_user_id: second }));
  assert.ok((await db`SELECT conflicted_at FROM messaging_participant_identity WHERE provider_user_id=${second}`)[0]!.conflicted_at);
  await receive(hidden(second)); assert.equal((await waiting()).length, 1);
  await assert.rejects(db`UPDATE messaging_participant_identity SET participant_ref=${line.phone} WHERE provider_user_id=${second}`);
});

test('an uncertain send pauses only its sender; repeated uncertainty pauses the connection and one trial restores it', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f;
  const lost = await f.write(0, 'Uncertain'); await db`UPDATE background_job SET run_after=now()-interval '1 minute'`;
  assert.equal(await processOneMessagingJob(db, unknown()), true);
  const others = [await f.write(1, 'Second customer'), await f.write(2, 'Third customer')];
  const seen: string[] = []; while (await processOneMessagingJob(db, accept(seen))) { /* drain */ }
  assert.deepEqual(seen.sort(), ['Second customer', 'Third customer']);
  assert.equal((await f.message(lost)).delivery_state, 'UNKNOWN'); for (const id of others) assert.equal((await f.message(id)).delivery_state, 'SENT');
  let state = await f.health(); assert.equal(state.status, 'CONNECTED'); assert.equal(state.streak, 0, 'a clear answer from the provider ends the streak');
  assert.deepEqual(state.sender_paused, [true, false, false]); assert.deepEqual(state.sender_streaks, [1, 0, 0]);
  // Three uncertain answers in a row question the provider path itself.
  for (const n of [0, 1, 2]) { await db`UPDATE messaging_sender SET cooldown_until=NULL`;
    if (n === 0) await db`UPDATE conversation SET needs_attention_reason=NULL WHERE id=${f.lines[0]!.cv}`;
    await f.write(n, 'Streak ' + n); assert.equal(await processOneMessagingJob(db, unknown()), true); }
  state = await f.health(); assert.equal(state.status, 'CONNECTED'); assert.equal(state.streak, 3); assert.equal(state.paused, true);
  const alerts = () => db`SELECT condition FROM operational_notification_source WHERE event_type='INTEGRATION_ALERT' AND connection_id=${f.connection} ORDER BY ordinal`;
  assert.deepEqual((await alerts()).map((r) => r.condition), ['WARNING']);
  const catalog = (await f.api('GET', '/api/integrations?alertsOnly=true', 'manager')).json().items;
  assert.equal(catalog.length, 1); assert.equal(catalog[0].health, 'DEGRADED'); assert.equal(catalog[0].requiredAction, 'REVIEW');
  const queue = (await f.api('GET', `/api/messaging/connections/${f.connection}/queue-health`, 'manager')).json(); assert.equal(queue.pausedAfterUncertainty, true);
  // After the pause a single message tests the path while the other senders wait for its answer.
  await db`UPDATE messaging_sender SET cooldown_until=NULL`; await db`UPDATE conversation SET needs_attention_reason=NULL`;
  const trial = await f.write(1, 'Trial'); await f.write(2, 'Waits');
  assert.equal(await processOneMessagingJob(db, accept()), false, 'nothing leaves during the pause');
  await db`UPDATE integration_connection SET cooldown_until=NULL WHERE id=${f.connection}`;
  let release = () => {}; let started = () => {}; const entered = new Promise<void>((r) => { started = r; }); const held = new Promise<void>((r) => { release = r; });
  const running = processOneMessagingJob(db, answer(async () => { started(); await held; return { providerMessageId: 'wamid.trial' }; }));
  await entered; const parallel = await processOneMessagingJob(db, accept()); release(); await running;
  assert.equal(parallel, false, 'only one trial at a time'); assert.equal((await f.message(trial)).delivery_state, 'SENT');
  assert.equal((await f.health()).streak, 0); assert.deepEqual((await alerts()).map((r) => r.condition), ['WARNING', null]);
  assert.equal(await processOneMessagingJob(db, accept()), true, 'normal sending resumes by itself');
  assert.equal((await f.message(lost)).delivery_state, 'UNKNOWN', 'the uncertain message is never sent again');
  assert.equal((await db`SELECT count(*)::integer AS n FROM outbound_send_attempt WHERE message_id=${lost}`)[0]!.n, 1);
});

test('a signed callback carrying the attempt reference completes the uncertain message without another send', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const line = f.lines[0]!; const references: string[] = [];
  const uncertain = answer((input) => { references.push(input.callbackId!); throw new ProviderSendError('UNKNOWN', 'PROVIDER_SEND_OUTCOME_UNKNOWN'); });
  const status = (callback: string, extra: object = {}) => ({ id: 'wamid.found-' + callback.slice(0, 8), status: 'delivered', timestamp: f.now(),
    recipient_id: line.phone.slice(1), biz_opaque_callback_data: callback, ...extra });
  const id = await f.write(0); await processOneMessagingJob(db, uncertain);
  assert.match(references[0]!, /^[0-9a-f-]{36}$/); assert.ok(!references[0]!.includes(id), 'the reference reveals no internal identifier');
  const attention = async () => (await db`SELECT needs_attention_reason AS reason FROM conversation WHERE id=${line.cv}`)[0]!.reason;
  assert.equal(await attention(), 'SEND_OUTCOME_UNKNOWN');
  // A reference that names a different customer proves nothing.
  await f.hook([f.change({ statuses: [status(references[0]!, { recipient_id: f.lines[1]!.phone.slice(1) })] })]);
  await processOnePendingDeliveryEvent(db); assert.equal((await f.message(id)).delivery_state, 'UNKNOWN');
  await f.hook([f.change({ statuses: [status(references[0]!, { status: 'read', id: 'wamid.real' })] })]);
  while (await processOnePendingDeliveryEvent(db)) { /* drain */ }
  const done = await f.message(id); assert.equal(done.delivery_state, 'READ'); assert.equal(done.provider_message_id, 'wamid.real');
  assert.equal(await attention(), null);
  const attempt = (await db`SELECT state,reconciled_event_id FROM outbound_send_attempt WHERE message_id=${id}`)[0]!;
  assert.equal(attempt.state, 'UNKNOWN', 'history keeps what was known at the time'); assert.ok(attempt.reconciled_event_id);
  assert.equal((await db`SELECT count(*)::integer AS n FROM audit_log WHERE action='OUTBOUND_SEND_OUTCOME_RECONCILED' AND target_id=${id}`)[0]!.n, 1);
  assert.equal(references.length, 1); assert.equal(await processOneMessagingJob(db, accept()), false);
});

test('each provider refusal stops only what it concerns', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f;
  const send = async (line: number, ...error: ConstructorParameters<typeof ProviderSendError>) => {
    await db`UPDATE integration_connection SET cooldown_until=NULL WHERE id=${f.connection}`; await db`UPDATE messaging_sender SET cooldown_until=NULL`;
    const id = await f.write(line); assert.equal(await processOneMessagingJob(db, fail(...error)), true); return id; };
  const refused = await send(0, 'REJECTED', 'PROVIDER_RECIPIENT_UNREACHABLE', undefined, 'MESSAGE', 131026);
  assert.equal((await f.message(refused)).last_error_code, 'PROVIDER_RECIPIENT_UNREACHABLE');
  assert.equal((await db`SELECT provider_error_code FROM outbound_send_attempt WHERE message_id=${refused}`)[0]!.provider_error_code, 131026);
  let state = await f.health(); assert.equal(state.status, 'CONNECTED'); assert.deepEqual(state.sender_paused, [false, false, false]);
  // Too many messages to one customer delay that message only.
  const slowed = await send(0, 'RETRYABLE', 'PROVIDER_RECIPIENT_RATE_LIMITED', 60, 'MESSAGE', 131056);
  assert.equal((await f.message(slowed)).delivery_state, 'QUEUED'); state = await f.health();
  assert.deepEqual([state.paused, ...state.sender_paused], [null, false, false, false]);
  await db`UPDATE background_job SET status='DEAD' WHERE status='QUEUED'`; await db`UPDATE conversation_message SET delivery_state='FAILED' WHERE id=${slowed}`;
  const senderLimit = await send(1, 'RETRYABLE', 'PROVIDER_RATE_LIMITED', 30, 'SENDER', 130429); state = await f.health();
  assert.deepEqual([state.paused, ...state.sender_paused], [null, false, true, false]);
  await db`UPDATE background_job SET status='DEAD' WHERE status='QUEUED'`; await db`UPDATE conversation_message SET delivery_state='FAILED' WHERE id=${senderLimit}`;
  await send(1, 'REJECTED', 'PROVIDER_SENDER_NOT_READY', undefined, 'SENDER', 133010); state = await f.health();
  assert.deepEqual(state.sender_health, ['HEALTHY', 'UNKNOWN', 'HEALTHY']); assert.equal(state.status, 'CONNECTED');
  await send(2, 'REJECTED', 'PROVIDER_BILLING_BLOCKED', undefined, 'CONNECTION', 131042); state = await f.health();
  assert.equal(state.status, 'ERROR'); assert.deepEqual(state.sender_health, ['UNKNOWN', 'UNKNOWN', 'UNKNOWN']);
  await db`UPDATE integration_connection SET status='CONNECTED' WHERE id=${f.connection}`; await db`UPDATE messaging_sender SET health='HEALTHY'`;
  await send(0, 'REJECTED', 'PROVIDER_AUTH_FAILED', undefined, 'CONNECTION', 190); assert.equal((await f.health()).status, 'AUTH_EXPIRED');
});

test('a late answer completes its own message after another worker settled the expired lease', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const id = await f.write(0); let calls = 0;
  let release = () => {}; let started = () => {}; const entered = new Promise<void>((r) => { started = r; }); const held = new Promise<void>((r) => { release = r; });
  const slow = processOneMessagingJob(db, answer(async () => { calls++; started(); await held; return { providerMessageId: 'wamid.late' }; }));
  await entered; await db`UPDATE background_job SET locked_until=now()-interval '1 second' WHERE status='RUNNING'`;
  await db`UPDATE sender_outbound_lease SET locked_until=now()-interval '1 second'`;
  assert.equal(await processOneMessagingJob(db, accept()), true); assert.equal((await f.message(id)).delivery_state, 'UNKNOWN');
  assert.equal(await processOneMessagingJob(db, accept()), false); release(); await slow;
  assert.equal(calls, 1); const done = await f.message(id); assert.equal(done.delivery_state, 'SENT'); assert.equal(done.provider_message_id, 'wamid.late');
  assert.equal((await db`SELECT needs_attention_reason AS reason FROM conversation WHERE id=${f.lines[0]!.cv}`)[0]!.reason, null);
});

test('database outages and lost lock races are never counted against an incoming event', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; await f.hook([f.change({ messages: [f.text()] })]);
  const row = async () => (await db`SELECT id,state,processing_attempts AS attempts,processing_failures AS failures,processing_last_error AS error FROM integration_event`)[0]!;
  const broken = (code: string) => processOneIntegrationEvent(db, 'INBOUND_MESSAGE', async () => { throw Object.assign(new Error('synthetic'), { code }); });
  for (const code of ['ECONNREFUSED', '57P01', '53300', '08006']) await assert.rejects(broken(code));
  assert.deepEqual([(await row()).attempts, (await row()).failures], [0, 0]);
  for (const code of ['40P01', '40001', '55P03', '40P01', '40P01', '40P01']) { assert.equal(await broken(code), true);
    await db`UPDATE integration_event SET processing_available_at=now()`; }
  assert.equal((await row()).failures, 0); assert.equal((await row()).state, 'NEEDS_ATTENTION');
  assert.equal(await processOneIntegrationEvent(db, 'INBOUND_MESSAGE', (tx, id) => processInboundEvent(tx, id)), true); assert.equal((await row()).state, 'PROCESSED');
  // A status for a message that is not saved yet waits without failing.
  await f.hook([f.change({ statuses: [{ id: 'wamid.unknown', status: 'sent', timestamp: f.now(), recipient_id: '15550002221' }] })]);
  assert.equal(await processOneIntegrationEvent(db, 'DELIVERY_STATUS', (tx, id) => applyDeliveryEvent(tx, id)), true);
  assert.equal((await db`SELECT failure_code FROM integration_event WHERE event_kind='DELIVERY_STATUS'`)[0]!.failure_code, 'MESSAGE_NOT_FOUND');
});
