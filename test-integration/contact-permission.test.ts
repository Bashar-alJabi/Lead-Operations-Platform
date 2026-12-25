import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOneContactPreference } from '../src/messaging/marketing-stop.js';
import { checkCurrentOutbound, lockOutboundScope } from '../src/messaging/outbound-policy.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import type { Principal } from '../src/security.js';
import { processOneSourceEvaluation } from '../src/sources/evaluation.js';
import { processOneSourceIntake } from '../src/sources/intake.js';
import { accept, fail, messagingFixture } from './messaging-fixture.js';

// CR-DEC-02, 03 and 07: a refusal takes effect at once and for everyone, a permission needs evidence of its own.
async function fixture(t: Parameters<typeof messagingFixture>[0]) {
  const f = await messagingFixture(t); const { db, app } = f; let ip = 0;
  const call = (method: 'GET'|'POST'|'PUT', url: string, payload?: object, name = 'manager') => app.inject({ method, url, payload,
    remoteAddress: `127.8.0.${++ip}`, headers: { cookie: f.users[name]!.cookie, origin: process.env.APP_ORIGIN! } });
  const ok = async (...args: Parameters<typeof call>) => { const response = await call(...args); assert.ok(response.statusCode < 300, args[1] + response.body); return response.json(); };
  const say = async (line: number, body: string) => {
    const phone = f.lines[line]!.phone.slice(1);
    assert.equal((await f.hook([f.change({ messages: [f.text({ from: phone, text: { body } })] }, 'messages', f.lines[line]!.external)])).statusCode, 200);
    while (await processOneInboundEvent(db)) { /* drain */ }
  };
  const agent: Principal = { id: f.users.agent!.id, organizationId: f.org, branchId: f.branch, role: 'AGENT', name: 'agent', email: 'agent@faults.test' };
  const allowed = (line: number, author: 'HUMAN'|'AI'|'AUTOMATION'|'FOLLOW_UP'|'HANDOFF_NOTICE', template?: string) => db.begin(async (tx) => {
    const result = await checkCurrentOutbound(tx, await lockOutboundScope(tx, agent, f.lines[line]!.cv), author === 'HUMAN' ? agent : null, author, undefined, template);
    return result.allowed ? true : result.reason; });
  const consent = async (line: number) => (await db`SELECT * FROM messaging_consent WHERE contact_id=${f.lines[line]!.contact}`)[0]!;
  const cv = async (line: number) => (await db`SELECT controller_type,state,needs_attention_reason FROM conversation WHERE id=${f.lines[line]!.cv}`)[0]!;
  return { ...f, call, ok, say, allowed, consent, cv, path: (line: number) => `/api/leads/${f.lines[line]!.lead}/messaging-consent` };
}
const automatic = ['AI', 'AUTOMATION', 'FOLLOW_UP', 'HANDOFF_NOTICE'] as const;

test('a clear request to stop is the customer’s documented refusal and stops what was already queued', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const sent: string[] = [];
  const queued = await f.write(0, 'Written before the request'); const other = await f.write(1, 'Another customer');
  await f.say(0, 'STOP please');
  const stored = await f.consent(0);
  assert.deepEqual([stored.status, stored.marketing_status, stored.evidence, stored.source, stored.updated_by, stored.do_not_contact], ['REVOKED', 'REVOKED', 'STOP please', 'CUSTOMER_MESSAGE', null, false]);
  const [history] = await db`SELECT h.origin,h.changed_by,r.certainty,r.decision,r.decided_by,m.body FROM messaging_consent_history h
    JOIN messaging_stop_request r ON r.id=h.stop_request_id JOIN conversation_message m ON m.id=r.message_id WHERE h.contact_id=${f.lines[0]!.contact}`;
  assert.deepEqual({ ...history }, { origin: 'CUSTOMER_MESSAGE', changed_by: null, certainty: 'CLEAR', decision: 'STOP_ALL', decided_by: null, body: 'STOP please' });
  while (await processOneMessagingJob(db, accept(sent))) { /* drain */ }
  assert.deepEqual(sent, ['Another customer'], 'the queued message never reaches the provider');
  assert.equal((await f.message(queued)).delivery_state, 'FAILED'); assert.equal((await f.message(other)).delivery_state, 'SENT');
  assert.equal((await f.message(queued)).last_error_code, 'DO_NOT_CONTACT');
  for (const author of [...automatic, 'HUMAN'] as const) assert.notEqual(await f.allowed(0, author), true, author);
  // Later ordinary messages, and the same request again, change nothing.
  await f.say(0, 'When does the course start?'); await f.say(0, 'stop');
  assert.equal((await f.consent(0)).version, stored.version);
  assert.equal((await db`SELECT count(*)::integer AS n FROM conversation_message WHERE conversation_id=${f.lines[0]!.cv} AND direction='INBOUND'`)[0]!.n, 4, 'every message is still stored');
  assert.equal(await f.allowed(1, 'HUMAN'), true); assert.equal((await f.consent(1)).status, 'GRANTED');
  // Only new evidence lifts it.
  const lift = { version: stored.version, status: 'GRANTED', doNotContact: false, source: 'Call' };
  assert.equal((await f.call('PUT', f.path(0), { ...lift, evidence: 'STOP please' })).json().error, 'CONSENT_NEW_EVIDENCE_REQUIRED');
  assert.equal((await f.call('PUT', f.path(0), { ...lift, evidence: 'Called back and asked to continue' })).statusCode, 200);
  assert.equal(await f.allowed(0, 'HUMAN'), true); assert.equal((await f.consent(0)).marketing_status, 'REVOKED', 'marketing stays refused');
});

test('an unclear request pauses the assistant everywhere until a manager of the branch decides', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const decide = (line: number, body: object, name = 'manager') => f.call('POST', `/api/conversations/${f.lines[line]!.cv}/stop-request`, body, name);
  await db`UPDATE conversation SET controller_type='AI',controller_user_id=NULL,state='AI_ACTIVE' WHERE id=${f.lines[0]!.cv}`;
  // The assistant also serves the same customer in a second campaign.
  const campaign = (await db`INSERT INTO campaign(organization_id,branch_id,name,status,messaging_config) VALUES(${f.org},${f.branch},'Second','ACTIVE','{"enabled":true}') RETURNING id`)[0]!.id as string;
  const lead = (await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id) VALUES(${f.org},${f.branch},${campaign},${f.lines[0]!.contact},'MANUAL',${f.users.agent!.id}) RETURNING id`)[0]!.id as string;
  await f.say(0, 'I am at work, stop messaging me until tomorrow');
  const second = (await db`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state)
    SELECT ${lead},connection_id,sender_id,channel,participant_ref,'AI',NULL,'AI_ACTIVE' FROM conversation WHERE id=${f.lines[0]!.cv} RETURNING id`)[0]!.id as string;
  f.lines.push({ ...f.lines[0]!, lead, cv: second });
  assert.deepEqual({ ...await f.cv(0) }, { controller_type: 'NONE', state: 'WAITING_FOR_HUMAN', needs_attention_reason: 'CUSTOMER_STOP_REQUEST' });
  assert.equal((await f.consent(0)).status, 'GRANTED', 'nothing is decided for the customer');
  for (const author of ['AI', 'AUTOMATION', 'FOLLOW_UP'] as const) assert.deepEqual([await f.allowed(0, author), await f.allowed(3, author)], ['CUSTOMER_STOP_REQUEST', 'STOP_REQUEST_PENDING'], author);
  const elsewhere = await f.ok('GET', f.path(3)); assert.deepEqual([elsewhere.stop_request, elsewhere.stop_request_pending], [null, true]);
  // The agent may take over and ask. The open question stays visible until it is answered.
  const seen = await f.ok('GET', f.path(0), undefined, 'agent');
  assert.equal(seen.stop_request.message, 'I am at work, stop messaging me until tomorrow'); assert.equal(seen.editable, false);
  const version = (await db`SELECT version FROM conversation WHERE id=${f.lines[0]!.cv}`)[0]!.version;
  await f.ok('POST', `/api/conversations/${f.lines[0]!.cv}/takeover`, { version, reason: 'Ask what they meant' }, 'agent');
  assert.deepEqual({ ...await f.cv(0) }, { controller_type: 'HUMAN', state: 'HUMAN_ACTIVE', needs_attention_reason: 'CUSTOMER_STOP_REQUEST' });
  assert.equal(await f.allowed(0, 'HUMAN'), true);
  await f.write(0, 'Would you like us to stop completely?');
  assert.equal((await decide(0, { decision: 'STOP_ALL' }, 'agent')).statusCode, 403); assert.equal((await decide(0, { decision: 'STOP_ALL' }, 'other')).statusCode, 404);
  assert.equal((await decide(0, { decision: 'NOT_A_REQUEST' })).json().error, 'REVIEW_NOTE_REQUIRED');
  assert.equal((await decide(0, { decision: 'NOT_A_REQUEST', note: 'Asked to be contacted tomorrow' })).statusCode, 200);
  assert.equal((await f.cv(0)).needs_attention_reason, null); assert.notEqual(await f.allowed(3, 'AUTOMATION'), 'STOP_REQUEST_PENDING');
  assert.equal((await decide(0, { decision: 'STOP_ALL' })).json().error, 'STOP_REQUEST_ALREADY_DECIDED');
  // Marketing only: the conversation goes on.
  await f.say(1, 'The course is good but no more offers please'); assert.equal((await decide(1, { decision: 'STOP_MARKETING' })).statusCode, 200);
  assert.deepEqual([(await f.consent(1)).status, (await f.consent(1)).marketing_status, await f.allowed(1, 'HUMAN')], ['GRANTED', 'REVOKED', true]);
  // Two managers decide at the same moment: one decision, one refusal.
  await f.say(2, 'stop?');
  const race = await Promise.all([decide(2, { decision: 'STOP_ALL' }), decide(2, { decision: 'STOP_ALL' }, 'admin'), decide(2, { decision: 'NOT_A_REQUEST', note: 'Just asking' })]);
  assert.deepEqual(race.map((response) => response.statusCode).sort(), [200, 409, 409]);
  assert.equal((await db`SELECT count(*)::integer AS n FROM audit_log WHERE action='STOP_REQUEST_DECIDED' AND target_id=${f.lines[2]!.cv}`)[0]!.n, 1);
  await assert.rejects(db`UPDATE messaging_stop_request SET decision='STOP_ALL' WHERE conversation_id=${f.lines[0]!.cv}`);
  await assert.rejects(db`DELETE FROM messaging_stop_request`);
});

test('a clear request counts even before anyone matched the message to a lead', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const phone = '+15550002229';
  const contact = (await db`INSERT INTO contact(organization_id,name,phone,phone_normalized) VALUES(${f.org},'Two leads',${phone},${phone}) RETURNING id`)[0]!.id;
  for (const name of ['First', 'Second']) { const campaign = (await db`INSERT INTO campaign(organization_id,branch_id,name,status,messaging_config) VALUES(${f.org},${f.branch},${name},'ACTIVE','{"enabled":true}') RETURNING id`)[0]!.id;
    await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind) VALUES(${f.org},${f.branch},${campaign},${contact},'MANUAL')`; }
  assert.equal((await f.hook([f.change({ messages: [f.text({ from: phone.slice(1), text: { body: 'لا تراسلوني' } })] })])).statusCode, 200);
  while (await processOneInboundEvent(db)) { /* drain */ }
  assert.equal((await db`SELECT state FROM integration_event WHERE participant_ref=${phone}`)[0]!.state, 'NEEDS_ATTENTION');
  const [stored] = await db`SELECT status,evidence FROM messaging_consent WHERE contact_id=${contact}`; assert.deepEqual({ ...stored }, { status: 'REVOKED', evidence: 'لا تراسلوني' });
});

test('the marketing switch inside WhatsApp stops marketing on that connection only and follows the newest signal', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const contact = f.lines[0]!.contact;
  const template = async (category: string) => (await db`INSERT INTO provider_message_template(connection_id,external_template_id,name,language,status,category,components)
    VALUES(${f.connection},${category},${category.toLowerCase()},'en','APPROVED',${category},${db.json([{ type: 'BODY', text: 'Approved text' }])}) RETURNING id`)[0]!.id as string;
  const [offer, notice] = [await template('MARKETING'), await template('UTILITY')];
  await db`UPDATE messaging_sender SET capabilities='{"text":true,"template":true}'`;
  const signal = async (value: 'stop'|'resume', at: number) => { await f.hook([f.change({ user_preferences: [{ wa_id: f.lines[0]!.phone.slice(1), category: 'marketing_messages', value, timestamp: String(at) }] }, 'user_preferences')]);
    while (await processOneContactPreference(db)) { /* drain */ } };
  assert.equal(await f.allowed(0, 'HUMAN', offer), 'MARKETING_CONSENT_REQUIRED', 'permission to answer is not permission to advertise');
  await db`UPDATE messaging_consent SET marketing_status='GRANTED',marketing_evidence='Form box',marketing_source='FORM' WHERE contact_id=${contact}`;
  assert.equal(await f.allowed(0, 'HUMAN', offer), true); const base = Math.floor(Date.now() / 1000) - 1000;
  await signal('stop', base + 10);
  assert.equal(await f.allowed(0, 'HUMAN', offer), 'MARKETING_STOPPED_BY_CUSTOMER');
  assert.equal(await f.allowed(0, 'HUMAN', notice), true); assert.equal(await f.allowed(0, 'HUMAN'), true);
  assert.equal((await f.ok('GET', f.path(0))).marketing_stopped_at_provider, true); assert.equal((await f.consent(0)).marketing_status, 'GRANTED', 'the recorded answer is untouched');
  await signal('resume', base + 5); assert.equal(await f.allowed(0, 'HUMAN', offer), 'MARKETING_STOPPED_BY_CUSTOMER', 'an older signal arriving late changes nothing');
  await signal('resume', base + 20); assert.equal(await f.allowed(0, 'HUMAN', offer), true);
  // The provider may only reveal the switch when it refuses a message.
  const refused = await f.write(0, 'Refused by the provider'); await processOneMessagingJob(db, fail('REJECTED', 'PROVIDER_MARKETING_OPT_OUT'));
  assert.equal((await f.message(refused)).delivery_state, 'FAILED'); assert.equal(await f.allowed(0, 'HUMAN', offer), 'MARKETING_STOPPED_BY_CUSTOMER');
});

test('any branch may record a refusal for a shared customer; only the Super Admin lifts it and the evidence stays private', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db } = f; const contact = f.lines[0]!.contact;
  const otherBranch = (await db`SELECT branch_id FROM user_account WHERE id=${f.users.other!.id}`)[0]!.branch_id;
  const campaign = (await db`INSERT INTO campaign(organization_id,branch_id,name,status) VALUES(${f.org},${otherBranch},'Other branch','ACTIVE') RETURNING id`)[0]!.id;
  const lead = (await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind) VALUES(${f.org},${otherBranch},${campaign},${contact},'MANUAL') RETURNING id`)[0]!.id;
  const there = `/api/leads/${lead}/messaging-consent`; const version = (await f.consent(0)).version;
  const body = { version, status: 'GRANTED', doNotContact: false, evidence: 'Refused on the phone', source: 'Call' };
  assert.equal((await f.ok('GET', f.path(0))).restrict_only, true);
  assert.equal((await f.call('PUT', f.path(0), { ...body, marketing: { status: 'GRANTED', evidence: 'Said yes', source: 'Call' } })).json().error, 'CONTACT_SHARED_ACROSS_BRANCHES');
  assert.equal((await f.call('PUT', f.path(0), { ...body, status: 'REVOKED', evidence: null })).json().error, 'CONSENT_EVIDENCE_REQUIRED');
  assert.equal((await f.call('PUT', f.path(0), { ...body, status: 'REVOKED' }, 'agent')).statusCode, 403);
  await f.ok('PUT', f.path(0), { ...body, status: 'REVOKED' });
  const own = await f.ok('GET', f.path(0)); assert.equal(own.evidence, 'Refused on the phone');
  const reply = await f.call('GET', there, undefined, 'other'); const shown = reply.json();
  assert.deepEqual([shown.status, shown.evidence, shown.source, shown.evidence_protected, shown.restrict_only], ['REVOKED', null, null, true, true]);
  assert.ok(!reply.body.includes('Refused on the phone'));
  const lift = { version: own.version, status: 'GRANTED', doNotContact: false, evidence: 'New written agreement', source: 'Letter' };
  for (const [path, name] of [[there, 'other'], [f.path(0), 'manager']] as const) assert.equal((await f.call('PUT', path, lift, name)).json().error, 'CONTACT_SHARED_ACROSS_BRANCHES', name);
  // The other branch may tighten further without seeing or replacing the first branch's evidence.
  await f.ok('PUT', there, { version: own.version, status: 'REVOKED', doNotContact: false, evidence: null, source: 'NOT_RECORDED', marketing: { status: 'REVOKED', evidence: 'No offers either', source: 'Visit' } }, 'other');
  assert.equal((await f.ok('GET', f.path(0))).evidence, 'Refused on the phone'); assert.equal((await f.ok('GET', f.path(0))).marketing_evidence, null);
  const latest = (await f.consent(0)).version;
  assert.equal((await f.call('PUT', f.path(0), { ...lift, version: latest, evidence: 'Refused on the phone' }, 'admin')).json().error, 'CONSENT_NEW_EVIDENCE_REQUIRED');
  await f.ok('PUT', f.path(0), { ...lift, version: latest }, 'admin'); assert.equal(await f.allowed(0, 'HUMAN'), true);
  assert.deepEqual((await db`SELECT status,changed_by FROM messaging_consent_history WHERE contact_id=${contact} ORDER BY version`).map((row) => [row.status, row.changed_by]),
    [['REVOKED', f.users.manager!.id], ['REVOKED', f.users.other!.id], ['GRANTED', f.users.admin!.id]]);
});

test('forms and manual entry record the permission the customer gave, and never undo a refusal', { timeout: 60000 }, async (t) => {
  const f = await fixture(t); const { db, app, ok } = f;
  const campaign = (await ok('POST', '/api/campaigns', { branchId: f.branch, name: 'Form campaign', sourceKind: 'GENERIC_SOURCE' })).id as string;
  const { id, signingSecret, callbackPath } = await ok('POST', '/api/sources/generic/connections', { branchId: f.branch, name: 'School website', reason: 'Synthetic form' });
  const signed = (url: string, purpose: string, payload: string) => { const at = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', Buffer.from(signingSecret, 'hex')).update(`lead-operations.generic-source:${purpose}:v1\n${id}\n${at}\n`).update(payload).digest('hex');
    return app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json', 'x-source-timestamp': String(at), 'x-source-signature': 'v1=' + signature } }); };
  assert.equal((await signed(callbackPath, 'test', JSON.stringify({ testId: randomUUID() }))).statusCode, 202);
  const schema = `/api/sources/generic/connections/${id}/schema`; await ok('PUT', schema, { version: 0, connectionVersion: 1, keys: ['name', 'phone', 'answer_me', 'offers'], reason: 'Fields' });
  const source = '/api/sources/campaigns/' + campaign; const binding = (await ok('POST', source + '/bindings', { connectionId: id, formId: (await ok('GET', schema)).schema.id, requestId: randomUUID(), connectionVersion: 1,
    active: true, externalCampaignId: null, externalAdSetId: null, externalAdId: null, reason: 'Bind' })).id as string;
  const mapping = (reply: { source: string; target: string }[]) => ({ bindingVersion: 1, connectionVersion: 1, resourceVersion: 1, version: 0, status: 'PUBLISHED', reason: 'Publish', entries: [
    { sourceKey: 'name', kind: 'CONTACT_NAME', transform: 'TEXT', optionMap: [] }, { sourceKey: 'phone', kind: 'CONTACT_PHONE', transform: 'TEXT', optionMap: [] },
    { sourceKey: 'answer_me', kind: 'REPLY_PERMISSION', transform: 'TEXT', optionMap: reply },
    { sourceKey: 'offers', kind: 'MARKETING_PERMISSION', transform: 'TEXT', optionMap: [{ source: 'Yes, send me offers', target: 'GRANTED' }, { source: 'No', target: 'REVOKED' }] }] });
  for (const bad of [[], [{ source: 'No', target: 'REVOKED' }], [{ source: 'Yes', target: 'MAYBE' }], [{ source: 'Yes', target: 'GRANTED' }, { source: ' yes ', target: 'REVOKED' }]])
    assert.equal((await f.call('PUT', `${source}/bindings/${binding}/mapping`, mapping(bad))).json().error, 'SOURCE_PERMISSION_ANSWERS_REQUIRED', JSON.stringify(bad));
  await ok('PUT', `${source}/bindings/${binding}/mapping`, mapping([{ source: 'Yes', target: 'GRANTED' }])); await ok('POST', `/api/campaigns/${campaign}/activate`);
  const submit = async (phone: string, answer: string | null, offers: string | null) => { const received = await signed(`/api/webhooks/sources/generic/${id}/leads`, 'intake', JSON.stringify({ eventId: randomUUID(),
    fields: { name: 'Applicant', phone, ...(answer ? { answer_me: answer } : {}), ...(offers ? { offers } : {}) } })); assert.equal(received.statusCode, 202, received.body);
    while (await processOneSourceEvaluation(db) || await processOneSourceIntake(db)) { /* drain */ }
    return (await db`SELECT mc.*,c.id AS contact FROM contact c LEFT JOIN messaging_consent mc ON mc.contact_id=c.id WHERE c.phone_normalized=${phone}`)[0]!; };
  const both = await submit('+15550003001', 'yes', 'Yes, send me offers');
  assert.deepEqual([both.status, both.marketing_status, both.evidence, both.source, both.updated_by, both.evidence_branch_id], ['GRANTED', 'GRANTED', 'answer_me: yes', 'School website', null, f.branch]);
  const [capture] = await db`SELECT p.origin,p.outcome,p.given_at IS NOT NULL AS dated,s.raw_payload IS NOT NULL AS original FROM messaging_permission_capture p JOIN source_submission s ON s.id=p.submission_id WHERE p.contact_id=${both.contact} AND p.scope='REPLY'`;
  assert.deepEqual({ ...capture }, { origin: 'FORM', outcome: 'APPLIED', dated: true, original: true });
  const only = await submit('+15550003002', 'Yes', 'No'); assert.deepEqual([only.status, only.marketing_status], ['GRANTED', 'REVOKED']);
  const silent = await submit('+15550003003', null, null); assert.equal(silent.status, null, 'an unanswered question records nothing');
  const unknown = await submit('+15550003004', 'Perhaps', null); assert.equal(unknown.status, null);
  assert.equal((await db`SELECT count(*)::integer AS n FROM source_processing WHERE codes ? 'SOURCE_PERMISSION_ANSWER_UNMAPPED'`)[0]!.n, 1, 'the unmapped answer is reported');
  // The customer who refused writes again through the form.
  await db`UPDATE messaging_consent SET status='REVOKED',evidence='Stop' WHERE contact_id=${f.lines[0]!.contact}`;
  const again = await submit(f.lines[0]!.phone, 'Yes', 'Yes, send me offers'); assert.deepEqual([again.status, again.marketing_status, again.evidence], ['REVOKED', 'UNKNOWN', 'Stop']);
  const held = (await ok('GET', f.path(0))).held as { scope: string; outcome: string; evidence: string }[];
  assert.deepEqual(held.map((item) => [item.scope, item.outcome]).sort(), [['MARKETING', 'HELD_BY_REFUSAL'], ['REPLY', 'HELD_BY_REFUSAL']]);

  // Typing a customer in by hand: one form, and the evidence is part of it.
  const manual = (phone: string, permission: object, name = 'manager') => f.call('POST', '/api/leads', { requestId: randomUUID(), branchId: f.branch, campaignId: f.campaign, contact: { name: 'Walk-in', phone }, permission }, name);
  assert.equal((await manual('+15550003005', { reply: true, marketing: false, evidence: '   ' })).json().error, 'CONSENT_EVIDENCE_REQUIRED');
  const created = await manual('+15550003005', { reply: true, marketing: false, evidence: 'Asked at the desk to be answered on WhatsApp' }); assert.equal(created.statusCode, 201, created.body);
  const seen = await ok('GET', `/api/leads/${created.json().id}/messaging-consent`);
  assert.deepEqual([seen.status, seen.marketing_status, seen.evidence, seen.source], ['GRANTED', 'UNKNOWN', 'Asked at the desk to be answered on WhatsApp', 'MANUAL_ENTRY']);
  const plain = await f.call('POST', '/api/leads', { requestId: randomUUID(), branchId: f.branch, campaignId: f.campaign, contact: { name: 'No answer', phone: '+15550003006' } });
  assert.equal((await ok('GET', `/api/leads/${plain.json().id}/messaging-consent`)).status, 'UNKNOWN');
  await assert.rejects(db`UPDATE messaging_permission_capture SET outcome='APPLIED'`); await assert.rejects(db`DELETE FROM messaging_permission_capture`);
});
