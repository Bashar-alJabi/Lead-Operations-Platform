import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { passwordHash } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated TEST_DATABASE_URL required');

test('Lead assignment, notes, and human follow-up preserve history and permissions', async (t) => {
  process.env.APP_ORIGIN = 'http://127.0.0.1:5173';
  process.env.BOOTSTRAP_TOKEN = randomBytes(32).toString('base64url');
  const db = createDatabase(url);
  const app = await buildApp(db, { logger: false, globalRateLimitMax: 240 });
  t.after(async () => { await app.close(); await db.end(); });
  await db.begin(async (tx) => { await tx`SET LOCAL client_min_messages TO warning`; await tx`TRUNCATE organization CASCADE`; });
  const send = async (method: 'GET'|'POST'|'PUT'|'PATCH'|'DELETE', path: string, body?: object, cookie?: string) => app.inject({
    method, url: path, payload: body, headers: { origin: process.env.APP_ORIGIN!, ...(cookie ? { cookie } : {}) },
  });
  const password = 'Test password 12345!';
  assert.equal((await send('POST', '/api/setup/bootstrap', { token: process.env.BOOTSTRAP_TOKEN,
    organizationName: 'Workflow Test', name: 'Owner', email: 'owner@example.test', password })).statusCode, 201);
  const login = async (email: string) => {
    const response = await send('POST', '/api/auth/login', { email, password });
    assert.equal(response.statusCode, 200, response.body);
    return (response.headers['set-cookie'] as string).split(';')[0]!;
  };
  const admin = await login('owner@example.test');
  const branchA = (await send('POST', '/api/branches', { name: 'Ｎorth Division', timezone: 'UTC' }, admin)).json().id as string;
  const branchB = (await send('POST', '/api/branches', { name: 'B', timezone: 'UTC' }, admin)).json().id as string;
  const organizationId = (await db`SELECT id FROM organization LIMIT 1`)[0]!.id as string;
  const hash = await passwordHash(password);
  const createUser = async (branchId: string, role: 'MANAGER'|'AGENT', email: string) => {
    const rows = await db`INSERT INTO user_account (organization_id, branch_id, role, name, email, password_hash)
      VALUES (${organizationId}, ${branchId}, ${role}, ${email}, ${email}, ${hash}) RETURNING id`;
    return rows[0]!.id as string;
  };
  const managerAId = await createUser(branchA, 'MANAGER', 'manager-a@example.test');
  await createUser(branchB, 'MANAGER', 'manager-b@example.test');
  const agent1Id = await createUser(branchA, 'AGENT', 'agent-1@example.test');
  const agent2Id = await createUser(branchA, 'AGENT', 'agent-2@example.test');
  const foreignAgentId = await createUser(branchB, 'AGENT', 'agent-b@example.test');
  const managerA = await login('manager-a@example.test');
  const managerB = await login('manager-b@example.test');
  const agent1 = await login('agent-1@example.test');
  const agent2 = await login('agent-2@example.test');
  const campaign = (await send('POST', '/api/campaigns', { branchId: branchA, name: 'Campaign', routingMethod: 'ROUND_ROBIN' }, managerA)).json().id as string;
  assert.equal((await send('PUT', `/api/campaigns/${campaign}/agents`, { agentId: agent1Id }, managerA)).statusCode, 200);
  assert.equal((await send('POST', `/api/campaigns/${campaign}/activate`, undefined, managerA)).statusCode, 200);
  const intake = await send('POST', '/api/leads', { branchId: branchA, campaignId: campaign,
    contact: { name: 'Customer', phone: '+15550001111' } }, managerA);
  assert.equal(intake.statusCode, 201, intake.body);
  const leadId = intake.json().id as string;
  assert.equal((await db`SELECT assigned_agent_id FROM lead WHERE id = ${leadId}`)[0]!.assigned_agent_id, agent1Id);

  assert.equal((await send('POST', `/api/leads/${leadId}/notes`, { text: ' <b>internal</b> ' }, agent1)).statusCode, 201);
  assert.equal((await send('POST', `/api/leads/${leadId}/notes`, { text: '   ' }, agent1)).statusCode, 400);
  assert.equal((await send('POST', `/api/leads/${leadId}/notes`, { text: 'Denied' }, agent2)).statusCode, 404);
  const activities = await send('GET', `/api/leads/${leadId}/activity?limit=1`, undefined, agent1);
  assert.equal(activities.json().items[0].detail.text, '<b>internal</b>');
  const [writer] = await db`SELECT name FROM user_account WHERE id=${agent1Id}`;
  assert.equal(activities.json().items[0].actor_name, writer!.name);
  assert.equal(activities.json().items[0].system_actor, false);
  assert.ok(activities.json().nextCursor);
  assert.equal((await send('GET', `/api/leads/${leadId}/activity`, undefined, agent2)).statusCode, 404);
  const dueAt = new Date(Date.now() + 3600_000).toISOString();
  assert.equal((await send('POST', `/api/leads/${leadId}/followups`, { dueAt, ownerUserId: agent2Id }, agent1)).statusCode, 403);
  assert.equal((await send('POST', `/api/leads/${leadId}/followups`, { dueAt }, managerB)).statusCode, 404);
  const taskResponse = await send('POST', `/api/leads/${leadId}/followups`, { dueAt, note: 'Call customer', priority: 'HIGH' }, agent1);
  assert.equal(taskResponse.statusCode, 201, taskResponse.body);
  const taskId = taskResponse.json().id as string;
  const queue = await send('GET', '/api/followups?priority=HIGH&q=Call%20customer&limit=1', undefined, agent1);
  assert.equal(queue.statusCode, 200, queue.body);
  assert.equal(queue.json().total, 1);
  assert.equal(queue.json().items[0].id, taskId);
  assert.equal(queue.json().counts.today + queue.json().counts.upcoming, 1);
  assert.equal((await send('GET', '/api/followups', undefined, agent1)).json().items[0].id, taskId);
  assert.deepEqual((await send('GET', '/api/followups', undefined, agent2)).json().items, []);
  assert.deepEqual((await send('GET', '/api/followups', undefined, managerB)).json().items, []);
  assert.equal((await send('GET', `/api/leads/${leadId}/followups`, undefined, agent1)).json().items[0].priority, 'HIGH');
  assert.equal((await send('GET', '/api/leads?q=customer', undefined, managerA)).json().items[0].id, leadId);
  const ownPage = await send('GET', '/api/leads?q=customer&page=1&limit=1', undefined, agent1);
  assert.equal(ownPage.statusCode, 200, ownPage.body);
  assert.deepEqual({ ids: ownPage.json().items.map((item:{id:string})=>item.id), total:ownPage.json().total }, { ids:[leadId],total:1 });
  const beyondPage = await send('GET', '/api/leads?q=customer&page=2&limit=1', undefined, managerA);
  assert.deepEqual({ ids:beyondPage.json().items, total:beyondPage.json().total }, { ids:[],total:1 });
  for (const blocked of [agent2,managerB]) {
    const response = await send('GET', '/api/leads?q=customer&page=1&limit=1', undefined, blocked);
    assert.deepEqual({ ids:response.json().items, total:response.json().total }, { ids:[],total:0 });
  }
  assert.equal((await send('GET', '/api/leads?page=1&cursor=ignored', undefined, agent1)).statusCode, 400);
  const exactSearch = (await send('GET', `/api/leads?q=${leadId}`, undefined, managerA)).json().items[0];
  assert.equal(exactSearch.id, leadId);
  assert.equal(exactSearch.campaign_name, 'Campaign');
  assert.equal((await send('GET', '/api/leads?q=%2B15550001111', undefined, managerA)).json().items[0].id, leadId);
  for(const term of ['cAMPAIG','north div','agent-1@']){
    const path='/api/leads?q='+encodeURIComponent(term);
    const result=await send('GET',path,undefined,managerA);
    assert.equal(result.statusCode,200,result.body);
    assert.deepEqual(result.json().items.map((item:{id:string})=>item.id),[leadId]);
    assert.deepEqual((await send('GET',path,undefined,managerB)).json().items,[]);
    assert.deepEqual((await send('GET',path,undefined,agent2)).json().items,[]);
  }
  assert.deepEqual((await send('GET','/api/leads?q=campaign&followup=NONE',undefined,managerA)).json().items,[]);
  assert.deepEqual((await send('GET', '/api/leads?q=customer', undefined, managerB)).json().items, []);
  assert.equal((await send('GET', '/api/leads?followup=UPCOMING', undefined, agent1)).json().items[0].id, leadId);
  assert.deepEqual((await send('GET', '/api/leads?followup=NONE', undefined, managerA)).json().items, []);
  assert.equal((await send('GET', '/api/leads?from=2027-01-01T00:00:00Z', undefined, managerA)).json().items.length, 0);
  assert.equal((await send('GET', '/api/leads?from=2027-01-01T00:00:00Z&to=2026-01-01T00:00:00Z', undefined, managerA)).statusCode, 400);
  const field = await db`INSERT INTO field_definition (organization_id, branch_id, campaign_id, key, label, field_type)
    VALUES (${organizationId}, ${branchA}, ${campaign}, 'segment', 'Segment', 'TEXT') RETURNING id`;
  const fieldId = field[0]!.id as string;
  await db`INSERT INTO campaign_field (campaign_id, field_id, filterable, visible_to_agent, editable_by_agent)
    VALUES (${campaign}, ${fieldId}, true, false, false)`;
  await db`INSERT INTO lead_field_value (lead_id, field_id, value, source)
    VALUES (${leadId}, ${fieldId}, ${db.json('VIP')}, 'MANUAL')`;
  const fieldSearch = `/api/leads?campaignId=${campaign}&fieldId=${fieldId}&fieldValue=${encodeURIComponent(JSON.stringify('VIP'))}`;
  const fieldResult = await send('GET', fieldSearch, undefined, managerA);
  assert.equal(fieldResult.statusCode, 200, fieldResult.body);
  assert.equal(fieldResult.json().items[0].id, leadId);
  assert.equal((await send('GET', fieldSearch, undefined, agent1)).statusCode, 404);
  const viewFilters = { campaignId: campaign, fieldId, fieldValue: JSON.stringify('VIP') };
  const personalView = { name: 'VIP', scope: 'PERSONAL', filters: viewFilters, columns: [] };
  assert.equal((await send('POST', '/api/lead-views', personalView, agent1)).statusCode, 404);
  assert.equal((await send('GET', `/api/leads?fieldId=${fieldId}&fieldValue=%22VIP%22`, undefined, managerA)).statusCode, 400);
  assert.deepEqual((await send('GET', `/api/campaigns/${campaign}/filter-fields`, undefined, agent1)).json().items, []);
  assert.equal((await send('GET', `/api/campaigns/${campaign}/filter-fields`, undefined, managerB)).statusCode, 404);
  await db`UPDATE campaign_field SET visible_to_agent = true WHERE campaign_id = ${campaign} AND field_id = ${fieldId}`;
  assert.equal((await send('GET', fieldSearch, undefined, agent1)).json().items[0].id, leadId);
  assert.equal((await send('POST', '/api/lead-views', { ...personalView,
    filters: { ...viewFilters, fieldValue: 'not json' } }, agent1)).statusCode, 400);
  assert.equal((await send('POST', '/api/lead-views', { ...personalView,
    filters: { ...viewFilters, fieldValue: JSON.stringify(45) } }, agent1)).statusCode, 400);
  const agentView = await send('POST', '/api/lead-views', personalView, agent1);
  assert.equal(agentView.statusCode, 201, agentView.body);
  const agentViewId = agentView.json().id as string;
  assert.equal((await send('POST', '/api/lead-views', personalView, agent1)).statusCode, 409);
  assert.equal((await send('POST', '/api/lead-views', { ...personalView, scope: 'BRANCH' }, agent1)).statusCode, 403);
  assert.equal((await send('POST', '/api/lead-views', { ...personalView, scope: 'ORGANIZATION' }, managerA)).statusCode, 403);
  const branchView = await send('POST', '/api/lead-views', { name: 'Branch VIP', scope: 'BRANCH',
    filters: viewFilters, columns: ['contact'] }, managerA);
  assert.equal(branchView.statusCode, 201, branchView.body);
  const branchViewId = branchView.json().id as string;
  assert.deepEqual((await send('GET', '/api/lead-views', undefined, managerB)).json().items, []);
  assert.equal((await send('GET', '/api/lead-views', undefined, managerA)).json().items.some((item: { id: string }) =>
    item.id === branchViewId), true);
  const orgView = await send('POST', '/api/lead-views', { name: 'All', scope: 'ORGANIZATION',
    filters: {}, columns: [] }, admin);
  assert.equal(orgView.statusCode, 201, orgView.body);
  assert.equal((await send('GET', '/api/lead-views', undefined, managerB)).json().items.some((item: { id: string }) =>
    item.id === orgView.json().id), true);
  assert.equal((await send('PATCH', `/api/lead-views/${branchViewId}`, { name: 'Changed', scope: 'BRANCH',
    filters: viewFilters, columns: [], version: 1 }, managerB)).statusCode, 404);
  assert.equal((await send('PATCH', `/api/lead-views/${agentViewId}`, { ...personalView, version: 2 }, agent1)).statusCode, 409);
  const changedView = await send('PATCH', `/api/lead-views/${agentViewId}`, { ...personalView,
    name: 'VIP leads', version: 1 }, agent1);
  assert.equal(changedView.statusCode, 200, changedView.body);
  assert.equal(changedView.json().version, 2);
  assert.equal((await send('DELETE', `/api/lead-views/${agentViewId}`, undefined, agent2)).statusCode, 404);
  assert.equal((await send('GET', fieldSearch, undefined, agent1)).json().items[0].id, leadId);
  assert.equal((await send('PATCH', `/api/followups/${taskId}`, { version: 1, status: 'CANCELLED' }, agent1)).statusCode, 400);
  assert.equal((await send('PATCH', `/api/followups/${taskId}`, { version: 1, note: 'Denied' }, agent2)).statusCode, 404);
  const patch = await send('PATCH', `/api/followups/${taskId}`, { version: 1, note: 'Updated' }, agent1);
  assert.equal(patch.statusCode, 200, patch.body);
  assert.equal((await send('PATCH', `/api/followups/${taskId}`, { version: 1, note: 'Stale' }, agent1)).statusCode, 409);
  const second = await send('POST', `/api/leads/${leadId}/followups`, { dueAt }, managerA);
  assert.equal(second.statusCode, 201, second.body);
  const secondId = second.json().id as string;
  const page = await send('GET', `/api/leads/${leadId}/followups?limit=1`, undefined, managerA);
  assert.ok(page.json().nextCursor);
  assert.equal((await send('GET', `/api/leads/${leadId}/followups?limit=1&cursor=${encodeURIComponent(page.json().nextCursor)}`,
    undefined, managerA)).json().items.length, 1);

  const connection = await db`INSERT INTO integration_connection (organization_id, branch_id, kind, provider, name)
    VALUES (${organizationId}, ${branchA}, 'MESSAGING', 'FAKE', 'test') RETURNING id`;
  const sender = await db`INSERT INTO messaging_sender (organization_id, connection_id, external_sender_id, display_name)
    VALUES (${organizationId}, ${connection[0]!.id}, 'fake-1', 'Fake') RETURNING id`;
  const conversation = await db`INSERT INTO conversation (lead_id, connection_id, sender_id, channel, participant_ref,
    controller_type, controller_user_id, state) VALUES (${leadId}, ${connection[0]!.id}, ${sender[0]!.id}, 'TEST',
      'customer-1', 'HUMAN', ${agent1Id}, 'HUMAN_ACTIVE') RETURNING id`;
  const [aiConversation] = await db`INSERT INTO conversation (lead_id, connection_id, sender_id, channel, participant_ref,
    controller_type, state) VALUES (${leadId}, ${connection[0]!.id}, ${sender[0]!.id}, 'WHATSAPP', 'customer-ai',
      'AI', 'AI_ACTIVE') RETURNING id`;
  const leadVersion = (await send('GET', `/api/leads/${leadId}`, undefined, managerA)).json().lead.version as number;
  assert.equal((await send('POST', `/api/leads/${leadId}/assignment`, { version: leadVersion, agentId: foreignAgentId }, managerA)).statusCode, 400);
  assert.equal((await send('POST', `/api/leads/${leadId}/assignment`, { version: leadVersion, agentId: agent2Id }, agent1)).statusCode, 403);
  assert.equal((await send('POST', `/api/leads/${leadId}/assignment`, { version: leadVersion, agentId: agent2Id }, managerB)).statusCode, 404);
  const [expired] = await db`INSERT INTO user_session (user_id, token_hash, created_at, expires_at)
    VALUES (${managerAId}, ${randomBytes(32)}, now()-interval '1 hour', now()-interval '1 second') RETURNING id`;
  const [agentSession] = await db`SELECT id FROM user_session WHERE user_id=${agent1Id}`;
  for (const sessionId of [expired!.id,agentSession!.id]) {
    await assert.rejects(db`SELECT apply_human_lead_assignment(${leadId},${leadVersion},${agent2Id},${managerAId},
      ${sessionId},'Invalid session')`, /LEAD_ASSIGNMENT_ACCESS_REVOKED/);
  }

  const assign = () => send('POST', `/api/leads/${leadId}/assignment`, { version: leadVersion, agentId: agent2Id, reason: 'Workload' }, managerA);
  await db`CREATE FUNCTION test_assignment_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='LEAD_REASSIGNED' THEN RAISE EXCEPTION 'Synthetic reassignment failure'; END IF; RETURN NEW; END $$`;
  await db`CREATE TRIGGER test_assignment_audit_failure BEFORE INSERT ON audit_log
    FOR EACH ROW EXECUTE FUNCTION test_assignment_audit_failure()`;
  try {
    const failed = await assign();
    assert.equal(failed.statusCode,500,failed.body);
    assert.doesNotMatch(failed.body,/Synthetic reassignment failure/);
    assert.equal((await db`SELECT assigned_agent_id FROM lead WHERE id=${leadId}`)[0]!.assigned_agent_id,agent1Id);
    assert.equal((await db`SELECT controller_user_id FROM conversation WHERE id=${conversation[0]!.id}`)[0]!.controller_user_id,agent1Id);
    assert.equal((await db`SELECT owner_user_id FROM follow_up WHERE id=${taskId}`)[0]!.owner_user_id,agent1Id);
    assert.equal((await db`SELECT 1 FROM assignment_history WHERE lead_id=${leadId} AND method='MANUAL'`).length,0);
    assert.equal((await db`SELECT 1 FROM automation_source WHERE lead_id=${leadId} AND trigger_type='LEAD_REASSIGNED'`).length,0);
  } finally {
    await db`DROP TRIGGER test_assignment_audit_failure ON audit_log`;
    await db`DROP FUNCTION test_assignment_audit_failure()`;
  }
  const competing = await Promise.all([assign(),assign()]);
  assert.deepEqual(competing.map(result=>result.statusCode).sort(),[200,409]);
  assert.equal((await db`SELECT 1 FROM automation_source WHERE lead_id=${leadId} AND trigger_type='LEAD_REASSIGNED'`).length,1);
  assert.deepEqual((await db`SELECT controller_type,controller_user_id,state FROM conversation WHERE id=${aiConversation!.id}`)[0],
    {controller_type:'AI',controller_user_id:null,state:'AI_ACTIVE'});
  assert.equal((await send('POST', `/api/leads/${leadId}/assignment`, { version: leadVersion, agentId: agent1Id }, managerA)).statusCode, 409);
  assert.equal((await send('GET', `/api/leads/${leadId}`, undefined, agent1)).statusCode, 404);
  assert.deepEqual((await send('GET', fieldSearch, undefined, agent1)).json().items, []);
  assert.equal((await send('GET', '/api/lead-views', undefined, agent1)).json().items.some((item: { id: string }) =>
    item.id === agentViewId), true);
  assert.equal((await send('DELETE', `/api/lead-views/${agentViewId}`, undefined, agent1)).statusCode, 200);
  assert.equal((await send('GET', '/api/lead-views', undefined, agent1)).json().items.some((item: { id: string }) =>
    item.id === agentViewId), false);
  assert.equal((await send('GET', `/api/leads/${leadId}`, undefined, agent2)).statusCode, 200);
  assert.equal((await send('PATCH', `/api/followups/${taskId}`, { version: patch.json().version, status: 'COMPLETED' }, agent1)).statusCode, 404);
  const movedTasks = await db`SELECT id, owner_user_id FROM follow_up WHERE lead_id = ${leadId} ORDER BY id`;
  assert.deepEqual(movedTasks.map((row) => row.owner_user_id), [agent2Id, agent2Id]);
  assert.equal((await db`SELECT controller_user_id FROM conversation WHERE id = ${conversation[0]!.id}`)[0]!.controller_user_id, agent2Id);
  const assignmentHistory = await send('GET', `/api/leads/${leadId}/assignments`, undefined, agent2);
  assert.equal(assignmentHistory.statusCode, 200);
  assert.equal(assignmentHistory.json().items[0].old_agent_id, agent1Id);
  assert.equal(assignmentHistory.json().items[0].new_agent_id, agent2Id);
  assert.equal((await send('GET', `/api/followups/${taskId}/history`, undefined, agent2)).json().items[0].event_type,
    'OWNER_CHANGED_BY_REASSIGNMENT');
  assert.equal((await db`SELECT count(*)::integer AS n FROM conversation_handoff WHERE conversation_id = ${conversation[0]!.id}`)[0]!.n, 1);
  const completed = await send('PATCH', `/api/followups/${taskId}`, { version: patch.json().version + 1, status: 'COMPLETED' }, agent2);
  assert.equal(completed.statusCode, 200, completed.body);
  assert.equal((await send('PATCH', `/api/followups/${taskId}`, { version: completed.json().version, note: 'Too late' }, agent2)).statusCode, 409);
  const cancelled = await send('PATCH', `/api/followups/${secondId}`, { version: 2, status: 'CANCELLED', reason: 'Duplicate task' }, managerA);
  assert.equal(cancelled.statusCode, 200, cancelled.body);
  assert.equal((await db`SELECT count(*)::integer AS n FROM audit_log WHERE target_id = ${leadId} AND action = 'LEAD_REASSIGNED'`)[0]!.n, 1);
  const secondLead = await send('POST', '/api/leads', { branchId: branchA, campaignId: campaign,
    contact: { name: 'Another Customer', phone: '+15550002222' } }, managerA);
  assert.equal(secondLead.statusCode, 201, secondLead.body);
  const secondLeadId = secondLead.json().id as string;
  await db`UPDATE lead SET created_at = '2026-01-01T00:00:00Z' WHERE id = ${leadId}`;
  await db`UPDATE lead SET created_at = '2026-02-01T00:00:00Z' WHERE id = ${secondLeadId}`;
  assert.equal((await send('GET', '/api/leads?sort=NOT_ALLOWED', undefined, managerA)).statusCode, 400);
  const oldest = await send('GET', '/api/leads?sort=CREATED_ASC&limit=1', undefined, managerA);
  assert.equal(oldest.statusCode, 200, oldest.body);
  assert.equal(oldest.json().items[0].id, leadId);
  assert.ok(oldest.json().nextCursor);
  assert.equal((await send('GET', `/api/leads?sort=CREATED_ASC&limit=1&cursor=${encodeURIComponent(oldest.json().nextCursor)}`,
    undefined, managerA)).json().items[0].id, secondLeadId);
  const newest = await send('GET', '/api/leads?sort=CREATED_DESC&limit=1', undefined, managerA);
  assert.equal(newest.statusCode, 200, newest.body);
  assert.equal(newest.json().items[0].id, secondLeadId);
  assert.equal((await send('GET', `/api/leads?sort=CREATED_DESC&limit=1&cursor=${encodeURIComponent(newest.json().nextCursor)}`,
    undefined, managerA)).json().items[0].id, leadId);
  assert.deepEqual((await send('GET', '/api/leads?sort=CREATED_ASC', undefined, managerB)).json().items, []);
  const sortedView = await send('POST', '/api/lead-views', { name: 'Oldest with columns', scope: 'PERSONAL',
    filters: { sort: 'CREATED_ASC' }, columns: ['contact','created_at','followup'] }, managerA);
  assert.equal(sortedView.statusCode, 201, sortedView.body);
  const storedView = (await send('GET', '/api/lead-views', undefined, managerA)).json().items
    .find((item: { id: string }) => item.id === sortedView.json().id);
  assert.equal(storedView.filters.sort, 'CREATED_ASC');
  assert.deepEqual(storedView.columns, ['contact','created_at','followup']);
  assert.equal((await send('POST', '/api/lead-views', { name: 'Invalid sort', scope: 'PERSONAL',
    filters: { sort: 'INVALID' }, columns: ['contact'] }, managerA)).statusCode, 400);
  assert.equal((await send('POST', '/api/lead-views', { name: 'Invalid columns', scope: 'PERSONAL',
    filters: {}, columns: ['contact','contact'] }, managerA)).statusCode, 400);
  const bulkItems = [{ id: leadId, version: 1 }, { id: secondLeadId, version: 1 }];
  assert.equal((await send('POST', '/api/leads/bulk/assignment', { items: bulkItems,
    agentId: agent2Id }, managerA)).statusCode, 400);
  assert.equal((await send('POST', '/api/leads/bulk/assignment', { confirmed: true,
    items: bulkItems, agentId: agent2Id }, agent1)).statusCode, 403);
  assert.equal((await send('POST', '/api/leads/bulk/assignment', { confirmed: true,
    items: [bulkItems[0], bulkItems[0]], agentId: agent2Id }, managerA)).statusCode, 400);
  const foreignBulk = await send('POST', '/api/leads/bulk/assignment', { confirmed: true,
    items: bulkItems, agentId: agent2Id }, managerB);
  assert.equal(foreignBulk.statusCode, 200, foreignBulk.body);
  assert.deepEqual(foreignBulk.json().results.map((item: { error: string }) => item.error), ['LEAD_NOT_FOUND','LEAD_NOT_FOUND']);
  const invalidTarget = await send('POST', '/api/leads/bulk/assignment', { confirmed: true,
    items: [{ id: secondLeadId, version: 1 }], agentId: foreignAgentId }, managerA);
  assert.equal(invalidTarget.json().results[0].error, 'AGENT_NOT_ELIGIBLE');
  const mixedBulk = await send('POST', '/api/leads/bulk/assignment', { confirmed: true,
    items: bulkItems, agentId: agent2Id, reason: 'Bulk coverage' }, managerA);
  assert.equal(mixedBulk.statusCode, 200, mixedBulk.body);
  assert.deepEqual(mixedBulk.json().results.map((item: { status: string }) => item.status), ['FAILED','UPDATED']);
  assert.equal((await send('GET', `/api/leads/${secondLeadId}`, undefined, agent1)).statusCode, 404);
  assert.equal((await send('GET', `/api/leads/${secondLeadId}`, undefined, agent2)).statusCode, 200);
  const retryBulk = await send('POST', '/api/leads/bulk/assignment', { confirmed: true,
    items: bulkItems, agentId: agent2Id }, managerA);
  assert.deepEqual(retryBulk.json().results.map((item: { error: string }) => item.error),
    ['LEAD_VERSION_CONFLICT','LEAD_VERSION_CONFLICT']);
  assert.equal((await db`SELECT count(*)::integer AS n FROM assignment_history WHERE lead_id = ${secondLeadId}`)[0]!.n, 2);
  const concurrent = await Promise.all([agent1Id, null].map((agentId) =>
    send('POST', '/api/leads/bulk/assignment', { confirmed: true,
      items: [{ id: secondLeadId, version: 2 }], agentId }, managerA)));
  assert.deepEqual(concurrent.map((response) => response.json().results[0].status).sort(), ['FAILED','UPDATED']);
  assert.equal((await db`SELECT count(*)::integer AS n FROM assignment_history WHERE lead_id = ${secondLeadId}`)[0]!.n, 3);
  // A database fault in the middle: the manager still learns what changed, what is uncertain and what was not reached.
  const versionOf = async (id: string) => (await db`SELECT version FROM lead WHERE id=${id}`)[0]!.version as number;
  const fault = async (sqlstate: string) => {
    await db.unsafe(`CREATE OR REPLACE FUNCTION synthetic_lead_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'synthetic fault' USING ERRCODE='${sqlstate}'; END $$;
      CREATE TRIGGER synthetic_lead_fault BEFORE UPDATE ON lead FOR EACH ROW WHEN (OLD.id='${leadId}') EXECUTE FUNCTION synthetic_lead_fault()`);
  };
  const bulkTo = async (agentId: string | null) => send('POST', '/api/leads/bulk/assignment', { confirmed: true, agentId,
    items: [{ id: secondLeadId, version: await versionOf(secondLeadId) }, { id: leadId, version: await versionOf(leadId) },
      { id: '00000000-0000-4000-8000-000000000013', version: 1 }] }, managerA);
  // Both leads start with the second agent, so moving them to the first one is a real change.
  await send('POST', '/api/leads/bulk/assignment', { confirmed: true, agentId: agent2Id,
    items: [{ id: secondLeadId, version: await versionOf(secondLeadId) }] }, managerA);
  assert.deepEqual((await db`SELECT assigned_agent_id FROM lead WHERE id IN (${leadId},${secondLeadId})`).map(row => row.assigned_agent_id), [agent2Id, agent2Id]);
  const unchangedVersion = await versionOf(leadId);
  await fault('XX000');
  try {
    const partial = await bulkTo(agent1Id);
    assert.equal(partial.statusCode, 200, partial.body);
    assert.deepEqual(partial.json().results.map((item: { status: string; error?: string }) => [item.status, item.error]),
      [['UPDATED', undefined], ['FAILED', 'BULK_ITEM_UNCONFIRMED'], ['FAILED', 'BULK_REQUEST_PAUSED']]);
    assert.equal((await db`SELECT assigned_agent_id FROM lead WHERE id=${secondLeadId}`)[0]!.assigned_agent_id, agent1Id);
    assert.equal(await versionOf(leadId), unchangedVersion);
    // Nothing changed before the fault: the request fails as a whole.
    const nothing = await send('POST', '/api/leads/bulk/assignment', { confirmed: true, agentId: agent1Id,
      items: [{ id: leadId, version: unchangedVersion }] }, managerA);
    assert.equal(nothing.statusCode, 500, nothing.body);
  } finally { await db`DROP TRIGGER synthetic_lead_fault ON lead`; }
  await fault('40P01');
  try {
    const busy = await bulkTo(null);
    assert.deepEqual(busy.json().results.map((item: { status: string; error?: string }) => [item.status, item.error]),
      [['UPDATED', undefined], ['FAILED', 'BULK_ITEM_RETRYABLE'], ['FAILED', 'LEAD_NOT_FOUND']]);
  } finally { await db`DROP TRIGGER synthetic_lead_fault ON lead`; await db`DROP FUNCTION synthetic_lead_fault()`; }
  const reassigned = (await send('GET', `/api/leads/${secondLeadId}/activity?category=ASSIGNMENT`, undefined, managerA)).json().items;
  const [colleague] = await db`SELECT name FROM user_account WHERE id=${agent1Id}`;
  assert.equal(reassigned[0].from_name, colleague!.name);
  assert.equal(reassigned[0].to_name, null);

  const selectedLead = await send('GET', '/api/followups/assigned-leads?q=Customer', undefined, agent2);
  assert.equal(selectedLead.statusCode, 200, selectedLead.body);
  assert.ok(selectedLead.json().items.some((item: { id: string; timezone: string }) => item.id === leadId && item.timezone === 'UTC'));
  assert.deepEqual((await send('GET', '/api/followups/assigned-leads?q=Customer', undefined, managerB)).json().items, []);

  const makeTask = async (text: string, due: string, options: { ownerUserId?: string; priority?: string } = {}) => {
    const result = await send('POST', `/api/leads/${leadId}/followups`, { dueAt: due, note: text, ...options }, managerA);
    assert.equal(result.statusCode, 201, result.body);
    return result.json().id as string;
  };
  await db`UPDATE campaign SET follow_up_timezone='Pacific/Kiritimati' WHERE id=${campaign}`;
  const overdueTaskId = await makeTask('Queue contact', '2020-01-02T18:09:10.123456Z');
  const reschedule = await makeTask('Queue reschedule', '2042-01-02T18:09:10.123457Z');
  const finish = await makeTask('Queue completion', '2042-01-02T18:09:10.123458Z');
  const deniedOwner = await send('POST', `/api/leads/${leadId}/followups`, { dueAt, ownerUserId: agent1Id }, managerA);
  assert.equal(deniedOwner.statusCode, 400, deniedOwner.body);
  assert.equal(deniedOwner.json().error, 'FOLLOW_UP_OWNER_NOT_ELIGIBLE');
  const otherOwner = await makeTask('Queue other owner', '2042-01-02T18:09:10.123459Z', { ownerUserId: managerAId });
  assert.equal((await send('PATCH', `/api/followups/${otherOwner}`, { version: 1, ownerUserId: agent1Id }, managerA)).statusCode, 400);
  const automated = await makeTask('Background follow-up', '2042-01-02T18:09:10.123460Z');
  await db`UPDATE follow_up SET kind='AI' WHERE id=${automated}`;
  const today = await db`SELECT (((now() AT TIME ZONE 'Pacific/Kiritimati')::date + time '00:00') AT TIME ZONE 'Pacific/Kiritimati')::text AS boundary`;
  const localToday = await makeTask('Queue today', new Date(new Date(today[0]!.boundary).getTime() + 86_399_999).toISOString());

  const overdue = (await send('GET', '/api/followups?bucket=OVERDUE&q=queue&from=2020-01-03&to=2020-01-03', undefined, agent2)).json();
  assert.equal(overdue.total, 1);
  assert.equal(overdue.items[0].id, overdueTaskId);
  assert.equal(overdue.items[0].timezone, 'Pacific/Kiritimati');
  assert.deepEqual(overdue.counts, { overdue: 1, today: 0, upcoming: 0, completed: 0 });
  const todayPage = (await send('GET', '/api/followups?bucket=TODAY&q=queue', undefined, agent2)).json();
  assert.deepEqual(todayPage.items.map((row: { id: string }) => row.id), [localToday]);
  const upcomingUrl = '/api/followups?bucket=UPCOMING&q=queue&limit=1';
  const upcoming = (await send('GET', upcomingUrl, undefined, agent2)).json();
  assert.equal(upcoming.total, 2);
  assert.equal(upcoming.items[0].id, reschedule);
  const next = (await send('GET', upcomingUrl + '&cursor=' + encodeURIComponent(upcoming.nextCursor), undefined, agent2)).json();
  assert.equal(next.total, 2);
  assert.equal(next.items[0].id, finish);
  assert.equal(next.nextCursor, null);
  assert.equal((await send('GET', '/api/followups?from=2042-01-04&to=2042-01-03', undefined, agent2)).statusCode, 400);

  assert.equal((await send('PATCH', `/api/followups/${automated}`, { version: 1, status: 'CANCELLED', reason: 'Ineligible source' }, agent2)).statusCode, 403);
  assert.equal((await send('PATCH', `/api/followups/${otherOwner}`, { version: 1, status: 'CANCELLED', reason: 'Other owner' }, agent2)).statusCode, 403);
  assert.equal((await send('PATCH', `/api/followups/${overdueTaskId}`, { version: 1, status: 'CANCELLED', reason: 'Other branch' }, managerB)).statusCode, 404);
  assert.equal((await send('PATCH', `/api/followups/${overdueTaskId}`, { version: 1, status: 'CANCELLED', reason: '   ' }, agent2)).statusCode, 400);
  const cancel = () => send('PATCH', `/api/followups/${overdueTaskId}`, { version: 1, status: 'CANCELLED', reason: ' Customer already responded ' }, agent2);
  assert.deepEqual((await Promise.all([cancel(), cancel()])).map(result => result.statusCode).sort(), [200, 409]);
  const cancelledTask = (await db`SELECT status, cancelled_by, cancelled_at FROM follow_up WHERE id=${overdueTaskId}`)[0]!;
  assert.equal(cancelledTask.status, 'CANCELLED');
  assert.equal(cancelledTask.cancelled_by, agent2Id);
  assert.ok(cancelledTask.cancelled_at instanceof Date);
  assert.equal((await db`SELECT state FROM follow_up_notification_queue WHERE follow_up_id=${overdueTaskId}`)[0]!.state, 'CANCELLED');
  assert.equal((await db`SELECT count(*)::int AS count FROM audit_log WHERE action='FOLLOW_UP_CANCELLED' AND target_id=${overdueTaskId}`)[0]!.count, 1);
  assert.equal((await send('GET', `/api/followups/${overdueTaskId}/history`, undefined, agent2)).json().items[0].detail.reason, 'Customer already responded');
  assert.equal((await send('PATCH', `/api/followups/${finish}`, { version: 1, status: 'COMPLETED', outcome: ' Booked a visit ' }, agent2)).statusCode, 200);
  const completedPage = (await send('GET', '/api/followups?bucket=COMPLETED&q=queue', undefined, agent2)).json();
  assert.equal(completedPage.items[0].outcome, 'Booked a visit');
  assert.equal(completedPage.items[0].completed_by, agent2Id);
  assert.ok(completedPage.items[0].completed_at);
  const cancelledPage = (await send('GET', '/api/followups?status=CANCELLED&q=queue', undefined, agent2)).json();
  assert.equal(cancelledPage.items[0].cancellation_reason, 'Customer already responded');
  assert.ok(cancelledPage.items[0].cancelled_at);
});
