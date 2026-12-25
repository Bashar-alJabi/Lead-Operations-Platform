import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { openSecret } from '../credentials.js';
import { HttpError } from '../security.js';
import { AIInferenceError, type AIInferenceRegistry } from './inference-provider.js';
import { assertAIReadTestTransport } from './read-transport.js';
import { copilotSafeReferences, copilotSummaryPurpose } from './copilot-summary.js';
import { simulationResult, type SimulationReference, type SimulationProposal } from './simulation.js';
import { classificationResult, type ClassificationResult } from './automation-classification.js';
import { scopedRuntimeContext } from './effective-context.js';
import { recordInferenceConnectionFailure,configuredAIRuntime,currentRuntimeApproval,finishRuntimeInference,managedInferenceInput,matchesRuntimeProfile,
  reserveRuntimeInference,runtimeOutcome,runtimeProfile,type AIRuntime } from './runtime-authorization.js';

// Refresh uses a real authorized employee; the initial admission is native and autonomous.
export async function enqueueHandoffSummary(tx: postgres.TransactionSql, actionId: string, requestId: string, actorId: string, sessionId: string) {
  const assembled = (await tx`WITH source AS (SELECT ai_handoff_summary_locked_context(${actionId}) AS context) SELECT context,octet_length(context::text) AS bytes FROM source`)[0];
  const context = assembled?.context;
  if (!context) return null;
  if (assembled!.bytes > 1048576) throw new HttpError(409, 'AI_HANDOFF_SUMMARY_CONTEXT_TOO_LARGE');
  const existing = (await tx`SELECT id,action_id,actor_id FROM ai_handoff_summary WHERE request_id=${requestId}`)[0];
  if (existing) return existing.action_id === actionId && existing.actor_id === actorId ? { id: existing.id, duplicate: true } : null;
  const pending = (await tx`SELECT id FROM ai_handoff_summary WHERE action_id=${actionId} AND state IN ('QUEUED','RUNNING')`)[0];
  if (pending) return { id: pending.id, duplicate: true };
  const s = context.sourceContext.scope;
  const row = (await tx`INSERT INTO ai_handoff_summary(action_id,request_id,organization_id,branch_id,campaign_id,lead_id,conversation_id,actor_id,session_id,context,context_hash)
    VALUES(${actionId},${requestId},${s.organizationId},${s.branchId},${s.campaignId},${s.leadId},${s.conversationId},${actorId},${sessionId},${tx.json(context)},'') RETURNING id`)[0]!;
  return { id: row.id, duplicate: false };
}

export async function processOneAIHandoffSummary(db: Database, options: { adapters?: AIInferenceRegistry; runtime?:AIRuntime|null; leaseSeconds?: number; retryDelaySeconds?: number } = {}): Promise<boolean> {
  const transport = await assertAIReadTestTransport(db, options.adapters), lease = options.leaseSeconds ?? 60, delay = options.retryDelaySeconds;
  const runtime=transport?null:options.runtime===undefined?await configuredAIRuntime(db):options.runtime;
  if (!Number.isFinite(lease) || lease < 0.1 || lease > 120 || delay != null && (!Number.isFinite(delay) || delay < 0 || delay > 300)) throw new Error('AI_HANDOFF_SUMMARY_WORKER_CONFIG_INVALID');
  const token = randomUUID(), row = await db.begin(async tx => {
    const s = (await tx`SELECT * FROM ai_handoff_summary WHERE (state='QUEUED' AND available_at<=clock_timestamp()) OR (state='RUNNING' AND lease_until<=clock_timestamp())
      ORDER BY available_at,id FOR UPDATE SKIP LOCKED LIMIT 1`)[0];
    if (!s) return null;
    if (s.attempt_count >= 5) {
      await tx`UPDATE ai_handoff_summary SET state='FAILED',error_code='AI_RETRY_EXHAUSTED',completed_lease_token=lease_token,lease_token=NULL,lease_until=NULL,version=version+1 WHERE id=${s.id}`;
      return { exhausted: true };
    }
    return (await tx`UPDATE ai_handoff_summary SET state='RUNNING',attempt_count=attempt_count+1,lease_token=${token},lease_until=clock_timestamp()+(${lease}*interval '1 second'),
      completed_lease_token=NULL,error_code=NULL,version=version+1 WHERE id=${s.id} RETURNING *,created_at::text AS approval_horizon`)[0]!;
  });
  if (!row) return false; if (row.exhausted) return true;
  const authorize = async (tx: postgres.TransactionSql) => {
    // Acquire parents before the job row; no lock is held across provider I/O.
    if (!(await tx`SELECT ai_handoff_summary_current(s) AS current FROM ai_handoff_summary s WHERE id=${row.id}`)[0]?.current) return false;
    return !!(await tx`SELECT id FROM ai_handoff_summary WHERE id=${row.id} AND state='RUNNING' AND lease_token=${token} AND lease_until>clock_timestamp() FOR SHARE`)[0];
  };
  const classification=row.context.kind==='AUTOMATION_CLASSIFICATION';
  const capability=row.automation_execution_id?'AUTOMATION':'COPILOT';
  const runtimeContext=(tx:postgres.TransactionSql)=>scopedRuntimeContext(tx,row.organization_id,row.branch_id,row.campaign_id);
  let result: ReturnType<typeof simulationResult> | ClassificationResult | null = null, failure: AIInferenceError | null = null, blocked = false;
  let invokedProfile:Parameters<typeof recordInferenceConnectionFailure>[2]|null=null;
  let approvalVersion:number|null=null,outcome:'COMPLETED'|'REJECTED'|'UNKNOWN'='COMPLETED';
  try {
    const input = await db.begin(async tx => {
      const context=runtime?await runtimeContext(tx):null;
      if (!await authorize(tx)) return null;
      if (!transport && !context) throw new AIInferenceError('AI_LIVE_DATA_TRANSFER_DISABLED');
      const profile = row.context.profile;
      const managed=context?runtimeProfile(context,capability,classification):null;
      if(context&&!matchesRuntimeProfile(managed,profile))return null;
      const version=context?await reserveRuntimeInference(tx,runtime,context,capability,managed!,row.id,row.approval_horizon):null;
      const secret = (await tx`SELECT ciphertext,nonce,auth_tag,key_version FROM connection_secret WHERE connection_id=${profile.connectionId} FOR SHARE`)[0];
      if (!secret) throw new AIInferenceError('AI_AUTH_FAILED');
      let credential: string;
      try { credential = openSecret(profile.connectionId, { ciphertext: secret.ciphertext, nonce: secret.nonce, authTag: secret.auth_tag, keyVersion: secret.key_version }); }
      catch { throw new AIInferenceError('AI_AUTH_FAILED'); }
      return { profile, effort: managed?.reasoning_effort ?? null, credential, version };
    });
    if (!input) blocked = true;
    else {
      approvalVersion=input.version;
      invokedProfile=input.profile;
      const adapter=(options.adapters??runtime?.adapters)?.[input.profile.provider];
      const execute = classification ? adapter?.classify : adapter?.summarize;
      if (!execute) throw new AIInferenceError('AI_MODEL_UNSUPPORTED');
      const references = copilotSafeReferences(row.references_json as SimulationReference[]);
      const choices=classification ? copilotSafeReferences(row.context.classification.options as SimulationReference[]) : [];
      const data=classification ? { options:choices,references,language:row.context.language }
        : { purpose:copilotSummaryPurpose,references,language:row.context.language };
      const invocation={credential:input.credential,model:input.profile.modelId,maxOutputTokens:input.profile.maxOutputTokens,reasoningEffort:input.effort,data};
      const proposed=classification && (!choices.length || !references.length) ? {optionId:null,referenceIds:[]}
        : await execute(approvalVersion===null?invocation:managedInferenceInput(invocation));
      try { result=classification ? classificationResult(proposed,choices,references) : simulationResult(proposed as SimulationProposal,references); }
      catch { throw new AIInferenceError('AI_RESPONSE_INVALID'); }
    }
  } catch (e) {
    outcome=runtimeOutcome(e);
    if(e instanceof HttpError && e.statusCode===409)blocked=true;
    else failure=e instanceof AIInferenceError?e:new AIInferenceError(e instanceof HttpError && e.statusCode===429?'AI_RATE_LIMITED':'AI_PROVIDER_UNAVAILABLE',true);
  }
  await db.begin(async tx => {
    const current=approvalVersion!==null?await runtimeContext(tx):null;
    if (!blocked && !await authorize(tx)) blocked = true;
    const held = (await tx`SELECT * FROM ai_handoff_summary WHERE id=${row.id} FOR UPDATE`)[0];
    if (held?.state !== 'RUNNING' || held.lease_token !== token || !(await tx`SELECT ${held.lease_until}::timestamptz>clock_timestamp() AS valid`)[0]!.valid) return;
    if(approvalVersion!==null) {
      if(!current || (await currentRuntimeApproval(tx,runtime,current,capability,row.approval_horizon))?.version!==approvalVersion)blocked=true;
      if(!await finishRuntimeInference(tx,row.id,blocked && outcome==='COMPLETED'?'REJECTED':outcome))blocked=true;
    }
    const retry = !blocked && failure?.retryable && approvalVersion===null && held.attempt_count < 5;
    const state = blocked || failure?.code === 'AI_LIVE_DATA_TRANSFER_DISABLED' ? 'BLOCKED' : failure ? retry ? 'QUEUED' : 'FAILED' : 'COMPLETED';
    const contextError=classification ? 'AUTOMATION_CLASSIFICATION_CONTEXT_CHANGED' : row.automation_execution_id
      ? 'AUTOMATION_SUMMARY_CONTEXT_CHANGED' : 'AI_HANDOFF_SUMMARY_CONTEXT_CHANGED';
    await tx`UPDATE ai_handoff_summary SET state=${state},result=${state === 'COMPLETED' ? tx.json(result!) : null},
      error_code=${blocked ? contextError : failure?.code ?? null},completed_lease_token=${token},lease_token=NULL,lease_until=NULL,
      available_at=clock_timestamp()+(${delay ?? Math.min(300, 2 ** held.attempt_count)}*interval '1 second'),version=version+1 WHERE id=${row.id}`;
    if(invokedProfile)await recordInferenceConnectionFailure(tx,failure,invokedProfile);
  });
  return true;
}
