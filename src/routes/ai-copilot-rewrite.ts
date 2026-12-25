import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { openSecret } from '../credentials.js';
import { HttpError, principalFromRequest } from '../security.js';
import { currentPaymentSession } from '../payments/access.js';
import { trustedCopilotSnapshot } from '../ai/copilot-context.js';
import { prepareCopilotRewrite, validateCopilotRewrite } from '../ai/copilot-rewrite.js';
import { AIInferenceError, type AIInferenceRegistry } from '../ai/inference-provider.js';
import { currentRuntimeApproval, recordInferenceConnectionFailure,finishRuntimeInference, managedInferenceInput, reserveRuntimeInference, runtimeOutcome,
  type AIRuntime, type RuntimeProfile } from '../ai/runtime-authorization.js';

export function registerAICopilotRewriteRoutes(app: FastifyInstance, db: Database, adapters?: AIInferenceRegistry, runtime: AIRuntime | null = null) {
  app.post<{Params:{id:string};Body:{draft:string}}>('/api/conversations/:id/copilot-rewrite', {
    bodyLimit:16384,config:{rateLimit:{max:12,timeWindow:'1 minute'}},
    schema:{params:{type:'object',additionalProperties:false,required:['id'],properties:{id:{type:'string',format:'uuid'}}},
      body:{type:'object',additionalProperties:false,required:['draft'],properties:{draft:{type:'string',minLength:1,maxLength:2000}}}},
  }, async (request,reply) => {
    const actor=await principalFromRequest(request,db),id=request.params.id,operationId=randomUUID();
    reply.header('Cache-Control','private, no-store');
    const current=async (tx:postgres.TransactionSql) => {
      const session=await currentPaymentSession(tx,actor,request);
      if (!session) throw new HttpError(403,'AI_COPILOT_ACCESS_REVOKED');
      const snapshot=await trustedCopilotSnapshot(tx,actor,id,session);
      if (snapshot.lead.lifecycle!=='OPEN' || snapshot.cv.controller_user_id!==actor.id) {
        throw new HttpError(409,'AI_COPILOT_DRAFT_CONTROLLER_REQUIRED');
      }
      return snapshot;
    };

    const input=await db.begin(async tx => {
      const snapshot=await current(tx);
      if (!adapters && !runtime) throw new HttpError(409,'AI_LIVE_DATA_TRANSFER_DISABLED');
      const draft=prepareCopilotRewrite(request.body.draft);
      const profile=snapshot.context.campaignContext.profiles.SUMMARIZATION as RuntimeProfile;
      const approvalVersion=adapters ? null : await reserveRuntimeInference(tx,runtime,snapshot.context.campaignContext,'COPILOT',profile,operationId);
      const rewrite=(adapters??runtime?.adapters)?.[profile.provider]?.rewrite;
      if (!rewrite) throw new HttpError(409,'AI_MODEL_UNSUPPORTED');
      const [secret]=await tx`SELECT ciphertext,nonce,auth_tag,key_version FROM connection_secret WHERE connection_id=${profile.connection_id} FOR SHARE`;
      if (!secret) throw new HttpError(409,'AI_AUTH_FAILED');
      let credential:string;
      try { credential=openSecret(profile.connection_id,{ciphertext:secret.ciphertext,nonce:secret.nonce,authTag:secret.auth_tag,keyVersion:secret.key_version}); }
      catch { throw new HttpError(409,'AI_AUTH_FAILED'); }
      const trace={operationId,leadId:snapshot.lead.id,campaignId:snapshot.c.id,profileId:profile.id};
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${snapshot.b.id},${actor.id},'AI_COPILOT_REWRITE_REQUESTED','CONVERSATION',${id},${tx.json(trace)})`;
      return {snapshot,draft,profile,credential,rewrite,trace,approvalVersion};
    });

    // Only the employee's masked draft crosses the adapter. The original and the result stay out of storage.
    let text:string|null=null, failure:HttpError|null=null;
    let outcome:'COMPLETED'|'REJECTED'|'UNKNOWN'='COMPLETED';
    try {
      const invocation={credential:input.credential,model:input.profile.model_id,maxOutputTokens:input.profile.max_output_tokens,reasoningEffort:input.profile.reasoning_effort,
        data:{draft:input.draft.masked}};
      const proposed=await input.rewrite(input.approvalVersion===null ? invocation : managedInferenceInput(invocation));
      try { text=validateCopilotRewrite(proposed,input.draft.literals); }
      catch { outcome='REJECTED';failure=new HttpError(502,'AI_RESPONSE_INVALID'); }
    } catch (error) {
      outcome=runtimeOutcome(error);
      failure=new HttpError(502,error instanceof AIInferenceError?error.code:'AI_PROVIDER_UNAVAILABLE');
    }

    const finalFailure=await db.begin(async tx => {
      let rejected=failure;
      try {
        const snapshot=await current(tx);
        if (snapshot.hash!==input.snapshot.hash) rejected=new HttpError(409,'AI_COPILOT_REWRITE_CONTEXT_CHANGED');
        if(input.approvalVersion!==null && (await currentRuntimeApproval(tx,runtime,snapshot.context.campaignContext,'COPILOT'))?.version!==input.approvalVersion)
          rejected=new HttpError(409,'AI_RUNTIME_APPROVAL_REVOKED');
      } catch (error) {
        if (!(error instanceof HttpError)) throw error;
        rejected=error;
      }
      if (input.approvalVersion!==null && !await finishRuntimeInference(tx,operationId,rejected && outcome==='COMPLETED'?'REJECTED':outcome))
        rejected=new HttpError(409,'AI_RUNTIME_ATTEMPT_EXPIRED');
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${input.snapshot.b.id},${actor.id},${rejected?'AI_COPILOT_REWRITE_UNAVAILABLE':'AI_COPILOT_REWRITE_COMPLETED'},
          'CONVERSATION',${id},${tx.json({...input.trace,errorCode:rejected?.code??null})})`;
      await recordInferenceConnectionFailure(tx,failure,input.profile);
      return rejected;
    });
    if (finalFailure) throw finalFailure;
    return {text,operationId};
  });
}
