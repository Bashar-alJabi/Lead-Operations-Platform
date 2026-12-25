import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { sha256 } from '../src/security.js';
import { accept, messagingFixture } from './messaging-fixture.js';

// CR-DEC-01 and findings 006, 041, 042: who is told about a reply, who is waiting longest, and what stops an answer.
async function fixture(t: Parameters<typeof messagingFixture>[0]) {
  const f = await messagingFixture(t); const { db } = f;
  const ok = async (...args: Parameters<typeof f.api>) => { const r = await f.api(...args); assert.ok(r.statusCode < 300, `${args[1]} ${args[2]} ${r.body}`); return r.json(); };
  const drain = async () => { while (await processOneInboundEvent(db)) { /* drain */ } };
  const say = async (line: number, body = 'Hello') => {
    const from = f.lines[line]!.phone.slice(1);
    assert.equal((await f.hook([f.change({ messages: [f.text({ from, text: { body } })] }, 'messages', f.lines[line]!.external)])).statusCode, 200);
    await drain();
  };
  const user = async (name: string, role = 'AGENT') => {
    const [account] = await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash)
      VALUES(${f.org},${f.branch},${name},${role},${name + '@faults.test'},'fixture-not-a-login-hash') RETURNING id`;
    const token = randomBytes(32).toString('hex');
    await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${account!.id},${sha256(token)},now()+interval '1 hour')`;
    f.users[name] = { id: account!.id, cookie: `lop_session=${token}` };
  };
  const notices = async (who: string): Promise<{ id: string; isRead: boolean; conversationId: string }[]> =>
    (await ok('GET', '/api/notifications?language=en&limit=50&eventType=CUSTOMER_REPLIED', who)).items;
  const seen = async (line: number, who: string) => (await ok('POST', `/api/conversations/${f.lines[line]!.cv}/seen`, who, {})).marked as number;
  const waited = (line: number, hours: number) => db.begin(async (tx) => { await tx`SET LOCAL session_replication_role=replica`;
    await tx`UPDATE conversation_message SET received_at=now()-make_interval(hours=>${hours}) WHERE conversation_id=${f.lines[line]!.cv} AND direction='INBOUND'`; });
  const reply = async (line: number, who: string) => (await ok('GET', `/api/conversations/${f.lines[line]!.cv}`, who)).conversation.reply;
  return { ...f, ok, say, drain, user, notices, seen, waited, reply };
}

test('a customer reply tells the one person who answers, once, until it is read or answered', { timeout: 90000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const cv = f.lines[0]!.cv; const own = async (who: string) => (await f.notices(who)).filter((n) => n.conversationId === cv);
  await f.seen(0, 'agent'); assert.equal((await own('agent')).filter((n) => !n.isRead).length, 0);
  const before = (await own('agent')).length;
  // Eight messages at the same moment are still one piece of news.
  const phone = f.lines[0]!.phone.slice(1);
  for (let n = 0; n < 8; n++) assert.equal((await f.hook([f.change({ messages: [f.text({ from: phone, text: { body: 'Burst ' + n } })] })])).statusCode, 200);
  await Promise.all(Array.from({ length: 4 }, () => f.drain()));
  assert.equal((await db`SELECT count(*)::integer AS n FROM conversation_message WHERE conversation_id=${cv} AND direction='INBOUND'`)[0]!.n, 9, 'every message is stored');
  assert.equal((await own('agent')).length, before + 1);
  for (const who of ['manager', 'admin', 'other']) assert.equal((await f.notices(who)).length, 0, who + ' is not disturbed');
  // Another person reading the conversation does not clear the agent's notice, and an outsider cannot touch it.
  assert.equal(await f.seen(0, 'manager'), 0); assert.equal((await own('agent')).filter((n) => !n.isRead).length, 1);
  assert.equal((await f.api('POST', `/api/conversations/${cv}/seen`, 'other', {})).statusCode, 404);
  const marks = await Promise.all(Array.from({ length: 6 }, () => f.seen(0, 'agent')));
  assert.equal(marks.reduce((sum, value) => sum + value, 0), 1, 'reading twice at once is recorded once');
  const [notice] = await own('agent'); assert.equal(notice!.isRead, true);
  assert.equal((await f.ok('GET', `/api/notifications/${notice!.id}/history`, 'agent')).items.length, 1);
  // Read, then a new message: news again. Answered without reading, then a new message: news again.
  await f.say(0, 'After reading'); assert.equal((await own('agent')).length, before + 2);
  await f.say(0, 'Still unread'); assert.equal((await own('agent')).length, before + 2);
  await f.write(0, 'An answer'); await f.say(0, 'After the answer'); assert.equal((await own('agent')).length, before + 3);

  // The next agent is told from now on; the previous one no longer sees this customer's notices.
  await f.user('second'); await db`INSERT INTO campaign_agent(campaign_id,agent_id) VALUES(${f.campaign},${f.users.second!.id}) ON CONFLICT DO NOTHING`;
  const [lead] = await db`SELECT version FROM lead WHERE id=${f.lines[0]!.lead}`;
  await f.ok('POST', `/api/leads/${f.lines[0]!.lead}/assignment`, 'manager', { version: lead!.version, agentId: f.users.second!.id, reason: 'Shared workload' });
  await f.say(0, 'For the new agent');
  assert.equal((await own('second')).length, 1); assert.equal((await own('agent')).length, 0);
  assert.equal((await f.api('POST', `/api/conversations/${cv}/seen`, 'agent', {})).statusCode, 404);
});

test('the assistant’s own conversations, an unowned lead and a lead’s first message send no reply notice', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const count = async () => (await db`SELECT count(*)::integer AS n FROM notification_event WHERE event_type='CUSTOMER_REPLIED'`)[0]!.n;
  const start = await count(); assert.equal(start, 3);
  for (const line of [0, 1, 2]) await f.seen(line, 'agent');
  await db`UPDATE conversation SET controller_type='AI',controller_user_id=NULL,state='AI_ACTIVE' WHERE id=${f.lines[0]!.cv}`;
  await f.say(0); assert.equal(await count(), start, 'the assistant answers');
  await db`UPDATE conversation SET controller_type='NONE',controller_user_id=NULL,state='WAITING_FOR_HUMAN' WHERE id IN (${f.lines[1]!.cv},${f.lines[2]!.cv})`;
  await f.say(1); assert.equal((await f.notices('agent')).filter((n) => n.conversationId === f.lines[1]!.cv && !n.isRead).length, 1, 'nobody holds it, so its own agent is told');
  await db`UPDATE lead SET assigned_agent_id=NULL WHERE id=${f.lines[2]!.lead}`;
  await f.say(2); assert.equal(await count(), start + 1, 'an unowned lead is a manager’s queue, not a personal notice');
  await db.begin(async (tx) => {
    const [contact] = await tx`INSERT INTO contact(organization_id,name) VALUES(${f.org},'New customer') RETURNING id`;
    const [lead] = await tx`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id)
      VALUES(${f.org},${f.branch},${f.campaign},${contact!.id},'MANUAL',${f.users.agent!.id}) RETURNING id`;
    const [cv] = await tx`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state)
      VALUES(${lead!.id},${f.connection},${f.lines[0]!.sender},'WHATSAPP','+15550002299','HUMAN',${f.users.agent!.id},'HUMAN_ACTIVE') RETURNING id`;
    await tx`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at)
      VALUES(${cv!.id},${f.connection},${f.lines[0]!.sender},'INBOUND','CUSTOMER','First message',${'wamid.' + randomUUID()},'RECEIVED',now())`;
  });
  assert.equal(await count(), start + 1, 'the arrival notice already covers it');
  // Nothing but a real customer message can create the notice, and no other channel reaches a colleague with it.
  const [message] = await db`SELECT m.id FROM conversation_message m WHERE m.conversation_id=${f.lines[0]!.cv} LIMIT 1`;
  await assert.rejects(db`INSERT INTO notification_event(event_type,customer_message_id,recipient_user_id) VALUES('CUSTOMER_REPLIED',${message!.id},${f.users.agent!.id})`, /PROOF_REQUIRED|unique/);
  const [event] = await db`SELECT id,recipient_user_id FROM notification_event WHERE event_type='CUSTOMER_REPLIED' ORDER BY created_at DESC LIMIT 1`;
  const access = async (who: string) => (await db`SELECT notification_access(${event!.id},${f.users[who]!.id}) AS ok`)[0]!.ok;
  assert.deepEqual([await access('agent'), await access('manager'), await access('admin'), await access('other')], [true, false, false, false]);
});

test('the reply queue lists the longest wait first and the dashboard counts exactly that list', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const [one, two, three] = f.lines.map((line) => line.lead) as [string, string, string];
  const list = async (who: string, query = '') => (await f.ok('GET', `/api/leads?humanQueue=REPLY&sort=WAITING${query}`, who)) as { items: { id: string; waiting_since: string }[]; nextCursor: string | null; total?: number };
  const ids = async (who: string) => (await list(who)).items.map((row) => row.id);
  const same = async (who: string) => { const board = await f.ok('GET', '/api/dashboard', who); const page = await list(who, '&page=1');
    assert.equal(Number(board.counts.awaitingReply), page.total, who); assert.deepEqual(board.needsHuman.map((row: { id: string }) => row.id), page.items.map((row) => row.id));
    assert.deepEqual(board.needsHuman.map((row: { waitingSince: string }) => Date.parse(row.waitingSince)), page.items.map((row) => Date.parse(row.waiting_since))); };
  await f.waited(0, 3); await f.waited(1, 5); await f.waited(2, 9);
  // Nobody controls the second conversation; the assistant is still answering the third.
  await db`UPDATE conversation SET controller_type='NONE',controller_user_id=NULL,state='WAITING_FOR_HUMAN' WHERE id=${f.lines[1]!.cv}`;
  await db`UPDATE conversation SET controller_type='AI',controller_user_id=NULL,state='AI_ACTIVE' WHERE id=${f.lines[2]!.cv}`;
  for (const who of ['agent', 'manager', 'admin']) { assert.deepEqual(await ids(who), [two, one], who); await same(who); }
  assert.deepEqual(await ids('other'), []); await same('other');
  // Several unanswered messages count from the first one, page by page.
  await f.say(0, 'Any news?'); await f.waited(2, 1);
  const first = await list('manager', '&limit=1'); assert.deepEqual(first.items.map((row) => row.id), [two]);
  const next = await list('manager', '&limit=1&cursor=' + encodeURIComponent(first.nextCursor!)); assert.deepEqual(next.items.map((row) => row.id), [one]); assert.equal(next.nextCursor, null);
  assert.ok(Date.now() - Date.parse(next.items[0]!.waiting_since) > 2.9 * 3600_000, 'the later message does not restart the wait');
  // An unowned lead stays visible to its manager only; an answer takes a customer off the list.
  await db`UPDATE lead SET assigned_agent_id=NULL WHERE id=${two}`;
  assert.deepEqual(await ids('agent'), [one]); assert.deepEqual(await ids('manager'), [two, one]); await same('agent'); await same('manager');
  await f.write(0, 'Here is the answer'); while (await processOneMessagingJob(db, accept())) { /* drain */ }
  assert.deepEqual(await ids('agent'), []); assert.deepEqual(await ids('manager'), [two]); await same('manager');
  // The order needs a queue; without one the list keeps its usual order and says nothing about waiting.
  const plain = await f.ok('GET', '/api/leads?sort=WAITING', 'manager'); assert.equal(plain.items.length, 3); assert.ok(plain.items.every((row: { waiting_since: string | null }) => row.waiting_since === null));
  assert.equal(plain.items[0].id, three);
});

// Nobody may answer a customer who refused contact. Left in the list, the oldest wait would always be somebody nobody can help.
test('a customer who refused contact leaves the reply queue, and comes back when they write again', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const [one, two] = f.lines.map((line) => line.lead) as [string, string];
  const waiting = async (who = 'agent') => { const page = await f.ok('GET', '/api/leads?humanQueue=REPLY&sort=WAITING&page=1', who); const board = await f.ok('GET', '/api/dashboard', who);
    assert.equal(Number(board.counts.awaitingReply), page.total); return (page.items as { id: string }[]).map((row) => row.id).filter((id) => id === one || id === two); };
  await f.say(0, 'When does it start?'); await f.say(1, 'What does it cost?'); assert.deepEqual((await waiting()).sort(), [one, two].sort());
  await f.say(0, 'STOP'); assert.deepEqual(await waiting(), [two]); await f.say(0, 'stop'); assert.deepEqual(await waiting(), [two], 'repeating the request asks for nothing new');
  await f.say(0, 'I changed my mind, please call me'); assert.deepEqual((await waiting()).sort(), [one, two].sort());
  // Both messages wait to be processed: the change of mind counts although the refusal was recorded after it was written.
  const [line] = await f.db`SELECT participant_ref FROM conversation WHERE id=${f.lines[0]!.cv}`; const from = String(line!.participant_ref).slice(1); const at = Math.floor(Date.now() / 1000);
  await f.db`UPDATE messaging_consent SET status='GRANTED',do_not_contact=false WHERE contact_id=${f.lines[0]!.contact}`;
  await f.hook([f.change({ messages: [{ ...f.text({ from }), timestamp: String(at - 5), text: { body: 'STOP' } }, { ...f.text({ from }), timestamp: String(at - 3), text: { body: 'Sorry, please call me' } }] })]);
  await f.drain(); assert.deepEqual((await waiting()).sort(), [one, two].sort());
  // A refusal the manager records has the same effect. A later change to its wording does not hide a newer message.
  const path = `/api/leads/${two}/messaging-consent`; const refusal = { status: 'REVOKED', doNotContact: true, source: 'Phone call' };
  let version = (await f.ok('GET', path, 'manager')).version as number;
  version = (await f.ok('PUT', path, 'manager', { ...refusal, version, evidence: 'Asked on the phone not to be contacted' })).version; assert.deepEqual(await waiting('manager'), [one]);
  await f.say(1, 'One more question'); assert.deepEqual((await waiting('manager')).sort(), [one, two].sort());
  await f.ok('PUT', path, 'manager', { ...refusal, version, evidence: 'Asked on the phone at noon not to be contacted' }); assert.deepEqual((await waiting('manager')).sort(), [one, two].sort());
});

test('messages nobody could match are on the dashboard of the people who can match them', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const review = async (who: string) => (await f.ok('GET', '/api/dashboard', who)).inboundReview as { connectionId: string; waiting: string; waitingSince: string }[];
  assert.deepEqual(await review('manager'), []);
  for (const from of ['15550009991', '15550009992']) await f.hook([f.change({ messages: [f.text({ from })] })]);
  await f.drain();
  const queue = (await f.ok('GET', `/api/messaging/connections/${f.connection}/inbound-review`, 'manager')).items as { received_at: string }[];
  assert.equal(queue.length, 2);
  for (const who of ['manager', 'admin']) { const [row] = await review(who); assert.equal(row!.connectionId, f.connection); assert.equal(Number(row!.waiting), queue.length); assert.ok(row!.waitingSince); }
  assert.deepEqual(await review('agent'), []); assert.deepEqual(await review('other'), []);
});

test('before writing, the reply notice names the same obstacle the server would answer with and who can remove it', { timeout: 90000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const { cv, contact, lead, sender } = f.lines[0]!;
  const attempt = async (who = 'agent') => { const r = await f.api('POST', `/api/conversations/${cv}/messages`, who, { body: 'Reply', idempotencyKey: randomUUID() }); return r.statusCode === 202 ? null : r.json().error as string; };
  const clear = { takeover: false, reason: null, resolver: null, templateReason: null, templateResolver: null };
  assert.deepEqual(await f.reply(0, 'agent'), clear); assert.equal(await attempt(), null);
  // Someone who has not taken over is told to do that first; nothing else stands in the way.
  assert.deepEqual(await f.reply(0, 'manager'), { ...clear, takeover: true });

  const check = async (reason: string, resolvers: Record<string, string>, change: () => Promise<unknown>, undo: () => Promise<unknown>) => {
    await change();
    const stored = async () => JSON.stringify(await db`SELECT cv.*,(SELECT count(*) FROM audit_log) AS audits,(SELECT count(*) FROM conversation_message) AS messages FROM conversation cv WHERE cv.id=${cv}`);
    const before = await stored();
    for (const [who, resolver] of Object.entries(resolvers)) { const reply = await f.reply(0, who); assert.equal(reply.reason, reason, `${who} ${reason}`); assert.equal(reply.resolver, resolver, `${who} ${reason}`); assert.equal(reply.takeover, who !== 'agent'); }
    assert.equal(await stored(), before, 'asking changes nothing');
    assert.equal(await attempt(), reason, 'the server refuses for the same reason');
    await undo(); assert.equal((await f.reply(0, 'agent')).reason, null, reason + ' is gone');
  };
  const settle = () => db`UPDATE conversation SET needs_attention_reason=NULL WHERE id=${cv}`;
  const consent = (status: string) => async () => { await db`UPDATE messaging_consent SET status=${status} WHERE contact_id=${contact}`; await settle(); };
  await check('DO_NOT_CONTACT', { agent: 'MANAGER', manager: 'SELF', admin: 'SELF' }, consent('REVOKED'), consent('GRANTED'));
  await check('CONSENT_REQUIRED', { agent: 'MANAGER', manager: 'SELF', admin: 'SELF' }, consent('UNKNOWN'), consent('GRANTED'));
  await check('PINNED_SENDER_DISABLED', { agent: 'MANAGER', manager: 'SELF', admin: 'SELF' },
    () => db`UPDATE messaging_sender SET operator_enabled=false WHERE id=${sender}`, async () => { await db`UPDATE messaging_sender SET operator_enabled=true WHERE id=${sender}`; await settle(); });
  await check('SEND_OUTCOME_UNKNOWN', { agent: 'MANAGER', manager: 'SELF', admin: 'SELF' }, () => db`UPDATE conversation SET needs_attention_reason='SEND_OUTCOME_UNKNOWN' WHERE id=${cv}`, settle);
  const minute = (offset: number) => { const at = new Date(Date.now() + offset * 60_000); return at.toISOString().slice(11, 16); };
  await check('OUTSIDE_SENDING_WINDOW', { agent: 'TIME', manager: 'TIME', admin: 'TIME' },
    () => db`UPDATE branch SET timezone='UTC',messaging_window=${db.json({ start: minute(120), end: minute(180) })} WHERE id=${f.branch}`, async () => { await db`UPDATE branch SET messaging_window='{}'::jsonb WHERE id=${f.branch}`; await settle(); });
  // After 24 hours only an approved template may go out, and the notice says a template is enough.
  await f.waited(0, 30); let late = await f.reply(0, 'agent');
  assert.deepEqual([late.reason, late.resolver, late.templateReason, late.templateResolver], ['TEMPLATE_REQUIRED', 'SELF', 'TEMPLATE_NOT_SUPPORTED', 'MANAGER'], 'unless this number cannot send templates');
  await db`UPDATE messaging_sender SET capabilities='{"text":true,"template":true}'::jsonb WHERE id=${sender}`; late = await f.reply(0, 'agent');
  assert.deepEqual([late.reason, late.resolver, late.templateReason], ['TEMPLATE_REQUIRED', 'SELF', null]); assert.equal(await attempt(), 'TEMPLATE_REQUIRED');
  await settle(); await f.waited(0, 0);
  // A customer another branch also serves: the manager can record a refusal but not remove it.
  const [other] = await db`SELECT id FROM branch WHERE organization_id=${f.org} AND id<>${f.branch}`;
  const [campaign] = await db`INSERT INTO campaign(organization_id,branch_id,name,status) VALUES(${f.org},${other!.id},'Elsewhere','ACTIVE') RETURNING id`;
  await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind) VALUES(${f.org},${other!.id},${campaign!.id},${contact},'MANUAL')`;
  await check('DO_NOT_CONTACT', { agent: 'SUPER_ADMIN', manager: 'SUPER_ADMIN', admin: 'SELF' }, consent('REVOKED'), consent('GRANTED'));
  // The list says the same as the conversation, and an ended conversation has nothing to explain.
  const inList = async () => (await f.ok('GET', `/api/leads/${lead}/conversations`, 'agent')).items.find((row: { id: string }) => row.id === cv).reply;
  assert.deepEqual(await inList(), await f.reply(0, 'agent'));
  const [current] = await db`SELECT version FROM conversation WHERE id=${cv}`;
  await f.ok('POST', `/api/conversations/${cv}/close`, 'agent', { version: current!.version, reason: 'The customer has the answer' });
  assert.equal(await inList(), null);
});
