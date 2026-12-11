import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sha256 } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
const target = url ? new URL(url) : null;
if (!url || target?.pathname !== '/lead_operations_test' || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
  throw new Error('Local isolated TEST_DATABASE_URL required');
}

test('Dashboard snapshots are bounded, role-scoped, based on current facts and audited', async t => {
  const origin = 'http://127.0.0.1:5173';
  process.env.APP_ORIGIN = origin;
  const db = createDatabase(url);
  const app = await buildApp(db, { logger: false });
  t.after(async () => { await app.close(); await db.end(); });
  await db.begin(async tx => {
    await tx`SET LOCAL client_min_messages TO warning`;
    await tx`TRUNCATE background_job CASCADE`;
    await tx`TRUNCATE organization CASCADE`;
  });

  const [org, foreignOrg] = await db`INSERT INTO organization(name) VALUES('Dashboard'),('Foreign') RETURNING id`;
  const [branch, other, foreign] = await db`INSERT INTO branch(organization_id,name,timezone) VALUES
    (${org!.id},'Dashboard A','Pacific/Honolulu'),(${org!.id},'Dashboard B','UTC'),(${foreignOrg!.id},'Foreign branch','UTC') RETURNING id`;
  const [campaign, otherCampaign, foreignCampaign] = await db`INSERT INTO campaign(organization_id,branch_id,name,status) VALUES
    (${org!.id},${branch!.id},'Campaign A','ACTIVE'),(${org!.id},${other!.id},'Campaign B','ACTIVE'),
    (${foreignOrg!.id},${foreign!.id},'Foreign campaign','ACTIVE') RETURNING id`;

  async function user(name: string, role: string, branchId: string | null) {
    const [account] = await db`INSERT INTO user_account(organization_id,branch_id,name,email,password_hash,role)
      VALUES(${org!.id},${branchId},${name},${name + '@dashboard.test'},'synthetic',${role}) RETURNING id`;
    const token = randomBytes(32).toString('hex');
    await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${account!.id},${sha256(token)},now()+interval '1 hour')`;
    return { id: account!.id as string, cookie: 'lop_session=' + token };
  }
  const admin = await user('Admin', 'SUPER_ADMIN', null);
  const manager = await user('Manager', 'MANAGER', branch!.id);
  const otherManager = await user('Other', 'MANAGER', other!.id);
  const agent = await user('Agent', 'AGENT', branch!.id);
  const second = await user('Second', 'AGENT', branch!.id);
  const request = (path = '/api/dashboard', actor = manager, method: 'GET' | 'POST' | 'PATCH' = 'GET', payload?: object) =>
    app.inject({ method, url: path, payload, headers: { origin, cookie: actor.cookie } });

  async function lead(name: string, owner: string | null, branchId: string, campaignId: string, organizationId = org!.id) {
    const [contact] = await db`INSERT INTO contact(organization_id,name) VALUES(${organizationId},${name}) RETURNING id`;
    const [row] = await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,assigned_agent_id,source_kind,created_at)
      VALUES(${organizationId},${branchId},${campaignId},${contact!.id},${owner},'MANUAL',now()-interval '2 days') RETURNING id,version`;
    return row!;
  }
  const owned = await lead('My lead <img src=x>', null, branch!.id, campaign!.id);
  await lead('Unassigned same branch', null, branch!.id, campaign!.id);
  const moved = await lead('Other branch customer', null, other!.id, otherCampaign!.id);
  await lead('Foreign customer', null, foreign!.id, foreignCampaign!.id, foreignOrg!.id);
  for (let i = 0; i < 9; i++) await lead('Manager only fixture ' + i, second.id, branch!.id, campaign!.id);
  const assigned = await request(`/api/leads/${owned.id}/assignment`, manager, 'POST', {
    version: owned.version, agentId: agent.id, reason: 'Synthetic dashboard initial assignment',
  });
  assert.equal(assigned.statusCode, 200, assigned.body);

  const [connection] = await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status)
    VALUES(${org!.id},${branch!.id},'MESSAGING','FAKE','Synthetic sender','WARNING') RETURNING id`;
  await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status)
    VALUES(${org!.id},${other!.id},'MESSAGING','FAKE','Other sender','ERROR'),(${foreignOrg!.id},NULL,'MESSAGING','FAKE','Foreign sender','ERROR')`;
  const [sender] = await db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name)
    VALUES(${org!.id},${connection!.id},'synthetic-dash','Synthetic') RETURNING id`;
  const [conversation] = await db`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state)
    VALUES(${owned.id},${connection!.id},${sender!.id},'WHATSAPP','synthetic','HUMAN',${agent.id},'HUMAN_ACTIVE') RETURNING id`;
  await db`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,body,delivery_state,received_at)
    VALUES(${conversation!.id},${connection!.id},${sender!.id},'INBOUND','CUSTOMER','Message body must not appear','RECEIVED',now()-interval '2 minutes')`;

  async function report(actor: typeof manager) {
    const response = await request(undefined, actor);
    assert.equal(response.statusCode, 200, response.body);
    assert.equal(response.headers['cache-control'], 'private, no-store');
    assert.ok(!response.body.includes('Message body must not appear'));
    return response.json();
  }
  const taskResponse = await request(`/api/leads/${owned.id}/followups`, agent, 'POST', {
    dueAt: new Date(Date.now() - 120000).toISOString(), note: 'Private follow-up note', priority: 'HIGH',
  });
  assert.equal(taskResponse.statusCode, 201, taskResponse.body);
  const task = taskResponse.json().id;
  const othersTask = await request(`/api/leads/${owned.id}/followups`, manager, 'POST', {
    dueAt: new Date(Date.now() - 60000).toISOString(), ownerUserId: manager.id,
  });
  assert.equal(othersTask.statusCode, 201, othersTask.body);

  const personal = await report(agent);
  assert.equal(personal.timezone, 'Pacific/Honolulu');
  assert.deepEqual(personal.recent.map((row: { id: string }) => row.id), [owned.id]);
  assert.deepEqual(personal.nextTasks.map((row: { id: string }) => row.id), [task]);
  assert.equal(personal.needsHuman[0].id, owned.id);
  assert.equal(personal.needsHuman[0].needsReply, true);
  assert.equal(personal.counts.newToday, '1');
  assert.equal(personal.counts.awaitingReply, '1');
  assert.equal(personal.counts.overdue, '1');
  assert.equal(personal.counts.integrationAlerts, null);
  assert.equal(personal.workload.length, 0);
  assert.equal(JSON.stringify(personal).includes('Private follow-up note'), false);

  const scoped = await report(manager);
  assert.equal(scoped.counts.total, '11');
  assert.equal(scoped.counts.unassigned, '1');
  assert.equal(scoped.counts.overdue, '2');
  assert.equal(scoped.counts.integrationAlerts, '1');
  const alerts='/api/integrations?alertsOnly=true';
  const branchAlerts=await request(alerts,manager);
  assert.equal(branchAlerts.statusCode,200,branchAlerts.body);
  assert.deepEqual(branchAlerts.json().items.map((row:{id:string})=>row.id),[connection!.id]);
  assert.equal((await request(alerts,agent)).statusCode,403);
  assert.equal(scoped.recent.length, 8);
  assert.equal(scoped.branches.length, 0);
  assert.equal(scoped.workload[0].openLeads, '9');
  assert.equal(JSON.stringify(scoped).includes(moved.id), false);
  assert.equal((await report(otherManager)).recent[0].id, moved.id);
  const organization = await report(admin);
  assert.equal(organization.counts.total, '12');
  assert.equal(organization.counts.integrationAlerts, '2');
  const allAlerts=await request(alerts,admin);
  assert.equal(allAlerts.statusCode,200,allAlerts.body);
  assert.equal(allAlerts.json().items.length,Number(organization.counts.integrationAlerts));
  assert.ok(allAlerts.json().items.every((row:{name:string})=>!row.name.includes('Foreign')));
  assert.equal(organization.branches.length, 2);
  assert.equal(JSON.stringify(organization).includes('Foreign'), false);

  await db`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,author_user_id,body,delivery_state,sent_at)
    VALUES(${conversation!.id},${connection!.id},${sender!.id},'OUTBOUND','HUMAN',${agent.id},'Synthetic reply','SENT',now())`;
  assert.equal((await report(agent)).counts.awaitingReply, '0');
  const assign = await request(`/api/leads/${owned.id}/assignment`, manager, 'POST', {
    version: assigned.json().version, agentId: second.id, reason: 'Synthetic dashboard reassignment',
  });
  assert.equal(assign.statusCode, 200, assign.body);
  assert.equal((await report(agent)).counts.active, '0');
  assert.equal((await report(second)).counts.active, '10');
  assert.equal((await request(`/api/leads/${owned.id}`, agent)).statusCode, 404);
  assert.equal((await request('/api/dashboard?paymentMode=INVALID')).statusCode, 400);
  await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=${agent.id}`;
  assert.equal((await request(undefined, agent)).statusCode, 401);
  const entries = await db`SELECT detail FROM audit_log WHERE action='DASHBOARD_READ' AND target_id=${agent.id}`;
  assert.equal(entries.length, 3);
  assert.ok(entries.every(entry => entry.detail.paymentMode === 'LIVE'));
});
