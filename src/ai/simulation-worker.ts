import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { openSecret } from '../credentials.js';
import { effectiveCampaignContext } from './effective-context.js';
import { AIInferenceError,type AIInferenceRegistry } from './inference-provider.js';
import { assertAIReadTestTransport } from './read-transport.js';
import { trustedCopilotSnapshot,type CopilotContext } from './copilot-context.js';
import { copilotProviderInput,copilotSafeReferences } from './copilot-summary.js';
import { copilotExplanation,copilotExplanationPurpose,customerIntentReferences,type CopilotIntent } from './copilot-explanation.js';
import { HttpError,type Principal } from '../security.js';
import { effectiveConfigHash } from './operational-config.js';
import { simulationProviderInput,simulationResult,type SimulationReference,type SimulationProposal } from './simulation.js';
import { recordInferenceAuthenticationFailure,configuredAIRuntime,currentRuntimeApproval,finishRuntimeInference,managedInferenceInput,reserveRuntimeInference,runtimeOutcome,
  type AIRuntime,type RuntimeProfile } from './runtime-authorization.js';
type ReadWorkerOptions={ adapters?:AIInferenceRegistry;runtime?:AIRuntime|null;leaseSeconds?:number;retryDelaySeconds?:number };
export const processOneAISimulation=(db:Database,options:ReadWorkerOptions={})=>processOneAIReadExecution(db,'CAMPAIGN_SIMULATION',options);
export const processOneAICopilotSummary=(db:Database,options:ReadWorkerOptions={})=>processOneAIReadExecution(db,'COPILOT_SUMMARY',options);
async function processOneAIReadExecution(db:Database,kind:'CAMPAIGN_SIMULATION'|'COPILOT_SUMMARY',options:ReadWorkerOptions):Promise<boolean> {
  const transportAllowed=await assertAIReadTestTransport(db,options.adapters);
  const runtime=transportAllowed ? null : options.runtime===undefined ? await configuredAIRuntime(db) : options.runtime;
  const capability=kind==='COPILOT_SUMMARY' ? 'COPILOT' : 'SIMULATION';
  const lease=options.leaseSeconds ?? 60,delay=options.retryDelaySeconds;
  if(!Number.isFinite(lease) || lease<0.1 || lease>120 || delay!=null && (!Number.isFinite(delay) || delay<0 || delay>300))throw new Error('AI_SIMULATION_WORKER_CONFIG_INVALID');
  const token=randomUUID(),row=await db.begin(async(tx)=> {
    const s=(await tx`SELECT * FROM ai_campaign_simulation WHERE kind=${kind} AND ((state='QUEUED' AND available_at<=clock_timestamp()) OR (state='RUNNING' AND lease_until<=clock_timestamp())) ORDER BY available_at,id FOR UPDATE SKIP LOCKED LIMIT 1`)[0];
    if(!s)return null;
    if(s.attempt_count>=5){ await tx`UPDATE ai_campaign_simulation SET state='FAILED',error_code='AI_RETRY_EXHAUSTED',lease_token=NULL,lease_until=NULL,completed_lease_token=lease_token,version=version+1 WHERE id=${s.id}`;return { exhausted:true }; }
    return (await tx`UPDATE ai_campaign_simulation SET state='RUNNING',attempt_count=attempt_count+1,lease_token=${token},lease_until=clock_timestamp()+(${lease}*interval '1 second'),completed_lease_token=NULL,error_code=NULL,version=version+1 WHERE id=${s.id} RETURNING *,created_at::text AS approval_horizon`)[0]!;
  });if(!row)return false;if(row.exhausted)return true;
  const explain=kind==='COPILOT_SUMMARY' && row.context.copilotTask==='EXPLAIN';
  const authorize=async(tx:postgres.TransactionSql)=> {
    if(kind==='COPILOT_SUMMARY') {
      const invoker=row.context.invoker as { role:Principal['role'];branchId:string|null };
      let snapshot;try { snapshot=await trustedCopilotSnapshot(tx,{ id:row.actor_id,organizationId:row.organization_id,role:invoker.role,branchId:invoker.branchId,name:'',email:'' },row.conversation_id,row.session_id,explain); }
      catch(e){ if(e instanceof HttpError)return null;throw e; }
      if(effectiveConfigHash(snapshot.context)!==effectiveConfigHash(row.context) || !(await tx`SELECT ai_simulation_current(s) AS current FROM ai_campaign_simulation s WHERE id=${row.id}`)[0]?.current)return null;
      return (await tx`SELECT 1 FROM ai_campaign_simulation WHERE id=${row.id} AND state='RUNNING' AND lease_token=${token} AND lease_until>clock_timestamp() FOR SHARE`)[0] ? snapshot.context : null;
    }
    const initial=(await tx`SELECT branch_id FROM campaign WHERE id=${row.campaign_id}`)[0];if(!initial)return null;
    const b=(await tx`SELECT * FROM branch WHERE id=${initial.branch_id} FOR SHARE`)[0]!,c=(await tx`SELECT * FROM campaign WHERE id=${row.campaign_id} FOR SHARE`)[0]!;
    if(!(await tx`SELECT ai_simulation_current(s) AS current FROM ai_campaign_simulation s WHERE id=${row.id}`)[0]?.current)return null;
    const current=await effectiveCampaignContext(tx,row.organization_id,c,b);if(current.hash!==row.context.hash || effectiveConfigHash(current)!==effectiveConfigHash(row.context))return null;
    const held=(await tx`SELECT 1 FROM ai_campaign_simulation WHERE id=${row.id} AND state='RUNNING' AND lease_token=${token} AND lease_until>clock_timestamp() FOR SHARE`)[0];return held ? current : null;
  };
  let result:ReturnType<typeof simulationResult>|null=null,intent:CopilotIntent|null=null,failure:AIInferenceError|null=null,blocked=false;
  let invokedProfile:Parameters<typeof recordInferenceAuthenticationFailure>[1]|null=null;
  let approvalVersion:number|null=null,outcome:'COMPLETED'|'REJECTED'|'UNKNOWN'='COMPLETED';
  const configuration=(current:Awaited<ReturnType<typeof authorize>>) => kind==='COPILOT_SUMMARY'
    ? (current as CopilotContext).campaignContext : current as Awaited<ReturnType<typeof effectiveCampaignContext>>;
  try {
    const input=await db.begin(async(tx)=> {
      const current=await authorize(tx);if(!current)return null;
      if(!transportAllowed && !runtime)throw new AIInferenceError('AI_LIVE_DATA_TRANSFER_DISABLED');
      const config=configuration(current);
      const profile=config.profiles[kind==='COPILOT_SUMMARY' ? 'SUMMARIZATION' : 'CONVERSATION'] as RuntimeProfile;
      const version=transportAllowed?null:await reserveRuntimeInference(tx,runtime,config,capability,profile,row.id,row.approval_horizon);
      const secret=(await tx`SELECT ciphertext,nonce,auth_tag,key_version FROM connection_secret WHERE connection_id=${profile.connection_id} FOR SHARE`)[0];
      if(!secret)throw new AIInferenceError('AI_AUTH_FAILED');let credential:string;
      try { credential=openSecret(profile.connection_id,{ ciphertext:secret.ciphertext,nonce:secret.nonce,authTag:secret.auth_tag,keyVersion:secret.key_version }); }catch { throw new AIInferenceError('AI_AUTH_FAILED'); }
      return { current,profile,credential,version };
    });
    if(!input)blocked=true;
    else {
      approvalVersion=input.version;
      invokedProfile=input.profile;
      const adapter=(options.adapters??runtime?.adapters)?.[input.profile.provider],refs=row.references_json as SimulationReference[];
      const providerInput={ credential:input.credential,model:input.profile.model_id,maxOutputTokens:input.profile.max_output_tokens };
      const shape=(data:unknown)=>approvalVersion===null?{...providerInput,data}:managedInferenceInput({...providerInput,data});
      if (explain) {
        if (!adapter?.explain) throw new AIInferenceError('AI_MODEL_UNSUPPORTED');
        const allowed=customerIntentReferences(refs);
        const proposed=allowed.length ? await adapter.explain(shape({purpose:copilotExplanationPurpose,references:allowed,
          language:(input.current as CopilotContext).campaignContext.effective.language})) : {intent:'UNKNOWN',referenceIds:[]};
        try { ({intent,result}=copilotExplanation(proposed,allowed)); } catch { throw new AIInferenceError('AI_RESPONSE_INVALID'); }
      } else {
        const execute=kind==='COPILOT_SUMMARY' ? adapter?.summarize : adapter?.simulate;if(!execute)throw new AIInferenceError('AI_MODEL_UNSUPPORTED');
        const allowed=kind==='COPILOT_SUMMARY' ? copilotSafeReferences(refs) : refs;
        const data=kind==='COPILOT_SUMMARY' ? copilotProviderInput(input.current as CopilotContext,refs) : simulationProviderInput(input.current as Awaited<ReturnType<typeof effectiveCampaignContext>>,row.question,refs);
        const proposed=await execute(shape(data));
        try { result=simulationResult(proposed as SimulationProposal,allowed); }catch { throw new AIInferenceError('AI_RESPONSE_INVALID'); }
      }
    }
  }catch(e){
    outcome=runtimeOutcome(e);
    if(e instanceof HttpError && e.statusCode===409) blocked=true;
    else failure=e instanceof AIInferenceError ? e : new AIInferenceError(e instanceof HttpError && e.statusCode===429?'AI_RATE_LIMITED':'AI_PROVIDER_UNAVAILABLE',true);
  }
  await db.begin(async(tx)=> {
    // Validate dependencies before the job lock, following the Campaign/current configuration lock order.
    const context=blocked ? null : await authorize(tx);
    if(!context)blocked=true;
    const held=(await tx`SELECT * FROM ai_campaign_simulation WHERE id=${row.id} FOR UPDATE`)[0];
    if(held?.state!=='RUNNING' || held.lease_token!==token || !(await tx`SELECT ${held.lease_until}::timestamptz>clock_timestamp() AS valid`)[0]!.valid)return;
    if(approvalVersion!==null) {
      if(context && (await currentRuntimeApproval(tx,runtime,configuration(context),capability,row.approval_horizon))?.version!==approvalVersion)blocked=true;
      if(!await finishRuntimeInference(tx,row.id,blocked && outcome==='COMPLETED'?'REJECTED':outcome))blocked=true;
    }
    const retry=!blocked && failure?.retryable && approvalVersion===null && held.attempt_count<5;
    const state=blocked || failure?.code==='AI_LIVE_DATA_TRANSFER_DISABLED' ? 'BLOCKED' : failure ? retry ? 'QUEUED' : 'FAILED' : 'COMPLETED';
    await tx`UPDATE ai_campaign_simulation SET state=${state},result=${state==='COMPLETED' ? tx.json(result!) : null},copilot_intent=${state==='COMPLETED'?intent:null},
      error_code=${blocked ? 'AI_SIMULATION_CONTEXT_REVOKED_OR_CHANGED' : failure?.code ?? null},
      completed_lease_token=${token},lease_token=NULL,lease_until=NULL,available_at=clock_timestamp()+(${delay ?? Math.min(300,2**held.attempt_count)}*interval '1 second'),version=version+1 WHERE id=${row.id}`;
    if(invokedProfile && failure?.code==='AI_AUTH_FAILED')await recordInferenceAuthenticationFailure(tx,invokedProfile);
  });
  return true;
}
