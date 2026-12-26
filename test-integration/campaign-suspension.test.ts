import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { checkCurrentOutbound, lockOutboundScope } from '../src/messaging/outbound-policy.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { processOneOperationalNotification } from '../src/operational-notifications.js';
import type { Principal } from '../src/security.js';
import { processOneSourceEvaluation } from '../src/sources/evaluation.js';
import { processOneSourceIntake } from '../src/sources/intake.js';
import { accept, messagingFixture } from './messaging-fixture.js';

const authors = ['HANDOFF_NOTICE', 'AI', 'AUTOMATION', 'FOLLOW_UP'] as const;
test('stopping a campaign ends automated contact while staff keep serving its customers', { timeout: 60000 }, async (t) => {
  const f = await messagingFixture(t); const { db } = f; const sent: string[] = [];
  const agent: Principal = { id: f.users.agent!.id, organizationId: f.org, branchId: f.branch, role: 'AGENT', name: 'agent', email: 'agent@faults.test' };
  const allowed = (author: 'HUMAN' | typeof authors[number]) => db.begin(async (tx) =>
    (await checkCurrentOutbound(tx, await lockOutboundScope(tx, agent, f.lines[0]!.cv), author === 'HUMAN' ? agent : null, author)));
  const queued = await f.write(0, 'Written before the stop');
  assert.equal((await allowed('HUMAN')).allowed, true);
  const stopped = await f.api('POST', `/api/campaigns/${f.campaign}/deactivate`, 'manager');
  assert.equal(stopped.json().status, 'INACTIVE', stopped.body);
  // A message already waiting in the queue and a new reply both reach the customer.
  assert.equal(await processOneMessagingJob(db, accept(sent)), true);
  assert.equal((await f.message(queued)).delivery_state, 'SENT');
  const reply = await f.write(1, 'Written after the stop');
  assert.equal(await processOneMessagingJob(db, accept(sent)), true);
  assert.equal((await f.message(reply)).delivery_state, 'SENT'); assert.deepEqual(sent, ['Written before the stop', 'Written after the stop']);
  // Everything the platform would send by itself stays blocked, whatever its purpose.
  for (const author of authors) assert.deepEqual(await allowed(author), { allowed: false, reason: 'MESSAGING_NOT_ACTIVE' }, author);
  // The stop opens no other door: consent, a disabled branch and switched-off messaging still refuse the same person.
  await db`UPDATE messaging_consent SET do_not_contact=true WHERE contact_id=${f.lines[0]!.contact}`;
  assert.deepEqual(await allowed('HUMAN'), { allowed: false, reason: 'DO_NOT_CONTACT' });
  await db`UPDATE messaging_consent SET do_not_contact=false WHERE contact_id=${f.lines[0]!.contact}`;
  for (const [status, enabled] of [['DRAFT', true], ['INACTIVE', false]] as const) {
    await db`UPDATE campaign SET status=${status},messaging_config=${db.json({ enabled })} WHERE id=${f.campaign}`;
    assert.deepEqual(await allowed('HUMAN'), { allowed: false, reason: 'MESSAGING_NOT_ACTIVE' }, status);
  }
  await db`UPDATE campaign SET status='INACTIVE',messaging_config='{"enabled":true}'::jsonb WHERE id=${f.campaign}`;
  await db`UPDATE branch SET active=false WHERE id=${f.branch}`;
  assert.deepEqual(await allowed('HUMAN'), { allowed: false, reason: 'MESSAGING_NOT_ACTIVE' });
});

test('requests received during a stop are kept, announced once and continued only after the campaign resumes', { timeout: 60000 }, async (t) => {
  const f = await messagingFixture(t); const { db, app } = f; let ip = 0;
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH', url: string, payload?: object, name = 'manager') => app.inject({ method, url, payload,
    remoteAddress: `127.9.0.${++ip}`, headers: { cookie: f.users[name]!.cookie, origin: process.env.APP_ORIGIN! } });
  const ok = async (...args: Parameters<typeof call>) => { const response = await call(...args); assert.ok(response.statusCode < 300, args[1] + response.body); return response.json(); };
  const campaign = (await ok('POST', '/api/campaigns', { branchId: f.branch, name: 'Form campaign', sourceKind: 'GENERIC_SOURCE' })).id as string;
  const { id, signingSecret, callbackPath } = await ok('POST', '/api/sources/generic/connections', { branchId: f.branch, name: 'Form', reason: 'Synthetic form' });
  const signed = (url: string, purpose: string, payload: string) => { const at = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', Buffer.from(signingSecret, 'hex')).update(`lead-operations.generic-source:${purpose}:v1\n${id}\n${at}\n`).update(payload).digest('hex');
    return app.inject({ method: 'POST', url, payload, headers: { 'content-type': 'application/json', 'x-source-timestamp': String(at), 'x-source-signature': 'v1=' + signature } }); };
  assert.equal((await signed(callbackPath, 'test', JSON.stringify({ testId: randomUUID() }))).statusCode, 202);
  const schema = `/api/sources/generic/connections/${id}/schema`; await ok('PUT', schema, { version: 0, connectionVersion: 1, keys: ['name', 'email'], reason: 'Fields' });
  const form = (await ok('GET', schema)).schema.id as string; const source = '/api/sources/campaigns/' + campaign;
  const binding = (await ok('POST', source + '/bindings', { connectionId: id, formId: form, requestId: randomUUID(), connectionVersion: 1, active: true,
    externalCampaignId: null, externalAdSetId: null, externalAdId: null, reason: 'Bind' })).id as string;
  await ok('PUT', `${source}/bindings/${binding}/mapping`, { bindingVersion: 1, connectionVersion: 1, resourceVersion: 1, version: 0, status: 'PUBLISHED', reason: 'Publish',
    entries: [['name', 'CONTACT_NAME'], ['email', 'CONTACT_EMAIL']].map(([sourceKey, kind]) => ({ sourceKey, kind, transform: 'TEXT', optionMap: [] })) });
  const event = (n: number) => JSON.stringify({ eventId: randomUUID(), fields: { name: 'Request ' + n, email: `request-${n}@waiting.test` } });
  const post = (payload: string) => signed(`/api/webhooks/sources/generic/${id}/leads`, 'intake', payload);
  const drain = async () => { while (await processOneSourceEvaluation(db) || await processOneSourceIntake(db)) { /* drain */ } };
  const leads = async () => (await db`SELECT count(*)::integer AS n FROM lead WHERE campaign_id=${campaign}`)[0]!.n as number;
  const waiting = async (name = 'manager') => (await call('GET', '/api/sources/submissions/waiting?campaignId=' + campaign, undefined, name));
  const resume = (reason = 'Checked the requests', name = 'manager') => call('POST', '/api/sources/submissions/continue-waiting', { campaignId: campaign, reason }, name);
  const notices = async () => { while (await processOneOperationalNotification(db)) { /* drain */ }
    return ((await ok('GET', '/api/notifications?eventType=INTEGRATION_ALERT')).items as { title: string; operational: { condition: string; current: boolean; campaignId: string; campaignName: string } }[])
      .filter((item) => item.operational.condition === 'CAMPAIGN_REQUESTS_WAITING'); };
  // What the dashboard shows as requests that need a decision before they become leads.
  const undecided = async (name = 'manager') => ((await ok('GET', '/api/dashboard', undefined, name)).requestReview as { campaignId: string | null; name: string | null; waiting: string }[])
    .map((queue) => [queue.campaignId === campaign ? 'form' : queue.campaignId, queue.waiting]);
  assert.equal((await post(event(0))).json().error, 'SOURCE_WEBHOOK_INTAKE_NOT_READY', 'a campaign that never started accepts nothing');
  await ok('POST', `/api/campaigns/${campaign}/activate`); await ok('POST', `/api/campaigns/${campaign}/deactivate`);

  const repeated = event(1); const first = await post(repeated); assert.equal(first.statusCode, 202, first.body);
  const again = await post(repeated); assert.deepEqual(again.json(), { id: first.json().id, duplicate: true });
  for (const n of [2, 3]) assert.equal((await post(event(n))).statusCode, 202);
  await drain();
  assert.equal(await leads(), 0); assert.equal((await waiting()).json().total, 3);
  const rows = await db`SELECT p.state,p.error_code,s.lead_id,s.raw_payload->>'eventId' AS event FROM source_processing p JOIN source_submission s ON s.id=p.submission_id WHERE p.campaign_id=${campaign}`;
  assert.ok(rows.every((row) => row.state === 'NEEDS_ATTENTION' && row.error_code === 'SOURCE_CAMPAIGN_INACTIVE' && row.lead_id === null && row.event));
  const announced = await notices(); assert.equal(announced.length, 1);
  assert.deepEqual(await undecided(), [], 'a stopped campaign holds its requests on purpose');
  assert.deepEqual([announced[0]!.operational.current, announced[0]!.operational.campaignId, announced[0]!.operational.campaignName], [true, campaign, 'Form campaign']);
  assert.match(announced[0]!.title, /waiting for a stopped campaign|تنتظر استئناف الحملة/);
  // Other people learn nothing and can do nothing. The owner of the scope still cannot continue before the campaign resumes.
  assert.equal((await waiting('agent')).statusCode, 403); assert.equal((await waiting('other')).json().total, 0);
  assert.equal((await resume('Reason', 'agent')).statusCode, 403); assert.equal((await resume('Reason', 'other')).statusCode, 404);
  assert.equal((await resume()).json().error, 'SOURCE_CAMPAIGN_INACTIVE'); assert.equal(await leads(), 0);

  await ok('POST', `/api/campaigns/${campaign}/activate`);
  await drain(); assert.equal(await leads(), 0, 'resuming a campaign never releases old requests by itself');
  assert.deepEqual(await undecided(), [['form', '3']]); assert.deepEqual(await undecided('admin'), [['form', '3']]);
  assert.deepEqual(await undecided('other'), []); assert.deepEqual(await undecided('agent'), []);
  const clicks = await Promise.all([resume(), resume(), resume()]);
  assert.deepEqual(clicks.map((response) => response.json().continued).sort(), [0, 0, 3]);
  await drain();
  assert.equal(await leads(), 3); assert.equal((await waiting()).json().total, 0); assert.equal((await notices())[0]!.operational.current, false);
  assert.equal((await post(repeated)).json().duplicate, true); await drain(); assert.equal(await leads(), 3);
  assert.equal((await db`SELECT count(*)::integer AS n FROM audit_log WHERE action='SOURCE_REPROCESS_REQUESTED' AND actor_user_id=${f.users.manager!.id}`)[0]!.n, 3);
  assert.equal((await db`SELECT count(*)::integer AS n FROM conversation_message m JOIN conversation cv ON cv.id=m.conversation_id JOIN lead l ON l.id=cv.lead_id WHERE l.campaign_id=${campaign}`)[0]!.n, 0);
  // A request whose customer cannot be told apart becomes no lead, so the branch must find it without opening the campaign settings.
  assert.deepEqual(await undecided(), []);
  const [twin, namesake] = await db`INSERT INTO contact(organization_id,name,email,email_normalized,phone,phone_normalized) VALUES
    (${f.org},'Twin one','twin@waiting.test','twin@waiting.test',NULL,NULL),(${f.org},'Twin two',NULL,NULL,'+15550001234','15550001234') RETURNING id`;
  const manual = await call('POST', '/api/leads', { requestId: randomUUID(), branchId: f.branch, campaignId: f.campaign, contact: { name: 'Twin', email: 'twin@waiting.test', phone: '+15550001234' } });
  assert.equal(manual.statusCode, 202, manual.body); assert.ok(twin && namesake);
  assert.deepEqual(await undecided(), [[null, '1']]); assert.deepEqual(await undecided('admin'), [[null, '1']]); assert.deepEqual(await undecided('other'), []);
  await ok('POST', `/api/contact-reviews/${manual.json().reviewId}/resolve`, { contactId: twin!.id }, 'admin'); assert.deepEqual(await undecided(), []);
  // A second stop is a new situation, so it is announced again.
  await ok('POST', `/api/campaigns/${campaign}/deactivate`); assert.equal((await post(event(4))).statusCode, 202); await drain();
  assert.deepEqual((await notices()).map((item) => item.operational.current), [true, true]);

  // The settings that do not affect contact can be corrected without a stop. The others still need one.
  await ok('POST', `/api/campaigns/${campaign}/activate`); const now = (await ok('GET', '/api/campaigns/' + campaign)).campaign;
  const edit = { version: now.version, name: 'Renamed while active', sourceKind: now.source_kind, routingMethod: now.routing_method, messagingEnabled: false, aiEnabled: false,
    paymentWorkflow: now.payment_workflow, followUpTimezone: 'Europe/Paris', conversion: { type: 'PAYMENT_CONFIRMED' } };
  for (const change of [{ sourceKind: 'MANUAL' }, { routingMethod: 'WEIGHTED' }, { messagingEnabled: true }, { aiEnabled: true }, { paymentWorkflow: 'TEST' }])
    assert.equal((await call('PATCH', '/api/campaigns/' + campaign, { ...edit, ...change })).json().error, 'DEACTIVATE_CAMPAIGN_BEFORE_EDIT', JSON.stringify(change));
  await ok('PATCH', '/api/campaigns/' + campaign, edit); const saved = (await ok('GET', '/api/campaigns/' + campaign)).campaign;
  assert.deepEqual([saved.name, saved.status, saved.follow_up_timezone, saved.conversion_config], ['Renamed while active', 'ACTIVE', 'Europe/Paris', { type: 'PAYMENT_CONFIRMED' }]);
});
