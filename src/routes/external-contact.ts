import type { FastifyInstance, FastifyRequest } from 'fastify';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { currentPaymentSession } from '../payments/access.js';
import { recheckedOnHumanSend } from '../messaging/attention.js';
import { HttpError, principalFromRequest, requireRole, type Principal } from '../security.js';

type Channel='WHATSAPP'|'PHONE';
type Outcome='REACHED'|'NO_REPLY'|'CALLBACK'|'NOT_CONTACTED';
type ScopedLead={id:string;branch_id:string;contact_id:string|null;lifecycle:string};
type Access=(tx:postgres.TransactionSql,actor:Principal,id:string)=>Promise<ScopedLead>;
const uuid={type:'string',format:'uuid'} as const;
const params={type:'object',additionalProperties:false,required:['id'],properties:{id:uuid}} as const;

export async function assertExternalContactFinished(tx:postgres.TransactionSql,leadId:string){
  if((await tx`SELECT 1 FROM external_contact_attempt WHERE lead_id=${leadId} AND completed_at IS NULL`).length)
    throw new HttpError(409,'EXTERNAL_CONTACT_OUTCOME_REQUIRED');
}

export function registerExternalContactRoutes(app:FastifyInstance,db:Database,access:Access){
  async function policy(tx:postgres.TransactionSql,organizationId:string){
    const [row]=await tx`SELECT whatsapp_allowed AS whatsapp,phone_allowed AS phone,version
      FROM organization_external_contact_policy WHERE organization_id=${organizationId} FOR SHARE`;
    return row??{whatsapp:false,phone:false,version:0};
  }
  async function authorize(tx:postgres.TransactionSql,request:FastifyRequest,actor:Principal,id:string){
    const lead=await access(tx,actor,id);
    const [conversation]=await tx`SELECT id,state,controller_type,controller_user_id,participant_ref,needs_attention_reason
      FROM operational_conversation WHERE id=${id} AND lead_id=${lead.id} FOR UPDATE`;
    if(!conversation||!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'CONVERSATION_ACCESS_REVOKED');
    return {lead,conversation};
  }
  const settings='/api/governance/external-contact';
  app.get(settings,async request=>{
    const actor=await principalFromRequest(request,db);
    requireRole(actor,'SUPER_ADMIN');
    return db.begin(async tx=>{
      if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'GOVERNANCE_ACCESS_REVOKED');
      return policy(tx,actor.organizationId);
    });
  });
  app.put<{Body:{whatsapp:boolean;phone:boolean;version:number}}>(settings,{schema:{body:{type:'object',additionalProperties:false,
    required:['whatsapp','phone','version'],properties:{whatsapp:{type:'boolean'},phone:{type:'boolean'},version:{type:'integer',minimum:0}},
  }}},async request=>{
    const actor=await principalFromRequest(request,db);
    requireRole(actor,'SUPER_ADMIN');
    const {whatsapp,phone,version}=request.body;
    return db.begin(async tx=>{
      await tx`SELECT id FROM organization WHERE id=${actor.organizationId} FOR UPDATE`;
      if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'GOVERNANCE_ACCESS_REVOKED');
      const current=await policy(tx,actor.organizationId);
      if(current.version!==version)throw new HttpError(409,'EXTERNAL_CONTACT_POLICY_CHANGED');
      const [saved]=await tx`INSERT INTO organization_external_contact_policy(organization_id,whatsapp_allowed,phone_allowed,version,updated_by)
        VALUES(${actor.organizationId},${whatsapp},${phone},1,${actor.id}) ON CONFLICT(organization_id) DO UPDATE SET
        whatsapp_allowed=excluded.whatsapp_allowed,phone_allowed=excluded.phone_allowed,
        version=organization_external_contact_policy.version+1,updated_by=excluded.updated_by,updated_at=now()
        RETURNING whatsapp_allowed AS whatsapp,phone_allowed AS phone,version`;
      await tx`INSERT INTO audit_log(organization_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${actor.id},'EXTERNAL_CONTACT_POLICY_CHANGED','ORGANIZATION',${actor.organizationId},
        ${tx.json({whatsapp,phone,version:saved!.version})})`;
      return saved;
    });
  });
  const path='/api/conversations/:id/external-contact';
  app.get<{Params:{id:string}}>(path,{schema:{params}},async request=>{
    const actor=await principalFromRequest(request,db);
    return db.begin(async tx=>{
      const {lead,conversation}=await authorize(tx,request,actor,request.params.id);
      const [pending]=await tx`SELECT id,channel,conversation_id AS "conversationId" FROM external_contact_attempt
        WHERE lead_id=${lead.id} AND completed_at IS NULL`;
      return {policy:await policy(tx,actor.organizationId),pending:pending??null,
        canStart:lead.lifecycle==='OPEN'&&conversation.state==='HUMAN_ACTIVE'&&conversation.controller_user_id===actor.id,
        canFinish:actor.role!=='AGENT'||conversation.controller_user_id===actor.id};
    });
  });
  app.post<{Params:{id:string};Body:{requestId:string;channel:Channel;phoneConsentSource?:string}}>(path,{
    schema:{params,body:{type:'object',additionalProperties:false,required:['requestId','channel'],properties:{
      requestId:uuid,channel:{enum:['WHATSAPP','PHONE']},phoneConsentSource:{type:'string',minLength:3,maxLength:500},
    }}},
  },async(request,reply)=>{
    const actor=await principalFromRequest(request,db);
    const {requestId,channel}=request.body;
    const source=request.body.phoneConsentSource?.trim()??'';
    if(channel==='PHONE'?(source.length<3):Boolean(source))throw new HttpError(400,'EXTERNAL_CONTACT_CONSENT_SOURCE_INVALID');
    reply.header('Cache-Control','private, no-store');
    return db.begin(async tx=>{
      const {lead,conversation}=await authorize(tx,request,actor,request.params.id);
      const settings=await policy(tx,actor.organizationId);
      if(!(channel==='WHATSAPP'?settings.whatsapp:settings.phone))throw new HttpError(403,'EXTERNAL_CONTACT_DISABLED');
      if(lead.lifecycle!=='OPEN'||conversation.state!=='HUMAN_ACTIVE'||conversation.controller_type!=='HUMAN'||conversation.controller_user_id!==actor.id)
        throw new HttpError(409,'EXTERNAL_CONTACT_REQUIRES_HUMAN_CONTROL');
      // The number is compared with the customer record below, and this contact uses no platform template or sender.
      if(conversation.needs_attention_reason&&!recheckedOnHumanSend(conversation.needs_attention_reason))throw new HttpError(409,'EXTERNAL_CONTACT_REVIEW_REQUIRED');
      const [contact]=await tx`SELECT phone_normalized FROM contact WHERE id=${lead.contact_id}
        AND organization_id=${actor.organizationId} FOR SHARE`;
      const phone=String(contact?.phone_normalized??'');
      if(!/^\+[1-9]\d{7,14}$/.test(phone)||conversation.participant_ref!==phone)
        throw new HttpError(409,'EXTERNAL_CONTACT_PARTICIPANT_CHANGED');
      const consents=await tx`SELECT channel,status,do_not_contact FROM messaging_consent WHERE contact_id=${lead.contact_id} FOR SHARE`;
      if(consents.some(item=>item.do_not_contact||item.channel===channel&&item.status==='REVOKED')||
        channel==='WHATSAPP'&&!consents.some(item=>item.channel===channel&&item.status==='GRANTED'))
        throw new HttpError(409,'EXTERNAL_CONTACT_CONSENT_REQUIRED');
      if((await tx`SELECT 1 FROM outbound_send_attempt a JOIN conversation_message m ON m.id=a.message_id
        WHERE m.conversation_id=${conversation.id} AND m.author_type='AI' AND a.state='PREPARED' LIMIT 1`).length)
        throw new HttpError(409,'EXTERNAL_CONTACT_REVIEW_REQUIRED');
      const [prior]=await tx`SELECT id,channel,started_by FROM external_contact_attempt
        WHERE id=${requestId} AND lead_id=${lead.id} AND conversation_id=${conversation.id} AND completed_at IS NULL`;
      if(prior?.channel!==channel||prior.started_by!==actor.id){
        await assertExternalContactFinished(tx,lead.id);
        const inserted=await tx`INSERT INTO external_contact_attempt(id,lead_id,conversation_id,channel,started_by,phone_consent_source)
          VALUES(${requestId},${lead.id},${conversation.id},${channel},${actor.id},${source||null}) ON CONFLICT DO NOTHING RETURNING id`;
        if(!inserted.length)throw new HttpError(409,'EXTERNAL_CONTACT_ALREADY_RECORDED');
      }
      return {id:requestId,url:channel==='PHONE'?'tel:'+phone:'https://wa.me/'+phone.slice(1)};
    });
  });
  app.put<{Params:{id:string};Body:{attemptId:string;outcome:Outcome;note?:string}}>(path,{
    schema:{params,body:{type:'object',additionalProperties:false,required:['attemptId','outcome'],properties:{
      attemptId:uuid,outcome:{enum:['REACHED','NO_REPLY','CALLBACK','NOT_CONTACTED']},note:{type:'string',maxLength:1000},
    }}},
  },async request=>{
    const actor=await principalFromRequest(request,db);
    return db.begin(async tx=>{
      const {lead,conversation}=await authorize(tx,request,actor,request.params.id);
      if(actor.role==='AGENT'&&conversation.controller_user_id!==actor.id)throw new HttpError(403,'EXTERNAL_CONTACT_CONTROLLER_REQUIRED');
      const {attemptId,outcome,note}=request.body;
      const [record]=await tx`UPDATE external_contact_attempt SET completed_by=${actor.id},completed_at=now(),outcome=${outcome},note=${note?.trim()||null}
        WHERE id=${attemptId} AND lead_id=${lead.id} AND conversation_id=${conversation.id} AND completed_at IS NULL RETURNING channel`;
      if(!record)throw new HttpError(409,'EXTERNAL_CONTACT_ALREADY_RECORDED');
      const detail={attemptId,conversationId:conversation.id,channel:record.channel,outcome,note:note?.trim()||null};
      await tx`INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail)
        VALUES(${lead.id},${actor.id},'EXTERNAL_CONTACT_RECORDED',${tx.json(detail)})`;
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${lead.branch_id},${actor.id},'EXTERNAL_CONTACT_RECORDED','LEAD',${lead.id},
          ${tx.json({attemptId,channel:record.channel,outcome})})`;
      return {ok:true};
    });
  });
}
