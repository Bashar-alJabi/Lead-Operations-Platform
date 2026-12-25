import {initialCampaignIssues} from '../ai/initial-readiness.js';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { HttpError, lockCurrentSession, principalFromRequest, requireRole } from '../security.js';
import { knowledgeCampaign } from './ai-knowledge.js';
import { effectiveCampaignContext, type EffectiveCampaignContext } from '../ai/effective-context.js';
import { currentRuntimeApproval, runtimeCapabilities, runtimePause, runtimeProfile, type AIRuntime, type RuntimeCapability } from '../ai/runtime-authorization.js';
type Edit = { version: number; enabled: boolean; contextHash?: string; expiresAt?: string; requestsPerHour?: number;
  tokensPerHour?: number; concurrency?: number; reason: string };
const id = { type: 'string', format: 'uuid' } as const;
const callProfile = (context: EffectiveCampaignContext, capability: RuntimeCapability) =>
  runtimeProfile(context, capability) ?? (capability === 'AUTOMATION' ? runtimeProfile(context, capability, true) : null);
const params = { type: 'object', required: ['id'], properties: { id } } as const;

export function registerAIRuntimeRoutes(app: FastifyInstance, db: Database, runtime: AIRuntime | null) {
  const root = '/api/ai/campaigns/:id/runtime';
  app.get<{Params:{id:string}}>(root, {schema:{params}}, async (request, reply) => {
    const actor = await principalFromRequest(request, db);
    requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    reply.header('Cache-Control','private, no-store');
    return db.begin(async tx => {
      const { c } = await knowledgeCampaign(tx, actor, request.params.id, request);
      const [b] = await tx`SELECT * FROM branch WHERE id=${c.branch_id}`;
      const context = await effectiveCampaignContext(tx, actor.organizationId, c, b!);
      const rows = await tx`SELECT capability,version,enabled,mode,expires_at AS "expiresAt",context_hash AS "contextHash",
        requests_per_hour AS "requestsPerHour",tokens_per_hour AS "tokensPerHour",concurrency,reason,updated_at AS "updatedAt"
        FROM ai_runtime_approval WHERE campaign_id=${c.id}`;
      const items = [];
      for (const capability of runtimeCapabilities) {
        const row = rows.find(item => item.capability === capability);
        const current = row && await currentRuntimeApproval(tx, runtime, context, capability);
        items.push({ capability, version: 0, enabled:false, ...row, current: !!current,
          staleConfiguration: !!row?.enabled && row.contextHash !== context.hash,
          pausedReason: current ? runtimePause(context, capability) : null,
          outputTokensPerCall: callProfile(context, capability)?.max_output_tokens ?? null });
      }
      return { contextHash: context.hash, transport: runtime?.mode ?? 'OFF', canManage:actor.role==='SUPER_ADMIN', items };
    });
  });

  app.put<{Params:{id:string;capability:RuntimeCapability};Body:Edit}>(root+'/:capability',{schema:{
    params:{ type:'object',required:['id','capability'],properties:{id,capability:{enum:runtimeCapabilities}} },
    body:{ type:'object',additionalProperties:false,required:['version','enabled','reason'],properties:{
      version:{type:'integer',minimum:0,maximum:2147483646},enabled:{type:'boolean'},reason:{type:'string',minLength:3,maxLength:500},
      contextHash:{type:'string',pattern:'^[a-f0-9]{64}$'},expiresAt:{type:'string',format:'date-time'},
      requestsPerHour:{type:'integer',minimum:1,maximum:10000},tokensPerHour:{type:'integer',minimum:128,maximum:10000000},
      concurrency:{type:'integer',minimum:1,maximum:20},
    }},
  }}, async request => {
    const actor=await principalFromRequest(request,db),input=request.body,capability=request.params.capability;
    requireRole(actor,'SUPER_ADMIN');
    const reason=input.reason.trim();
    const tokensPerHour=capability==='CUSTOMER_DISPATCH'?32768:input.tokensPerHour;
    if (reason.length<3 || input.enabled && (!input.contextHash || !input.expiresAt ||
      !input.requestsPerHour || !tokensPerHour || !input.concurrency))
      throw new HttpError(400,'AI_RUNTIME_APPROVAL_INVALID');
    return db.begin(async tx => {
      const { c }=await knowledgeCampaign(tx,actor,request.params.id,request,input.enabled);
      const [b]=await tx`SELECT * FROM branch WHERE id=${c.branch_id}`;
      const context=await effectiveCampaignContext(tx,actor.organizationId,c,b!);
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'ai-runtime:'+c.id+':'+capability},0))`;
      const [prior]=await tx`SELECT version,mode FROM ai_runtime_approval WHERE campaign_id=${c.id} AND capability=${capability} FOR UPDATE`;
      const session=await lockCurrentSession(tx,actor,request);
      if(!session)throw new HttpError(403,'AI_RUNTIME_ACCESS_REVOKED');
      if ((prior?.version??0)!==input.version) throw new HttpError(409,'AI_RUNTIME_VERSION_CONFLICT');
      if (input.enabled) {
        if (context.hash!==input.contextHash) throw new HttpError(409,'AI_RUNTIME_CONTEXT_CHANGED');
        const p=callProfile(context,capability);
        if (!context.branchActive || !p || p.max_output_tokens>tokensPerHour! ||
          !(await tx`SELECT ${input.expiresAt!}::timestamptz>clock_timestamp() AS current`)[0]!.current ||
          capability==='SIMULATION' && !context.knowledge ||
          (capability==='CUSTOMER_INFERENCE'||capability==='CUSTOMER_DISPATCH') &&
           (c.status!=='ACTIVE'||!context.campaignAIEnabled||!context.knowledge||!context.effective.language||!context.messaging.newConversationSender||(await initialCampaignIssues(tx,c,context)).length>0))
          throw new HttpError(409,'AI_RUNTIME_PREREQUISITES_REQUIRED');
      }
      const mode=runtime?.mode ?? 'LIVE';
      const values=input.enabled ? {
        context_hash:context.hash,expires_at:input.expiresAt!,requests_per_hour:input.requestsPerHour!,
        tokens_per_hour:tokensPerHour!,concurrency:input.concurrency!,
      } : { context_hash:null,expires_at:null,requests_per_hour:null,tokens_per_hour:null,concurrency:null };
      const revision={...values,enabled:input.enabled,mode,actor_id:actor.id,session_id:session,reason,version:input.version+1};
      if (prior) await tx`UPDATE ai_runtime_approval SET ${tx(revision)} WHERE campaign_id=${c.id} AND capability=${capability}`;
      else await tx`INSERT INTO ai_runtime_approval ${tx({campaign_id:c.id,capability,...revision})}`;
      return { version:revision.version,mode,enabled:revision.enabled };
    });
  });
}
