import type postgres from 'postgres';
import type { Database } from '../db.js';
import { HttpError } from '../security.js';
import { AIInferenceError, aiInferenceAdapters, type AIInferenceInput, type AIInferenceRegistry } from './inference-provider.js';
import type { EffectiveCampaignContext } from './effective-context.js';

export const runtimeCapabilities = ['COPILOT','OPERATIONS','AUTOMATION','SIMULATION','CUSTOMER_INFERENCE','CUSTOMER_DISPATCH'] as const;
export type RuntimeCapability = typeof runtimeCapabilities[number];
type InferenceCapability = Exclude<RuntimeCapability, 'CUSTOMER_DISPATCH'>;
export type AIRuntime = { mode: 'SYNTHETIC' | 'LIVE'; adapters: AIInferenceRegistry };
export type RuntimeProfile = { id: string; connection_id: string; provider: string; model_id: string; max_output_tokens: number;
  profile_version: number; connection_version: number; available: boolean };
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

export function managedInferenceInput(input: AIInferenceInput) {
  if (Buffer.byteLength(JSON.stringify(input.data)) > 64 * 1024) throw new HttpError(409, 'AI_RUNTIME_INPUT_LIMIT');
  return input;
}

export function runtimeOutcome(error: unknown): 'REJECTED' | 'UNKNOWN' {
  return error instanceof HttpError || error instanceof AIInferenceError && error.code !== 'AI_PROVIDER_UNAVAILABLE' ? 'REJECTED' : 'UNKNOWN';
}
