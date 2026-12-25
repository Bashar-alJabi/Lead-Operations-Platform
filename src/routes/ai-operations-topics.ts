import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import type { FastifyRequest } from 'fastify';
import type { Database } from '../db.js';
import { openSecret } from '../credentials.js';
import { HttpError, lockCurrentSession, requireBranch, type Principal } from '../security.js';
import { leadPredicate, prepareLeadFilter, type LeadFilter } from '../lead-query.js';
import { AIInferenceError,type AIInferenceRegistry } from '../ai/inference-provider.js';
import { effectiveCampaignContext } from '../ai/effective-context.js';
import { effectiveConfigHash } from '../ai/operational-config.js';
import { groupOperationsTopics, operationsTopicEvidence, operationsTopicQuestion, type OperationsExcerpt } from '../ai/operations-topics.js';
import { currentRuntimeApproval,recordInferenceConnectionFailure,finishRuntimeInference,managedInferenceInput,reserveRuntimeInference,runtimeOutcome,
  type AIRuntime,type RuntimeProfile } from '../ai/runtime-authorization.js';

const sampleLimit=40;

export async function analyzeOperationsTopics(db:Database,actor:Principal,request:FastifyRequest,
  filters:Pick<LeadFilter,'branchId'|'campaignId'|'from'|'to'>,adapters?:AIInferenceRegistry,runtime:AIRuntime|null=null) {
  if (!filters.campaignId) throw new HttpError(400,'OPERATIONS_CAMPAIGN_REQUIRED');
  const selectedBranch=filters.branchId??actor.branchId;
  if (selectedBranch) requireBranch(actor,selectedBranch);
  const operationId=randomUUID();
  const read=async (tx:postgres.TransactionSql) => {
    await tx`SET LOCAL statement_timeout='8s'`;
    await tx`SET LOCAL lock_timeout='750ms'`;
    if (!await lockCurrentSession(tx,actor,request)) throw new HttpError(403,'OPERATIONS_ACCESS_REVOKED');
    const prepared=await prepareLeadFilter(tx,actor,{...filters,branchId:selectedBranch??undefined});
    if (prepared.emptyScope) throw new HttpError(404,'CAMPAIGN_NOT_FOUND');
    const [branch]=await tx`SELECT b.* FROM branch b JOIN campaign c ON (c.branch_id,c.organization_id)=(b.id,b.organization_id)
      WHERE c.id=${filters.campaignId!} AND c.organization_id=${actor.organizationId}
        AND (${selectedBranch}::uuid IS NULL OR b.id=${selectedBranch}) FOR SHARE OF b`;
    if (!branch) throw new HttpError(404,'CAMPAIGN_NOT_FOUND');
    const [campaign]=await tx`SELECT * FROM campaign WHERE id=${filters.campaignId!} AND branch_id=${branch.id}
      AND organization_id=${actor.organizationId} FOR SHARE`;
    if (!campaign) throw new HttpError(404,'CAMPAIGN_NOT_FOUND');
    const query={branchId:branch.id as string,campaignId:campaign.id as string,from:filters.from,to:filters.to};
    if (!adapters && !runtime) throw new HttpError(409,'AI_LIVE_DATA_TRANSFER_DISABLED');
    const rows=await tx<OperationsExcerpt[]>`SELECT m.id,btrim(m.body) AS text,l.id AS "leadId",c.name AS "contactName"
      FROM lead l LEFT JOIN contact c ON c.id=l.contact_id JOIN operational_conversation cv ON cv.lead_id=l.id
      JOIN conversation_message m ON m.conversation_id=cv.id
      WHERE ${leadPredicate(tx,actor,query,prepared)} AND m.direction='INBOUND' AND m.author_type='CUSTOMER'
        AND m.message_kind='TEXT' AND m.received_at IS NOT NULL AND length(btrim(m.body)) BETWEEN 1 AND 1600
      ORDER BY m.received_at DESC,m.id DESC LIMIT ${sampleLimit+1}`;
    const sample=operationsTopicEvidence(rows.slice(0,sampleLimit));
    const context=sample.length||runtime?await effectiveCampaignContext(tx,actor.organizationId,campaign,branch):null;
    const inspected=Math.min(rows.length,sampleLimit),more=rows.length>sampleLimit;
    const hash=effectiveConfigHash({query,sample,context:context?.hash,inspected,more});
    return {branch,campaign,sample,hash,context,inspected,more};
  };

  const baseline=await db.begin(async tx => {
    const snapshot=await read(tx);
    let input=null;
    if (snapshot.sample.length) {
      const profile=snapshot.context?.profiles.ANALYSIS as RuntimeProfile|null;
      if (!profile?.available) throw new HttpError(409,'AI_ANALYSIS_PROFILE_REQUIRED');
      const approvalVersion=adapters?null:await reserveRuntimeInference(tx,runtime,snapshot.context!,'OPERATIONS',profile,operationId);
      const analyze=(adapters??runtime?.adapters)?.[profile.provider]?.analyzeTopics;
      if (!analyze) throw new HttpError(409,'AI_MODEL_UNSUPPORTED');
      const [secret]=await tx`SELECT ciphertext,nonce,auth_tag,key_version FROM connection_secret WHERE connection_id=${profile.connection_id} FOR SHARE`;
      if (!secret) throw new HttpError(409,'AI_AUTH_FAILED');
      let credential:string;
      try { credential=openSecret(profile.connection_id,{ciphertext:secret.ciphertext,nonce:secret.nonce,authTag:secret.auth_tag,keyVersion:secret.key_version}); }
      catch { throw new HttpError(409,'AI_AUTH_FAILED'); }
      input={analyze,credential,profile,approvalVersion};
    } else if(!adapters && !await currentRuntimeApproval(tx,runtime,snapshot.context!,'OPERATIONS'))
      throw new HttpError(409,'AI_LIVE_DATA_TRANSFER_DISABLED');
    const trace={operationId,campaignId:snapshot.campaign.id,profileId:input?.profile.id??null,sampleSize:snapshot.sample.length};
    await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
      VALUES(${actor.organizationId},${snapshot.branch.id},${actor.id},'AI_OPERATIONS_TOPICS_REQUESTED','CAMPAIGN',${snapshot.campaign.id},${tx.json(trace)})`;
    return {snapshot,input,trace};
  });

  let topics:ReturnType<typeof groupOperationsTopics>=[],failure:HttpError|null=null;
  let outcome:'COMPLETED'|'REJECTED'|'UNKNOWN'='COMPLETED';
  if (baseline.input) {
    try {
      const {analyze,credential,profile}=baseline.input;
      const invocation={credential,model:profile.model_id,maxOutputTokens:profile.max_output_tokens,reasoningEffort:profile.reasoning_effort,
        data:{references:baseline.snapshot.sample.map(({id,text})=>({id,text}))}};
      const raw=await analyze(baseline.input.approvalVersion===null?invocation:managedInferenceInput(invocation));
      try { topics=groupOperationsTopics(raw,baseline.snapshot.sample); }
      catch { outcome='REJECTED';failure=new HttpError(502,'AI_RESPONSE_INVALID'); }
    } catch (error) { outcome=runtimeOutcome(error);failure=new HttpError(502,error instanceof AIInferenceError?error.code:'AI_PROVIDER_UNAVAILABLE'); }
  }

  const rejected=await db.begin(async tx=>{
    let err=failure;
    try {
      const snapshot=await read(tx);
      if(snapshot.hash!==baseline.snapshot.hash)err=new HttpError(409,'OPERATIONS_TOPIC_CONTEXT_CHANGED');
      if(baseline.input?.approvalVersion!=null &&
        (await currentRuntimeApproval(tx,runtime,snapshot.context!,'OPERATIONS'))?.version!==baseline.input.approvalVersion)
        err=new HttpError(409,'AI_RUNTIME_APPROVAL_REVOKED');
    }
    catch(error){ if (!(error instanceof HttpError)) throw error;err=error; }
    if(baseline.input?.approvalVersion!=null && !await finishRuntimeInference(tx,operationId,err && outcome==='COMPLETED'?'REJECTED':outcome))
      err=new HttpError(409,'AI_RUNTIME_ATTEMPT_EXPIRED');
    await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
      VALUES(${actor.organizationId},${baseline.snapshot.branch.id},${actor.id},${err?'AI_OPERATIONS_TOPICS_UNAVAILABLE':'AI_OPERATIONS_TOPICS_COMPLETED'},
        'CAMPAIGN',${baseline.snapshot.campaign.id},${tx.json({...baseline.trace,errorCode:err?.code??null})})`;
    if(baseline.input)await recordInferenceConnectionFailure(tx,failure,baseline.input.profile);
    return err;
  });
  if (rejected) throw rejected;
  return {key:operationsTopicQuestion.key,source:'CONVERSATION_ANALYSIS',topics,inspected:baseline.snapshot.inspected,
    analyzed:baseline.snapshot.sample.length,limited:baseline.snapshot.more};
}
