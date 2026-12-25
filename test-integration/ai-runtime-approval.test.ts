import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { scopedRuntimeContext } from '../src/ai/effective-context.js';
import { AIInferenceError, type AIInferenceInput } from '../src/ai/inference-provider.js';
import { emptyAIOperationalConfig } from '../src/ai/operational-config.js';
import { configuredAIRuntime, currentRuntimeApproval, reserveRuntimeInference, runtimeBlock, runtimeProfile } from '../src/ai/runtime-authorization.js';
import { messagingFixture } from './messaging-fixture.js';

type Item = { capability: string; version: number; current: boolean; staleConfiguration: boolean; pausedReason: string | null; outputTokensPerCall: number | null };
test('An AI approval follows the approved configuration, pauses while something is not ready, and keeps its hourly limit', async (t) => {
  const f = await messagingFixture(t), { db, users, branch, campaign, lines } = f;
  const seen: AIInferenceInput[] = []; let failure: AIInferenceError | null = null;
  const rewrite = async (input: AIInferenceInput) => { seen.push(input); if (failure) throw failure; return { text: 'Please review the guide.' }; };
  const adapters = { OPENAI: { simulate: async () => { throw new Error('Not used'); }, rewrite } };
  const app = await buildApp(db, { logger: false, globalRateLimitMax: 10000, aiManagedSyntheticAdapters: adapters,
    aiConnectionAdapters: { OPENAI: { listModels: async () => ['Synthetic-model'] } } });
  t.after(() => app.close());
  const call = async (method: 'GET'|'POST'|'PUT', url: string, payload: object | undefined, who: string, status = 200) => {
    const response = await app.inject({ method, url, payload, headers: { origin: process.env.APP_ORIGIN!, cookie: users[who]!.cookie } });
    assert.equal(response.statusCode, status, response.body); return response.json();
  };
  const connection = (await call('POST', '/api/ai/connections', { name: 'Assistant', branchId: branch, provider: 'OPENAI', credential: 'SyntheticOnlyKey1234567', reason: 'Isolated fixture' }, 'manager', 201)).id as string;
  const probe = async () => assert.equal((await call('POST', `/api/ai/connections/${connection}/test`, { version: 1 }, 'manager')).state, 'VERIFIED');
  await probe();
  const config = emptyAIOperationalConfig();
  for (const task of ['SUMMARIZATION', 'CONVERSATION'] as const) config.profiles[task] = (await call('POST', '/api/ai/profiles',
    { connectionId: connection, name: task, task, modelId: 'Synthetic-model', maxOutputTokens: 20_000, reasoningEffort: 'low', active: true, reason: 'Isolated fixture' }, 'manager', 201)).id;
  await call('PUT', `/api/ai/branches/${branch}/defaults`, { version: 0, definition: config, reason: 'Isolated fixture' }, 'manager');

  const path = `/api/ai/campaigns/${campaign}/runtime`;
  const status = async (capability = 'COPILOT') => { const body = await call('GET', path, undefined, 'admin');
    return { hash: body.contextHash as string, ...(body.items as Item[]).find((item) => item.capability === capability)! }; };
  const health = (value: string) => db`UPDATE messaging_sender SET health=${value} WHERE id=${lines[0]!.sender}`;
  const draft = (expected = 200) => call('POST', `/api/conversations/${lines[0]!.cv}/copilot-rewrite`, { draft: 'Please see the guide.' }, 'agent', expected);

  await health('DEGRADED');
  const first = await status(); assert.equal(first.outputTokensPerCall, 20_000);
  assert.equal((await draft(409)).error, 'AI_LIVE_DATA_TRANSFER_DISABLED', 'Nothing runs before a person approves');
  await call('PUT', `${path}/COPILOT`, { version: 0, enabled: true, reason: 'Approve this exact setup', contextHash: first.hash, expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    requestsPerHour: 3, tokensPerHour: 100_000, concurrency: 1 }, 'admin');
  // The customer capabilities need a complete campaign on the screen; here only the shared approval check matters.
  const [session] = await db`SELECT id FROM user_session WHERE user_id=${users.admin!.id}`;
  await db`INSERT INTO ai_runtime_approval(campaign_id,capability,enabled,mode,context_hash,expires_at,requests_per_hour,tokens_per_hour,concurrency,actor_id,session_id,reason)
    VALUES(${campaign},'CUSTOMER_INFERENCE',true,'SYNTHETIC',${first.hash},now()+interval '1 hour',5,100000,1,${users.admin!.id},${session!.id},'Approve this exact setup')`;
  const runtime = await configuredAIRuntime(db, adapters);
  const customers = () => db.begin(async (tx) => runtimeBlock(tx, runtime, await scopedRuntimeContext(tx, f.org, branch, campaign), 'CUSTOMER_INFERENCE'));

  // A delivered message moves the number from DEGRADED to HEALTHY. That is traffic, not a new configuration.
  await health('HEALTHY');
  assert.equal((await status()).hash, first.hash); assert.equal((await status()).current, true);
  await draft(); assert.equal(seen.length, 1); assert.equal(seen[0]!.reasoningEffort, 'low'); assert.equal(seen[0]!.maxOutputTokens, 20_000);
  assert.equal(await customers(), null);

  // A number that cannot send stops customer work at once, is named as the reason, and needs no second approval later.
  await health('UNKNOWN');
  assert.equal(await customers(), 'SENDER_UNHEALTHY');
  const paused = await status('CUSTOMER_INFERENCE'); assert.equal(paused.current, true); assert.equal(paused.staleConfiguration, false); assert.equal(paused.pausedReason, 'SENDER_UNHEALTHY');
  await assert.rejects(db.begin(async (tx) => { const context = (await scopedRuntimeContext(tx, f.org, branch, campaign))!;
    await reserveRuntimeInference(tx, runtime, context, 'CUSTOMER_INFERENCE', runtimeProfile(context, 'CUSTOMER_INFERENCE')!, randomUUID()); }), { code: 'SENDER_UNHEALTHY' });
  assert.equal((await status()).pausedReason, null, 'Internal help for staff does not depend on the sender number');
  await health('HEALTHY'); assert.equal(await customers(), null);

  // Another number is another configuration: the approval no longer applies, even though everything is ready.
  await db`UPDATE branch SET default_sender_id=${lines[1]!.sender} WHERE id=${branch}`;
  const changed = await status(); assert.notEqual(changed.hash, first.hash); assert.equal(changed.current, false); assert.equal(changed.staleConfiguration, true);
  assert.equal((await draft(409)).error, 'AI_LIVE_DATA_TRANSFER_DISABLED'); assert.equal(await customers(), 'AI_LIVE_DATA_TRANSFER_DISABLED'); assert.equal(seen.length, 1);
  await db.begin(async (tx) => { const context = (await scopedRuntimeContext(tx, f.org, branch, campaign))!;
    assert.equal(await currentRuntimeApproval(tx, runtime, context, 'COPILOT'), null);
    await assert.rejects(tx.savepoint((sp) => reserveRuntimeInference(sp, runtime, context, 'COPILOT', runtimeProfile(context, 'COPILOT')!, randomUUID())), { statusCode: 409 }); });
  await db`UPDATE branch SET default_sender_id=${lines[0]!.sender} WHERE id=${branch}`;

  // Exhausted credit stops the connection once, tells the people responsible, and resumes after a test without a new approval.
  failure = new AIInferenceError('AI_PROVIDER_QUOTA_EXHAUSTED');
  assert.equal((await draft(502)).error, 'AI_PROVIDER_QUOTA_EXHAUSTED'); failure = null;
  const [stopped] = await db`SELECT status,last_error_code FROM integration_connection WHERE id=${connection}`;
  assert.deepEqual({ ...stopped }, { status: 'ERROR', last_error_code: 'AI_PROVIDER_QUOTA_EXHAUSTED' });
  assert.equal((await db`SELECT count(*)::int AS n FROM operational_notification_source WHERE connection_id=${connection} AND condition='ERROR'`)[0]!.n, 1);
  const down = await status(); assert.equal(down.current, true); assert.equal(down.pausedReason, 'AI_PROFILE_NOT_READY');
  await draft(409); assert.equal(seen.length, 2, 'No further call is made to an account that cannot answer');
  await probe(); assert.equal((await status()).pausedReason, null);

  // Two of the three hourly requests are used. The third runs and the fourth is refused before the provider is called.
  await draft(); assert.equal(seen.length, 3);
  assert.equal((await draft(429)).error, 'AI_RUNTIME_BUDGET_REACHED'); assert.equal(seen.length, 3);
  await db`UPDATE user_account SET active=false WHERE id=${users.admin!.id}`;
  assert.equal(await customers(), 'AI_LIVE_DATA_TRANSFER_DISABLED', 'The approval ends with the account that gave it');
});
