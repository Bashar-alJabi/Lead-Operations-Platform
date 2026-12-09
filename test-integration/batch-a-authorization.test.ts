import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import type { InjectOptions } from 'fastify';
import type postgres from 'postgres';
import { buildApp } from '../src/app.js';
import { createDatabase, type Database } from '../src/db.js';
import { sha256 } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated test DB is required');

async function waitForLock(db: Database, tx: postgres.TransactionSql) {
  const [blocking] = await tx`SELECT pg_backend_pid() AS pid`;
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const [state] = await db`SELECT EXISTS(SELECT 1 FROM pg_stat_activity a
      WHERE ${blocking!.pid} = ANY(pg_blocking_pids(a.pid))) AS waiting`;
    if (state!.waiting) return;
    await delay(15);
  }
  assert.fail('The request must reach the locked resource before authorization changes');
}

test('Sensitive writes use current authorization after waiting for their resources', async t => {
  const db = createDatabase(url);
  const origin = 'http://127.0.0.1:5173';
  process.env.APP_ORIGIN = origin;
  const bytes = Buffer.from('synthetic private media');
  let gate: { entered: ReturnType<typeof Promise.withResolvers<void>>; released: ReturnType<typeof Promise.withResolvers<void>> } | undefined;
  const app = await buildApp(db, { logger: false, mediaStorage: {
    backend: 'LOCAL', async put() {}, async remove() {}, async get() {
      const current = gate;
      current?.entered.resolve();
      await current?.released.promise;
      return bytes;
    },
  } });
  t.after(async () => { await app.close(); await db.end(); });
  const [org] = await db`INSERT INTO organization(name) VALUES('Batch A authorization') RETURNING id`;
  const [branch] = await db`INSERT INTO branch(organization_id,name) VALUES(${org!.id},'Original') RETURNING id`;
  const [other] = await db`INSERT INTO branch(organization_id,name) VALUES(${org!.id},'Other') RETURNING id`;
  const [campaign] = await db`INSERT INTO campaign(organization_id,branch_id,name) VALUES(${org!.id},${branch!.id},'Synthetic campaign') RETURNING id`;
  async function session(id: string) {
    const token = randomUUID();
    const [row] = await db`INSERT INTO user_session(user_id,token_hash,expires_at)
      VALUES(${id},${sha256(token)},clock_timestamp()+interval '1 hour') RETURNING id`;
    return { id: row!.id as string, headers: { origin, cookie: 'lop_session='+token } };
  }
  async function user(role: 'SUPER_ADMIN' | 'MANAGER' | 'AGENT') {
    const [row] = await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash)
      VALUES(${org!.id},${role === 'SUPER_ADMIN' ? null : branch!.id},${role},${role},${randomUUID()+'@fixture.test'},'unused') RETURNING id`;
    return { id: row!.id as string, auth: await session(row!.id) };
  }
  const [admin, manager, scopedManager, demoted, agent, replacement] = await Promise.all([
    user('SUPER_ADMIN'), user('MANAGER'), user('MANAGER'), user('MANAGER'), user('AGENT'), user('AGENT'),
  ]);
  const [contact] = await db`INSERT INTO contact(organization_id,name) VALUES(${org!.id},'Synthetic contact') RETURNING id`;
  const [lead] = await db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,assigned_agent_id,source_kind)
    VALUES(${org!.id},${branch!.id},${campaign!.id},${contact!.id},${agent.id},'MANUAL') RETURNING id`;
  const fieldInput = { scope: 'BRANCH', branchId: branch!.id, key: 'synthetic', label: 'Before', fieldType: 'TEXT', valueMode: 'MANUAL', options: [], validation: {} };
  const send = (method: InjectOptions['method'], path: string, auth: Awaited<ReturnType<typeof session>>, payload?: object) =>
    app.inject({ method, url: path, headers: auth.headers, payload }).then(response => response);
  const created = await send('POST', '/api/fields', manager.auth, fieldInput);
  assert.equal(created.statusCode, 201, created.body);
  const { id: field } = created.json();
  const bindPath = `/api/campaigns/${campaign!.id}/fields/${field}`;
  const valuePath = `/api/leads/${lead!.id}/fields/${field}`;
  const binding = { active: true, position: 0, requiredStage: 'NONE', visibleToAgent: true, editableByAgent: true,
    visibleToManager: true, editableByManager: true, showInTable: true, showInDetails: true, filterable: true,
    usableByAutomation: false, usableByAi: false };
  async function revoke(auth: Awaited<ReturnType<typeof session>>) {
    assert.equal((await send('POST', '/api/auth/logout', auth)).statusCode, 200);
  }
  async function duringLock(options: InjectOptions, lock: (tx: postgres.TransactionSql) => Promise<unknown>, change: () => Promise<unknown>) {
    let response: ReturnType<typeof send> | undefined;
    await db.begin(async tx => {
      await lock(tx);
      response = app.inject(options).then(result => result);
      await waitForLock(db, tx);
      await change();
    });
    return await response!;
  }
  const update = { version: 1, label: 'After', options: [], validation: {}, active: true };
  async function changeScope(target: string, branchId: string, role: string) {
    await db`SELECT change_staff_operational_scope(${target},0,${branchId},${role},${admin.id},${admin.auth.id},'Synthetic test reassignment')`;
  }
  await t.test('definition updates use the current role', async () => {
    const denied = await duringLock({ method: 'PATCH', url: `/api/fields/${field}`, headers: demoted.auth.headers, payload: update },
      tx => tx`SELECT id FROM field_definition WHERE id=${field} FOR UPDATE`, () => changeScope(demoted.id, branch!.id, 'AGENT'));
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal((await db`SELECT label FROM field_definition WHERE id=${field}`)[0]!.label, 'Before');
    assert.equal((await send('PATCH', `/api/fields/${field}`, manager.auth, update)).statusCode, 200);
  });
  await t.test('definition creation rolls back if the account is disabled while waiting', async () => {
    const disabled = await user('MANAGER');
    const payload = { ...fieldInput, key: 'denied_definition' };
    const denied = await duringLock({ method: 'POST', url: '/api/fields', headers: disabled.auth.headers, payload },
      tx => tx`SELECT id FROM branch WHERE id=${branch!.id} FOR UPDATE`,
      () => db`UPDATE user_account SET active=false WHERE id=${disabled.id}`);
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal((await db`SELECT count(*)::int AS n FROM field_definition WHERE organization_id=${org!.id} AND key=${payload.key}`)[0]!.n, 0);
    assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE actor_user_id=${disabled.id} AND action='FIELD_CREATED'`)[0]!.n, 0);
  });
  await t.test('campaign field binding uses the current branch scope', async () => {
    const denied = await duringLock({ method: 'PUT', url: bindPath, headers: scopedManager.auth.headers, payload: binding },
      tx => tx`SELECT id FROM campaign WHERE id=${campaign!.id} FOR UPDATE`, () => changeScope(scopedManager.id, other!.id, 'MANAGER'));
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal((await db`SELECT count(*)::int AS n FROM campaign_field WHERE campaign_id=${campaign!.id} AND field_id=${field}`)[0]!.n, 0);
    assert.equal((await send('PUT', bindPath, manager.auth, binding)).statusCode, 200);
  });
  await t.test('field-value writes use the current session and leave no history when denied', async () => {
    const pending = await session(agent.id);
    const denied = await duringLock({ method: 'PUT', url: valuePath, headers: pending.headers, payload: { value: 'Denied' } },
      tx => tx`SELECT id FROM lead WHERE id=${lead!.id} FOR UPDATE`, () => revoke(pending));
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal((await db`SELECT count(*)::int AS n FROM field_value_history WHERE lead_id=${lead!.id}`)[0]!.n, 0);
    assert.equal((await send('PUT', valuePath, agent.auth, { value: 'Accepted' })).statusCode, 200);
  });
  await t.test('branch creation rolls back after the waiting session is revoked', async () => {
    const pending = await session(admin.id);
    const payload = { name: 'Pending branch', timezone: 'UTC' };
    const denied = await duringLock({ method: 'POST', url: '/api/branches', headers: pending.headers, payload },
      tx => tx`SELECT id FROM organization WHERE id=${org!.id} FOR UPDATE`, () => revoke(pending));
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal((await db`SELECT count(*)::int AS n FROM branch WHERE organization_id=${org!.id} AND name=${payload.name}`)[0]!.n, 0);
    assert.equal((await send('POST', '/api/branches', admin.auth, payload)).statusCode, 201);
  });

  const [connection] = await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status)
    VALUES(${org!.id},${branch!.id},'MESSAGING','META_WHATSAPP_CLOUD','Synthetic Batch A','CONNECTED') RETURNING id`;
  const [sender] = await db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,operator_enabled)
    VALUES(${org!.id},${connection!.id},'15550001002','Synthetic sender',true) RETURNING id`;
  const [thread] = await db`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,state)
    VALUES(${lead!.id},${connection!.id},${sender!.id},'WHATSAPP','+15550001003','NONE','WAITING_FOR_HUMAN') RETURNING id`;
  const digest = sha256(bytes.toString()).toString('hex');
  const [attachment] = await db`INSERT INTO message_attachment(upload_conversation_id,uploaded_by,upload_idempotency_key,media_kind,
    declared_mime,expected_sha256,state,mime_type,size_bytes,content_sha256,storage_key,storage_backend,scanner_version,scanned_at)
    VALUES(${thread!.id},${agent.id},${randomUUID()},'image','image/jpeg',${digest},'READY','image/jpeg',${bytes.length},${digest},
      ${randomUUID()+'-'+digest},'LOCAL','synthetic',clock_timestamp()) RETURNING id`;
  const download = `/api/messaging/attachments/${attachment!.id}/download`;
  async function duringStorage(auth: Awaited<ReturnType<typeof session>>, change: () => Promise<unknown>) {
    gate = { entered: Promise.withResolvers<void>(), released: Promise.withResolvers<void>() };
    const response = send('GET', download, auth);
    try { await gate.entered.promise; await change(); }
    finally { gate.released.resolve(); gate = undefined; }
    return response;
  }
  await t.test('private bytes and download audit require current session, owner and branch', { timeout: 10000 }, async () => {
    const pending = await session(agent.id);
    const denied = await duringStorage(pending, () => revoke(pending));
    assert.equal(denied.statusCode, 403, denied.body);
    assert.equal(denied.headers['content-disposition'], undefined);
    const moved = await duringStorage(agent.auth, () => db`UPDATE lead SET assigned_agent_id=${replacement.id} WHERE id=${lead!.id}`);
    assert.equal(moved.statusCode, 404, moved.body);
    assert.equal(moved.headers['content-disposition'], undefined);
    const wrongBranch = await session(scopedManager.id);
    assert.equal((await send('GET', download, wrongBranch)).statusCode, 404);
    assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE action='ATTACHMENT_DOWNLOADED' AND target_id=${attachment!.id}`)[0]!.n, 0);
    const allowed = await send('GET', download, replacement.auth);
    assert.equal(allowed.statusCode, 200, allowed.body);
    assert.deepEqual(allowed.rawPayload, bytes);
    assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE action='ATTACHMENT_DOWNLOADED' AND target_id=${attachment!.id}`)[0]!.n, 1);
  });
});
