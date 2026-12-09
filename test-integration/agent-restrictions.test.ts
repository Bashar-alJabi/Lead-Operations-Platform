import { randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { processOneExport } from '../src/exports/service.js';
import { sha256 } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated test database required');

test('Agent cannot use directory, bulk or export APIs and retains only assigned related Lead context', async t => {
  const origin = 'http://127.0.0.1:5173';
  process.env.APP_ORIGIN = origin;
  process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  const db = createDatabase(url);
  const app = await buildApp(db, { logger: false, globalRateLimitMax: 10000 });
  app.addHook('onError', async (_request, _reply, error) => {
    if (!error.statusCode || error.statusCode >= 500) t.diagnostic(error.message);
  });
  t.after(async () => { await app.close(); await db.end(); });
  await db.begin(async tx => {
    await tx`SET LOCAL client_min_messages TO warning`;
    await tx`TRUNCATE background_job, organization CASCADE`;
  });
  const org = (await db`INSERT INTO organization(name) VALUES ('Synthetic restrictions') RETURNING id`)[0]!.id as string;
  const branch = (await db`INSERT INTO branch(organization_id,name) VALUES (${org},'One') RETURNING id`)[0]!.id as string;
  const otherBranch = (await db`INSERT INTO branch(organization_id,name) VALUES (${org},'Two') RETURNING id`)[0]!.id as string;
  const user = async (label: string, role: string, scope: string | null) => {
    const id = (await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash)
      VALUES (${org},${scope},${role},${label},${label + '@restrictions.test'},'synthetic') RETURNING id`)[0]!.id as string;
    const token = randomBytes(32).toString('hex');
    const session = (await db`INSERT INTO user_session(user_id,token_hash,expires_at)
      VALUES (${id},${sha256(token)},clock_timestamp()+interval '1 hour') RETURNING id`)[0]!.id as string;
    return { id, session, cookie: 'lop_session=' + token };
  };
  const agent = await user('agent', 'AGENT', branch);
  const second = await user('second', 'AGENT', branch);
  const manager = await user('manager', 'MANAGER', branch);
  const otherManager = await user('other', 'MANAGER', otherBranch);
  const admin = await user('admin', 'SUPER_ADMIN', null);
  const api = (actor: { cookie: string }, method: 'GET' | 'POST' | 'PATCH', path: string, payload?: object) =>
    app.inject({ method, url: path, payload, headers: { cookie: actor.cookie, origin } });
  const campaign = (await db`INSERT INTO campaign(organization_id,branch_id,name,status)
    VALUES (${org},${branch},'A','ACTIVE') RETURNING id`)[0]!.id as string;
  const otherCampaign = (await db`INSERT INTO campaign(organization_id,branch_id,name,status)
    VALUES (${org},${otherBranch},'B','ACTIVE') RETURNING id`)[0]!.id as string;
  const contact = (await db`INSERT INTO contact(organization_id,name,email,email_normalized)
    VALUES (${org},'Synthetic contact','contact@restrictions.test','contact@restrictions.test') RETURNING id`)[0]!.id as string;
  const leadFor = async (owner: string | null, bid = branch, cid = campaign) =>
    (await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,assigned_agent_id,source_kind)
      VALUES (${org},${bid},${cid},${contact},${owner},'MANUAL') RETURNING id`)[0]!.id as string;
  const lead = await leadFor(agent.id), sibling = await leadFor(agent.id);
  const otherAgentLead = await leadFor(second.id), otherBranchLead = await leadFor(null, otherBranch, otherCampaign);
  const field = randomUUID();
  const input = { filters: { campaignId: campaign }, columns: ['contact'], fieldIds: [], selectedIds: [lead] };
  const createInput = { ...input, requestId: randomUUID(), confirmed: true };
  const job = await api(manager, 'POST', '/api/lead-exports', createInput);
  assert.equal(job.statusCode, 202, job.body);
  const exportId = job.json().id;
  await processOneExport(db);
  const exportPath = '/api/lead-exports/' + exportId;
  assert.equal((await api(manager, 'GET', exportPath + '/download')).statusCode, 200);
  assert.equal((await api(otherManager, 'GET', exportPath + '/download')).statusCode, 404);
  assert.equal((await api(admin, 'GET', '/api/contacts/' + contact)).statusCode, 200);
  assert.deepEqual((await api(otherManager, 'GET', '/api/contacts/' + contact)).json().leads.map((item: { id: string }) => item.id), [otherBranchLead]);

  const endpoints: ['GET' | 'POST' | 'PATCH', string, object?][] = [
    ['GET', '/api/contacts'], ['GET', '/api/contacts/' + contact],
    ['PATCH', '/api/contacts/' + contact, { name: 'Forbidden', version: 1 }],
    ['GET', '/api/contact-reviews'],
    ['POST', '/api/contact-reviews/' + randomUUID() + '/resolve', { contactId: contact }],
    ['POST', '/api/leads/bulk/fields/preview', { ids: [lead], fieldId: field, definitionVersion: 1 }],
    ['POST', '/api/leads/bulk/fields', { requestId: randomUUID(), confirmed: true, fieldId: field, operation: 'SET',
      value: 'sample', items: [{ id: lead, leadVersion: 1, definitionVersion: 1, bindingVersion: 1 }] }],
    ['POST', '/api/leads/bulk/followups/preview', { ids: [lead] }],
    ['POST', '/api/leads/bulk/followups', { requestId: randomUUID(), confirmed: true, dueAt: new Date().toISOString(),
      items: [{ id: lead, leadVersion: 1, ownerUserId: agent.id }] }],
    ['POST', '/api/lead-exports/preview', input], ['POST', '/api/lead-exports', createInput],
    ['GET', '/api/lead-exports'], ['GET', '/api/lead-exports/fields?campaignId=' + campaign],
    ['GET', exportPath], ['GET', exportPath + '/history?before=2'], ['GET', exportPath + '/download'],
    ['POST', exportPath + '/cancel', { version: 1 }], ['POST', exportPath + '/retry', { version: 1 }],
    ['GET', exportPath + '/google-targets'], ['POST', exportPath + '/google-preparations', { resourceId: randomUUID(),
      resourceVersion: 1, connectionVersion: 1, requestId: randomUUID(), reason: 'Synthetic attempt', confirmed: true }],
    ['GET', '/api/google/exports'], ['GET', '/api/google/exports/' + exportId],
    ...['/rows','/history?before=2','/delivery'].map((suffix): ['GET',string] => ['GET','/api/google/exports/' + exportId + suffix]),
    ...['/cancel','/recover','/delivery/cancel','/delivery/reconcile'].map((suffix): ['POST',string,object] =>
      ['POST','/api/google/exports/' + exportId + suffix,{ version: 1, reason: 'Synthetic attempt' }]),
    ['POST', '/api/google/exports/' + exportId + '/delivery', { version: 1, requestId: randomUUID(), reason: 'Synthetic attempt', confirmed: true }],
  ];
  for (const [method, path, body] of endpoints) {
    const response = await api(agent, method, path, body);
    assert.equal(response.statusCode, 403, method + ' ' + path + ' ' + response.body);
  }
  const detail = await api(agent, 'GET', '/api/leads/' + lead);
  assert.equal(detail.statusCode, 200, detail.body);
  assert.equal(detail.json().lead.email, 'contact@restrictions.test');
  assert.deepEqual(detail.json().relatedLeads.map((item: { id: string }) => item.id), [sibling]);
  assert.equal((await api(agent, 'GET', '/api/leads/' + otherAgentLead)).statusCode, 404);
  assert.equal((await api(agent, 'GET', '/api/leads/' + otherBranchLead)).statusCode, 404);
  assert.equal((await api(second, 'GET', '/api/leads/' + lead)).statusCode, 404);

  const history = (await db`SELECT count(*)::int AS count FROM lead_export_history WHERE job_id=${exportId}`)[0]!.count;
  await db`UPDATE user_account SET role='AGENT' WHERE id=${manager.id}`;
  for (const path of ['/api/lead-exports', exportPath, exportPath + '/history?before=2', exportPath + '/download']) {
    assert.equal((await api(manager, 'GET', path)).statusCode, 403);
  }
  await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE id=${manager.session}`;
  assert.equal((await api(manager, 'GET', exportPath + '/download')).statusCode, 401);
  assert.equal((await db`SELECT state FROM lead_export_job WHERE id=${exportId}`)[0]!.state, 'DONE');
  assert.equal((await db`SELECT count(*)::int AS count FROM lead_export_history WHERE job_id=${exportId}`)[0]!.count, history);
  assert.equal((await db`SELECT count(*)::int AS count FROM bulk_field_batch`)[0]!.count, 0);
  assert.equal((await db`SELECT count(*)::int AS count FROM bulk_follow_up_batch`)[0]!.count, 0);
});
