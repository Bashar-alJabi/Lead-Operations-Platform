import type postgres from 'postgres';
import type { Database } from '../db.js';
import { isolatedStep,notHeldBack } from '../worker-isolation.js';
import { HttpError } from '../security.js';
import type { PermissionAnswer } from '../messaging/consent.js';
import { resolveSourceContext,type BindingContext } from './bindings.js';
import { sourceCatalogHash,mappingTargetHash,sourceRuntimeTargets,previewSourceMapping,type MappingEntry,type MappingTarget,type SourceValue } from './field-mapping.js';
import { validateRetrievedLead } from './meta-lead.js';
import { SourceProviderError,type SourceQuestion } from './meta-provider.js';

// Only declared provider identifiers participate; legacy adgroup_id is never inferred to mean Ad Set.
export function sourceSubmissionData(connectionId:string,externalEventId:string,raw:Record<string,any>) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) throw new SourceProviderError('SOURCE_RESPONSE_INVALID');
  const context=raw.context;
  if (!context || typeof context.pageId!=='string' || !/^\d{1,30}$/.test(context.pageId)
    || typeof context.formId!=='string' || !/^\d{1,30}$/.test(context.formId) || context.leadId!==externalEventId)
    throw new SourceProviderError('SOURCE_RESPONSE_INVALID');
  const lead=validateRetrievedLead(raw.lead,{ leadId:externalEventId,formId:context.formId });
  const notification=raw.notification?.change?.value ?? {};
  for (const [key,expected] of [['page_id',context.pageId],['form_id',context.formId],['leadgen_id',externalEventId]])
    if (notification[key]!=null && notification[key]!==expected) throw new HttpError(409,'SOURCE_CONTEXT_CONFLICT');
  if (raw.notification?.pageId!=null && raw.notification.pageId!==context.pageId) throw new HttpError(409,'SOURCE_CONTEXT_CONFLICT');
  const refs:Record<string,string|null>={};
  for (const key of ['campaign_id','adset_id','ad_id']) {
    const first=lead.raw[key];const second=notification[key];
    if (second!=null && (typeof second!=='string' || !/^\d{1,30}$/.test(second))) throw new SourceProviderError('SOURCE_RESPONSE_INVALID');
    if (first!=null && second!=null && first!==second) throw new HttpError(409,'SOURCE_CONTEXT_CONFLICT');
    refs[key]=(first ?? second ?? null) as string|null;
  }
  return { pageId:context.pageId as string,values:lead.values,context:{ connectionId,formId:context.formId,
    externalCampaignId:refs.campaign_id!,externalAdSetId:refs.adset_id!,externalAdId:refs.ad_id! } satisfies BindingContext };
}
export type Evaluation={ state:'VALIDATED'|'NEEDS_ATTENTION';errorCode:string|null;codes:string[];resourceId:string|null;campaignId:string|null;
  branchId:string|null;bindingId:string|null;bindingVersion:number|null;mappingVersion:number|null;connectionVersion:number;resourceVersion:number|null;
  mappedFields:number;mappedContactFields:number;prepared?:{ contact:Partial<Record<'name'|'phone'|'email',string>>;fields:{ fieldId:string;value:unknown }[];permissions:PermissionAnswer[];campaign:Record<string,any> } };
type Failure=(code:string,codes?:string[])=>Evaluation;

async function mappedEvaluation(db:Database,submission:Record<string,any>,campaign:Record<string,any>,mapping:Record<string,any>,
  questions:SourceQuestion[],values:SourceValue[],result:Evaluation,fail:Failure):Promise<Evaluation> {
  const entries=mapping.entries as MappingEntry[];const ids=entries.filter((e)=>e.kind==='LEAD_FIELD').map((e)=>e.fieldId!);
  const targets=await sourceRuntimeTargets(db,submission.organization_id,campaign.id,ids,true);const byId=new Map(targets.map((t)=>[t.id,t]));
  if ((mapping.target_snapshot as MappingTarget[]).some((t)=>!byId.has(t.id) || mappingTargetHash(t)!==mappingTargetHash(byId.get(t.id)!)))
    return fail('SOURCE_MAPPING_TARGET_CHANGED');
  const required=await db`SELECT cf.field_id FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
    WHERE cf.campaign_id=${campaign.id} AND cf.active AND fd.active AND cf.required_stage='LEAD_CREATION' FOR SHARE OF cf,fd`;
  if (required.some((r)=>!ids.includes(r.field_id))) return fail('SOURCE_MAPPING_REQUIRED_FIELD_UNMAPPED');
  try {
    const preview=previewSourceMapping(entries,questions,targets,values,required.map((r)=>r.field_id as string));
    if (!preview.valid) return fail('SOURCE_MAPPING_VALUE_INVALID',preview.errors.map((e)=>e.code));
    result.mappedFields=preview.fields.length;result.mappedContactFields=Object.keys(preview.contact).length;
    return { ...result,state:'VALIDATED',errorCode:null,codes:preview.warnings,prepared:{ contact:preview.contact,fields:preview.fields,permissions:preview.permissions,campaign } };
  } catch (error) { if (error instanceof HttpError) return fail(error.code);throw error; }
}

async function evaluateGenericSource(db:Database,connection:Record<string,any>,submission:Record<string,any>,intake:boolean,
  result:Evaluation,fail:Failure):Promise<Evaluation> {
  const [receipt]=await db`SELECT r.resource_id,r.binding_id,p.resource_version,p.binding_version,p.mapping_version,p.connection_version,
    p.state,p.actor_user_id
    FROM generic_source_intake_receipt r JOIN source_processing p ON p.submission_id=r.submission_id
    WHERE r.submission_id=${submission.id} AND r.connection_id=${connection.id}`;
  if (!receipt) throw new HttpError(409,'GENERIC_SOURCE_INTAKE_RECEIPT_REQUIRED');
  Object.assign(result,{branchId:submission.branch_id,campaignId:submission.campaign_id,resourceId:receipt.resource_id,
    resourceVersion:receipt.resource_version,bindingId:receipt.binding_id,bindingVersion:receipt.binding_version,
    mappingVersion:receipt.mapping_version,connectionVersion:receipt.connection_version});
  if (intake) await db`SELECT id FROM branch WHERE id=${submission.branch_id} FOR NO KEY UPDATE`;
  const [campaign]=await db`SELECT c.*,b.active AS branch_active,b.timezone FROM campaign c JOIN branch b ON b.id=c.branch_id
    WHERE (c.id,c.branch_id,c.organization_id)=(${submission.campaign_id},${submission.branch_id},${submission.organization_id})
    FOR SHARE OF b FOR UPDATE OF c`;
  if (!campaign || campaign.source_kind!=='GENERIC_SOURCE') return fail('SOURCE_CAMPAIGN_KIND_MISMATCH');
  if (!campaign.branch_active) return fail('SOURCE_BRANCH_INACTIVE');
  if (campaign.status!=='ACTIVE') return fail('SOURCE_CAMPAIGN_INACTIVE');
  if (connection.status!=='CONNECTED') return fail('SOURCE_CONNECTION_NOT_AVAILABLE');
  const [context]=await db`SELECT * FROM generic_source_intake_context(${connection.id})
    WHERE campaign_id=${campaign.id} AND binding_id=${receipt.binding_id} AND resource_id=${receipt.resource_id}`;
  if (!context) return fail('SOURCE_WEBHOOK_INTAKE_NOT_READY');
  const changed=context.connection_version!==receipt.connection_version || context.schema_version!==receipt.resource_version
    || context.mapping_version!==receipt.mapping_version || context.binding_version!==receipt.binding_version;
  if (changed) {
    const approved = !intake && receipt.state==='PENDING' && receipt.actor_user_id && (await db`SELECT 1 FROM user_account u
      WHERE u.id=${receipt.actor_user_id} AND u.active AND u.organization_id=${submission.organization_id}
      AND (u.role='SUPER_ADMIN' OR (u.role='MANAGER' AND u.branch_id=${submission.branch_id})) FOR SHARE`).length;
    if (!approved) return fail('SOURCE_CONFIGURATION_CHANGED');
  }
  const [mapping]=await db`SELECT * FROM source_mapping_revision WHERE binding_id=${context.binding_id} AND version=${context.mapping_version}`;
  if (!mapping || !sourceCatalogHash(context.questions).equals(mapping.catalog_hash)) return fail('SOURCE_MAPPING_CATALOG_CHANGED');
  const values=submission.raw_payload.fields as SourceValue[];
  const schema=new Set((context.questions as SourceQuestion[]).map(question=>question.key));
  if (values.some(value=>!schema.has(value.key))) return fail('SOURCE_MAPPING_CATALOG_CHANGED');
  Object.assign(result,{resourceVersion:context.schema_version,bindingVersion:context.binding_version,
    mappingVersion:context.mapping_version,connectionVersion:context.connection_version});
  return mappedEvaluation(db,submission,campaign,mapping,context.questions,values,result,fail);
}

export async function evaluateSource(db:Database,connection:Record<string,any>,submission:Record<string,any>,intake=false):Promise<Evaluation> {
  const result:Evaluation={ state:'NEEDS_ATTENTION',errorCode:null,codes:[],resourceId:null,campaignId:null,branchId:null,bindingId:null,
    bindingVersion:null,mappingVersion:null,connectionVersion:connection.version,resourceVersion:null,mappedFields:0,mappedContactFields:0 };
  const fail=(code:string,codes=[code]):Evaluation=>({ ...result,errorCode:code,codes:[...new Set(codes)] });
  if (submission.source_kind==='GENERIC_SOURCE') return evaluateGenericSource(db,connection,submission,intake,result,fail);
  let source:ReturnType<typeof sourceSubmissionData>;
  try { source=sourceSubmissionData(connection.id,submission.external_event_id,submission.raw_payload); }
  catch (error) { if (error instanceof SourceProviderError || error instanceof HttpError) return fail(error.code);throw error; }
  const [form]=await db`SELECT f.*,p.external_id AS page_external_id,p.active AS page_active,p.connection_version AS page_connection_version
    FROM source_resource f JOIN source_resource p ON p.id=f.parent_id
    WHERE f.connection_id=${connection.id} AND f.resource_kind='FORM' AND f.external_id=${source.context.formId}`;
  if (!form || form.page_external_id!==source.pageId) return fail('SOURCE_FORM_NOT_FOUND');
  result.resourceId=form.id;result.resourceVersion=form.version;
  const bindings=await db`SELECT * FROM source_campaign_binding WHERE connection_id=${connection.id} AND resource_id=${form.id} AND active ORDER BY id`;
  const resolution=resolveSourceContext(bindings.map((b)=>({ id:b.id as string,version:b.version as number,campaign_id:b.campaign_id as string,
    connection_version:b.connection_version as number,connectionId:b.connection_id as string,formId:form.external_id as string,
    externalCampaignId:b.external_campaign_id as string|null,externalAdSetId:b.external_adset_id as string|null,externalAdId:b.external_ad_id as string|null })),source.context);
  if (resolution.state!=='RESOLVED') return fail(resolution.state==='UNMATCHED' ? 'SOURCE_BINDING_UNMATCHED' : 'SOURCE_BINDING_AMBIGUOUS');
  const binding=resolution.binding;result.bindingId=binding.id;result.bindingVersion=binding.version;result.campaignId=binding.campaign_id;
  // Intake also routes: acquire the branch serialization lock before the campaign, avoiding a SHARE→UPDATE upgrade.
  if (intake) await db`SELECT id FROM branch WHERE id=(SELECT branch_id FROM campaign WHERE id=${binding.campaign_id}) FOR NO KEY UPDATE`;
  const [campaign]=await db`SELECT c.*,b.active AS branch_active,b.timezone FROM campaign c JOIN branch b ON b.id=c.branch_id
    WHERE c.id=${binding.campaign_id} AND c.organization_id=${submission.organization_id} FOR SHARE OF b FOR UPDATE OF c`;
  if (!campaign) return fail('SOURCE_CAMPAIGN_NOT_FOUND');result.branchId=campaign.branch_id;
  if (campaign.source_kind!=='META') return fail('SOURCE_CAMPAIGN_KIND_MISMATCH');
  if (!campaign.branch_active) return fail('SOURCE_BRANCH_INACTIVE');
  if (connection.branch_id ? connection.branch_id!==campaign.branch_id : !(await db`SELECT 1 FROM source_resource_access
    WHERE resource_id=${form.id} AND branch_id=${campaign.branch_id} AND active`).length) return fail('SOURCE_RESOURCE_ACCESS_REQUIRED');
  if (!['CONNECTED','WARNING'].includes(connection.status)) return fail('SOURCE_CONNECTION_NOT_AVAILABLE');
  if (!form.active || !form.page_active) return fail('SOURCE_RESOURCE_NOT_AVAILABLE');
  if (form.connection_version!==connection.version || form.page_connection_version!==connection.version || binding.connection_version!==connection.version)
    return fail('SOURCE_CONFIGURATION_CHANGED');
  const [mapping]=await db`SELECT * FROM source_mapping_revision WHERE binding_id=${binding.id} AND status='PUBLISHED' ORDER BY version DESC LIMIT 1`;
  if (!mapping) return fail('SOURCE_MAPPING_NOT_PUBLISHED');result.mappingVersion=mapping.version;
  if (mapping.connection_version!==connection.version || !sourceCatalogHash(form.questions).equals(mapping.catalog_hash)) return fail('SOURCE_MAPPING_CATALOG_CHANGED');
  return mappedEvaluation(db,submission,campaign,mapping,form.questions,source.values,result,fail);
}
// Connection first, then submission/processing/campaign/definitions. All effects commit together or remain PENDING on DB failure.
export async function processOneSourceEvaluation(db:Database):Promise<boolean> {
  return isolatedStep(db,'SOURCE_EVALUATION',(mark)=>db.begin(async(tx)=> {
    const ready=tx`p.state='PENDING' AND ${notHeldBack(tx,'SOURCE_EVALUATION',tx`p.submission_id`)}`;
    const sql=tx as unknown as Database;
    const [connection]=await tx`SELECT c.* FROM integration_connection c WHERE
      ((c.kind,c.provider) IN (('META','META_LEAD_ADS'),('GENERIC_SOURCE','SIGNED_WEBHOOK')))
      AND EXISTS (SELECT 1 FROM source_processing p WHERE p.connection_id=c.id AND ${ready})
      ORDER BY (SELECT min(p.updated_at) FROM source_processing p WHERE p.connection_id=c.id AND ${ready}),c.id
      FOR UPDATE OF c SKIP LOCKED LIMIT 1`;
    if (!connection) return false;
    const [pending]=await tx`SELECT p.* FROM source_processing p WHERE p.connection_id=${connection.id} AND ${ready}
      ORDER BY p.updated_at,p.submission_id FOR UPDATE SKIP LOCKED LIMIT 1`;
    if (!pending) return false;
    mark(pending.submission_id);
    const [submission]=await tx`SELECT * FROM source_submission WHERE id=${pending.submission_id} FOR UPDATE`;
    if (!submission || submission.lead_id) throw new HttpError(409,'SOURCE_SUBMISSION_ALREADY_PROCESSED');
    const outcome=await evaluateSource(sql,connection,submission);
    await tx`UPDATE source_processing SET state=${outcome.state},version=version+1,evaluations=evaluations+1,
      campaign_id=${outcome.campaignId},branch_id=${outcome.branchId},resource_id=${outcome.resourceId},binding_id=${outcome.bindingId},
      binding_version=${outcome.bindingVersion},mapping_version=${outcome.mappingVersion},connection_version=${outcome.connectionVersion},resource_version=${outcome.resourceVersion},
      error_code=${outcome.errorCode},codes=${tx.json(outcome.codes)},mapped_fields=${outcome.mappedFields},mapped_contact_fields=${outcome.mappedContactFields},
      actor_user_id=NULL,generic_reprocess_session_id=NULL,reason='SOURCE_EVALUATED',updated_at=now() WHERE submission_id=${submission!.id}`;
    await tx`UPDATE source_submission SET state='NEEDS_ATTENTION',failure_code=${outcome.errorCode ?? 'SOURCE_LEAD_CREATION_PENDING'} WHERE id=${submission!.id}`;
    await tx`INSERT INTO audit_log (organization_id,branch_id,action,target_type,target_id,detail)
      VALUES (${submission!.organization_id},${outcome.branchId ?? connection.branch_id},'SOURCE_EVALUATED','SOURCE_SUBMISSION',${submission!.id},
        ${tx.json({ state:outcome.state,errorCode:outcome.errorCode,bindingId:outcome.bindingId,mappingVersion:outcome.mappingVersion })})`;
    return true;
  }),holdSourceSubmission);
}
// Processing this submission failed repeatedly for a reason of its own. It joins the existing source review, where a
// manager can process it again after the cause is fixed. Its saved answers are unchanged.
export async function holdSourceSubmission(tx:postgres.TransactionSql,submissionId:string):Promise<void> {
  const code='SOURCE_PROCESSING_FAILED';
  await tx`SELECT c.id FROM integration_connection c JOIN source_processing p ON p.connection_id=c.id WHERE p.submission_id=${submissionId} FOR UPDATE OF c`;
  const [held]=await tx`UPDATE source_processing SET state='NEEDS_ATTENTION',error_code=${code},codes=${tx.json([code])},version=version+1,
    actor_user_id=NULL,generic_reprocess_session_id=NULL,reason=${code},updated_at=now()
    WHERE submission_id=${submissionId} AND state IN ('PENDING','VALIDATED') RETURNING branch_id,connection_id`;
  if (!held) return;
  await tx`UPDATE source_submission SET state='NEEDS_ATTENTION',failure_code=${code} WHERE id=${submissionId}`;
  await tx`INSERT INTO audit_log (organization_id,branch_id,action,target_type,target_id,detail)
    SELECT organization_id,COALESCE(${held.branch_id},branch_id),${code},'SOURCE_SUBMISSION',${submissionId},${tx.json({ errorCode:code })}
    FROM integration_connection WHERE id=${held.connection_id}`;
}
