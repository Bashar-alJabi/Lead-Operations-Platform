import type { FastifyRequest } from 'fastify';
import type { Database } from '../db.js';
import { currentLeadFieldScope,currentLeadFieldVisibility } from '../lead-query.js';
import { HttpError,lockCurrentSession,type Principal } from '../security.js';
import { readHumanQualificationState } from './human-qualification.js';
import { qualificationAnswerPresent } from './qualification.js';

export async function readOperationsMissingData(db:Database,actor:Principal,request:FastifyRequest,
  input:{leadId:string;branchId?:string;campaignId?:string}) {
  return db.begin(async tx=>{
    await tx`SET LOCAL statement_timeout='8s'`;
    await tx`SET LOCAL lock_timeout='750ms'`;
    const [branch]=await tx`SELECT b.id,b.active FROM branch b JOIN lead l ON l.branch_id=b.id
      WHERE l.id=${input.leadId} AND l.organization_id=${actor.organizationId}
      AND (${actor.role==='SUPER_ADMIN'} OR b.id=${actor.branchId}) FOR SHARE OF b`;
    if(!branch)throw new HttpError(404,'LEAD_NOT_FOUND');
    const [lead]=await tx`SELECT l.id,l.branch_id,l.campaign_id,l.lifecycle FROM lead l
      JOIN campaign c ON (c.id,c.branch_id,c.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
      WHERE l.id=${input.leadId} AND l.organization_id=${actor.organizationId} AND l.branch_id=${branch.id}
      AND (${actor.role!=='AGENT'} OR l.assigned_agent_id=${actor.id})
      AND (${input.branchId??null}::uuid IS NULL OR l.branch_id=${input.branchId??null})
      AND (${input.campaignId??null}::uuid IS NULL OR l.campaign_id=${input.campaignId??null}) FOR SHARE OF l,c`;
    if(!lead)throw new HttpError(404,'LEAD_NOT_FOUND');
    if(!await lockCurrentSession(tx,actor,request))throw new HttpError(403,'OPERATIONS_ACCESS_REVOKED');

    const [fields]=await tx`WITH required AS MATERIALIZED (
     SELECT fd.id,fd.label,cf.required_stage,cf.position,(${currentLeadFieldVisibility(tx,actor)}
       AND (${actor.role==='SUPER_ADMIN'} OR cf.show_in_details OR cf.show_in_table)) AS allowed
     FROM lead l JOIN campaign_field cf ON cf.campaign_id=l.campaign_id JOIN field_definition fd ON fd.id=cf.field_id
     WHERE l.id=${lead.id} AND ${currentLeadFieldScope(tx)} AND cf.required_stage<>'NONE' FOR SHARE OF fd,cf
    ), visible_missing AS (
     SELECT r.id,r.label,r.required_stage AS stage,r.position
     FROM required r LEFT JOIN lead_field_value v ON v.lead_id=${lead.id} AND v.field_id=r.id AND r.allowed
     WHERE r.allowed AND (v.value IS NULL OR v.value='null'::jsonb)
    ) SELECT EXISTS(SELECT 1 FROM required WHERE NOT allowed) AS restricted,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id,'label',label,'stage',stage) ORDER BY position,id)
        FROM visible_missing),'[]'::jsonb) AS missing`;
    const qualification=await readHumanQualificationState(tx,actor,{id:lead.id,campaign_id:lead.campaign_id},branch.active);
    const missingQuestions=qualification.enabled ? qualification.questions
      .filter(q=>q.required && !qualificationAnswerPresent(qualification.answers[q.id]))
      .map(q=>({id:q.id,label:q.field?.label??q.prompt})) : [];
    const missingFields=fields!.missing as {id:string;label:string;stage:'LEAD_CREATION'|'CLOSE'|'ENROLLMENT'}[];
    // Show each configured checkpoint with its current applicability. An open Lead still has a separate closing requirement.
    const [enrollment]=await tx`SELECT EXISTS(SELECT 1 FROM enrollment e JOIN analytics_payment_fact p ON p.id=e.payment_id
      WHERE e.lead_id=${lead.id} AND p.lead_id=${lead.id} AND p.state='CONFIRMED' AND p.mode='LIVE') AS confirmed`;
    const restricted=fields!.restricted || qualification.enabled && qualification.blockers.includes('QUALIFICATION_RESTRICTED');
    await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
      VALUES(${actor.organizationId},${lead.branch_id},${actor.id},'AI_OPERATIONS_FACTS_READ','LEAD',${lead.id},
        ${tx.json({question:'LEAD_MISSING_DATA',basis:'CURRENT_LEAD_FIELD_AND_QUALIFICATION_RULES'})})`;
    return {key:'LEAD_MISSING_DATA',source:'PLATFORM_LEAD',leadId:lead.id,lifecycle:lead.lifecycle,
      missingFields:missingFields.map(field=>({...field,applicableNow:field.stage==='LEAD_CREATION'
        || field.stage==='CLOSE' && lead.lifecycle==='CLOSED' || field.stage==='ENROLLMENT' && enrollment!.confirmed})),
      missingQuestions,restricted:Boolean(restricted)};
  });
}
