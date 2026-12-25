import type postgres from 'postgres';
import type { Database } from '../db.js';
import { HttpError } from '../security.js';
import { AIInferenceError, aiInferenceAdapters, type AIInferenceInput, type AIInferenceRegistry, type ReasoningEffort } from './inference-provider.js';
import type { EffectiveCampaignContext } from './effective-context.js';
import { scopedRuntimeContext } from './effective-context.js';

export const runtimeCapabilities = ['COPILOT','OPERATIONS','AUTOMATION','SIMULATION','CUSTOMER_INFERENCE','CUSTOMER_DISPATCH'] as const;
export type RuntimeCapability = typeof runtimeCapabilities[number];
type InferenceCapability = Exclude<RuntimeCapability, 'CUSTOMER_DISPATCH'>;
export type AIRuntime = { mode: 'SYNTHETIC' | 'LIVE'; adapters: AIInferenceRegistry };
export type RuntimeProfile = { id: string; connection_id: string; provider: string; model_id: string; max_output_tokens: number;
  reasoning_effort: ReasoningEffort | null; profile_version: number; connection_version: number; available: boolean };
type Approval = { campaign_id: string; capability: RuntimeCapability; version: number; requests_per_hour: number; tokens_per_hour: number; concurrency: number };

export async function configuredAIRuntime(db: Database, synthetic?: AIInferenceRegistry): Promise<AIRuntime | null> {
  if (synthetic) {
    if (process.env.NODE_ENV === 'production' || Object.values(synthetic).some(adapter => Object.values(aiInferenceAdapters).includes(adapter))
      || (await db`SELECT current_database() AS name`)[0]?.name !== 'lead_operations_test')
      throw new Error('AI_RUNTIME_SYNTHETIC_TRANSPORT_REQUIRES_ISOLATED_DATABASE');
    return { mode: 'SYNTHETIC', adapters: synthetic };
  }
  if (process.env.NODE_ENV !== 'production' || process.env.AI_RUNTIME_EGRESS !== 'approved') return null;
  return { mode: 'LIVE', adapters: aiInferenceAdapters };
}

export function runtimeProfile(context: EffectiveCampaignContext, capability: RuntimeCapability, classification = false) {
  const task = capability === 'COPILOT' || capability === 'AUTOMATION' && !classification ? 'SUMMARIZATION'
    : capability === 'AUTOMATION' ? 'CLASSIFICATION' : capability === 'OPERATIONS' ? 'ANALYSIS' : 'CONVERSATION';
  const profile = context.profiles[task] as RuntimeProfile | null;
  return profile?.available ? profile : null;
}

export function matchesRuntimeProfile(profile: RuntimeProfile|null, approved: {id:string;version:number;connectionId:string;connectionVersion:number}) {
  return !!profile && profile.id===approved.id && profile.profile_version===approved.version
    && profile.connection_id===approved.connectionId && profile.connection_version===approved.connectionVersion;
}

/** Why approved work cannot run at this moment, or null. The approval itself stays valid: nobody has to approve again. */
export function runtimePause(context: EffectiveCampaignContext, capability: RuntimeCapability): string | null {
  if (!context.branchActive) return 'BRANCH_DISABLED';
  if (!runtimeProfile(context, capability) && !(capability === 'AUTOMATION' && runtimeProfile(context, capability, true)))
    return 'AI_PROFILE_NOT_READY';
  return capability.startsWith('CUSTOMER_') && !context.messaging.newConversationSender ? context.messaging.resolutionReason : null;
}

/** Null when the work is approved and can run now; otherwise the reason it cannot. */
export async function runtimeBlock(tx: postgres.TransactionSql, runtime: AIRuntime | null, context: EffectiveCampaignContext | null,
  capability: RuntimeCapability, notAfter: string | Date | null = null) {
  if (!context || !await currentRuntimeApproval(tx, runtime, context, capability, notAfter)) return 'AI_LIVE_DATA_TRANSFER_DISABLED';
  return runtimePause(context, capability);
}

/** A person's decision on this exact configuration. It says nothing about momentary readiness; see runtimePause. */
export async function currentRuntimeApproval(tx: postgres.TransactionSql, runtime: AIRuntime | null,
  context: EffectiveCampaignContext, capability: RuntimeCapability, notAfter: string | Date | null = null, write = false) {
  if (!runtime || !context.branchActive) return null;
  const [approval] = await tx<Approval[]>`WITH locked AS MATERIALIZED (
    SELECT a.campaign_id,a.capability,a.version,a.requests_per_hour,a.tokens_per_hour,a.concurrency,a.expires_at
    FROM ai_runtime_approval a JOIN user_account u ON u.id=a.actor_id
    WHERE a.campaign_id=${context.campaignId} AND a.capability=${capability} AND a.enabled AND a.mode=${runtime.mode}
      AND a.context_hash=${context.hash} AND u.active
      AND u.role='SUPER_ADMIN' AND u.organization_id=${context.organizationId}
      AND (${notAfter}::timestamptz IS NULL OR a.updated_at<=${notAfter}::timestamptz)
    ${write ? tx`FOR NO KEY UPDATE OF a FOR SHARE OF u` : tx`FOR SHARE OF a,u`}
  ) SELECT * FROM locked WHERE expires_at>clock_timestamp()`;
  return approval ?? null;
}

export async function reserveRuntimeInference(tx: postgres.TransactionSql, runtime: AIRuntime | null, context: EffectiveCampaignContext,
  capability: InferenceCapability, profile: RuntimeProfile, operationId: string, notAfter: string | Date | null = null) {
  const approval = await currentRuntimeApproval(tx, runtime, context, capability, notAfter, true);
  if (!approval) throw new HttpError(409,'AI_LIVE_DATA_TRANSFER_DISABLED');
  const pause = runtimePause(context, capability);
  if (pause) throw new HttpError(409, pause);
  const prior = (await tx`SELECT state FROM ai_runtime_inference_attempt WHERE operation_id=${operationId}`)[0];
  if (prior) throw new HttpError(409,'AI_RUNTIME_ATTEMPT_ALREADY_RECORDED');
  await tx`UPDATE ai_runtime_inference_attempt SET state='UNKNOWN' WHERE campaign_id=${context.campaignId}
    AND capability=${capability} AND state='PREPARED' AND created_at<=clock_timestamp()-interval '90 seconds'`;
  const [usage] = await tx`SELECT count(*)::integer AS requests,COALESCE(sum(output_tokens),0)::integer AS tokens,
    count(*) FILTER(WHERE state='PREPARED')::integer AS in_flight
    FROM ai_runtime_inference_attempt WHERE campaign_id=${context.campaignId} AND capability=${capability}
      AND created_at>clock_timestamp()-interval '1 hour'`;
  if (usage!.requests >= approval.requests_per_hour || usage!.in_flight >= approval.concurrency
    || usage!.tokens + profile.max_output_tokens > approval.tokens_per_hour)
    throw new HttpError(429,'AI_RUNTIME_BUDGET_REACHED');
  await tx`INSERT INTO ai_runtime_inference_attempt(operation_id,campaign_id,capability,approval_version,profile_id,output_tokens)
    VALUES(${operationId},${context.campaignId},${capability},${approval.version},${profile.id},${profile.max_output_tokens})`;
  return approval.version;
}

export async function finishRuntimeInference(tx: postgres.TransactionSql, operationId: string, state: 'COMPLETED' | 'REJECTED' | 'UNKNOWN') {
  const [attempt] = await tx`UPDATE ai_runtime_inference_attempt SET state=${state}
    WHERE operation_id=${operationId} AND state='PREPARED' AND created_at>clock_timestamp()-interval '90 seconds' RETURNING operation_id`;
  return !!attempt;
}

export async function expireRuntimeInference(db:Database) {
  return db`WITH expired AS (
    SELECT operation_id FROM ai_runtime_inference_attempt
    WHERE state='PREPARED' AND created_at<=clock_timestamp()-interval '90 seconds'
    ORDER BY created_at,operation_id LIMIT 50 FOR UPDATE SKIP LOCKED
  )
  UPDATE ai_runtime_inference_attempt a SET state='UNKNOWN' FROM expired e
  WHERE a.operation_id=e.operation_id AND a.state='PREPARED'`;
}

export async function approvedCustomerAction(tx:postgres.TransactionSql, runtime:AIRuntime|null|undefined, proposalId:string, dispatch=false) {
  const [proposal]=await tx`SELECT p.organization_id,p.branch_id,p.campaign_id,p.created_at::text AS admitted_at,
    a.approval_version,a.state FROM ai_customer_proposal p LEFT JOIN ai_runtime_inference_attempt a
    ON a.operation_id=p.id AND a.capability='CUSTOMER_INFERENCE' WHERE p.id=${proposalId}`;
  if (!proposal)return false;
  if (runtime===undefined && proposal.approval_version==null && process.env.NODE_ENV!=='production') return true;
  if (!runtime || proposal.state!=='COMPLETED') return false;
  const context=await scopedRuntimeContext(tx,proposal.organization_id,proposal.branch_id,proposal.campaign_id);
  if (!context || (await currentRuntimeApproval(tx,runtime,context,'CUSTOMER_INFERENCE',proposal.admitted_at))?.version!==proposal.approval_version) return false;
  return !dispatch || !!await currentRuntimeApproval(tx,runtime,context,'CUSTOMER_DISPATCH',proposal.admitted_at);
}

export function managedInferenceInput(input: AIInferenceInput) {
  if (Buffer.byteLength(JSON.stringify(input.data)) > 64 * 1024) throw new HttpError(409, 'AI_RUNTIME_INPUT_LIMIT');
  return input;
}

export function runtimeOutcome(error: unknown): 'REJECTED' | 'UNKNOWN' {
  return error instanceof HttpError || error instanceof AIInferenceError && error.code !== 'AI_PROVIDER_UNAVAILABLE' ? 'REJECTED' : 'UNKNOWN';
}

// A provider refusal belongs to the exact credential revision used outside the transaction.
// The status transition drives the same operational notification as an unsuccessful manual probe.
// Exhausted credit or a spending limit is handled the same way: every further call would fail until someone acts at the
// provider, so the connection stops once, says why, and works again after a successful connection test.
export async function recordInferenceConnectionFailure(tx:postgres.TransactionSql,failure:unknown,
  profile:Pick<RuntimeProfile,'connection_id'|'connection_version'>|{connectionId:string;connectionVersion:number}) {
  const id='connectionId' in profile?profile.connectionId:profile.connection_id;
  const version='connectionVersion' in profile?profile.connectionVersion:profile.connection_version;
  const code=(failure as {code?:string}|null)?.code;
  if(code!=='AI_AUTH_FAILED' && code!=='AI_PROVIDER_QUOTA_EXHAUSTED')return;
  await tx`UPDATE integration_connection SET status=${code==='AI_AUTH_FAILED'?'AUTH_EXPIRED':'ERROR'},last_error_code=${code},
    last_failure_at=clock_timestamp(),capabilities='{}'
    WHERE kind='AI' AND id=${id} AND version=${version} AND status='CONNECTED'`;
}
