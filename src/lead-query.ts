import type postgres from 'postgres';
import {HttpError,requireBranch,type Principal} from './security.js';
import { financialReportMode,pendingPaymentLead } from './payments/visibility.js';
import {calculationKinds,calculatedFilterType,validateFieldValue,type CalculationKind,type FieldType,type FieldOption,type FieldValidation} from './fields.js';

export function requiresStaffHandoff(tx:postgres.TransactionSql){
 return tx`cv.state<>'CLOSED' AND (cv.state='AI_HANDOFF_REQUIRED'
   OR EXISTS(SELECT 1 FROM current_ai_handoff_reception r WHERE r.conversation_id=cv.id))`;
}

// A conversation that nobody controls waits as much as one that somebody holds. The lead's own agent sees it, and every manager in scope.
export function awaitingStaffReply(tx:postgres.TransactionSql,actor:Principal){
 return tx`(cv.state='HUMAN_ACTIVE' AND (${actor.role!=='AGENT'} OR cv.controller_user_id=${actor.id})
    OR cv.state='WAITING_FOR_HUMAN' AND NOT (${requiresStaffHandoff(tx)})
     AND (${actor.role!=='AGENT'} OR (SELECT waiting.assigned_agent_id FROM lead waiting WHERE waiting.id=cv.lead_id)=${actor.id})) AND
   (SELECT max(m.received_at) FROM conversation_message m WHERE m.conversation_id=cv.id AND m.direction='INBOUND')
    > COALESCE((SELECT max(m.sent_at) FROM conversation_message m WHERE m.conversation_id=cv.id
        AND m.direction='OUTBOUND' AND m.author_type='HUMAN' AND m.sent_at IS NOT NULL),'-infinity'::timestamptz)
   AND NOT ${refusedContact(tx)}`;
}

// Nobody may answer a customer who refused contact, so the refusal ends the wait. Whoever writes again afterwards is waiting again.
// "Afterwards" is after the message that asked to stop, or after the entry of the employee. The provider's clock has whole seconds only.
function refusedContact(tx:postgres.TransactionSql){
 return tx`EXISTS(SELECT 1 FROM lead subject JOIN messaging_consent mc ON mc.contact_id=subject.contact_id AND mc.channel='WHATSAPP'
   WHERE subject.id=cv.lead_id AND (mc.do_not_contact OR mc.status='REVOKED') AND NOT EXISTS(SELECT 1 FROM conversation_message m
     CROSS JOIN LATERAL (SELECT COALESCE(stop.created_at,refusal.changed_at) AS recorded,COALESCE(stop.received_at,date_trunc('second',refusal.changed_at)) AS said
      FROM messaging_consent_history refusal LEFT JOIN messaging_stop_request request ON request.id=refusal.stop_request_id LEFT JOIN conversation_message stop ON stop.id=request.message_id
      WHERE (refusal.contact_id,refusal.channel)=(mc.contact_id,mc.channel) AND (refusal.do_not_contact OR refusal.status='REVOKED')
       AND NOT EXISTS(SELECT 1 FROM messaging_consent_history earlier WHERE (earlier.contact_id,earlier.channel,earlier.version)=(refusal.contact_id,refusal.channel,refusal.version-1)
        AND (earlier.do_not_contact OR earlier.status='REVOKED')) ORDER BY refusal.version DESC LIMIT 1) refused
    WHERE m.conversation_id=cv.id AND m.direction='INBOUND' AND m.created_at>refused.recorded AND m.received_at>=refused.said
     AND NOT EXISTS(SELECT 1 FROM messaging_stop_request request WHERE request.message_id=m.id AND request.decision='STOP_ALL')))`;
}

// Since when the customer has been waiting: the first message nobody answered, else the latest one before a handoff.
export function customerWaitingSince(tx:postgres.TransactionSql){
 return tx`COALESCE((SELECT min(m.received_at) FROM conversation_message m WHERE m.conversation_id=cv.id AND m.direction='INBOUND'
    AND m.received_at>COALESCE((SELECT max(answer.sent_at) FROM conversation_message answer WHERE answer.conversation_id=cv.id
     AND answer.direction='OUTBOUND' AND answer.author_type IN ('HUMAN','AI') AND answer.ai_notice_action_id IS NULL),'-infinity'::timestamptz)),
   (SELECT max(m.received_at) FROM conversation_message m WHERE m.conversation_id=cv.id AND m.direction='INBOUND'),cv.started_at)`;
}

export function humanQueueConversation(tx:postgres.TransactionSql,actor:Principal,queue:LeadFilter['humanQueue']){
 return tx`(${queue==='HANDOFF'} AND ${requiresStaffHandoff(tx)} OR ${queue==='REPLY'} AND ${awaitingStaffReply(tx,actor)})`;
}

export type LeadFilter={assignedFrom?:string;assignedTo?:string;humanQueue?:'HANDOFF'|'REPLY';q?:string;branchId?:string;campaignId?:string;contactId?:string;assignedAgentId?:string;unassigned?:'YES';lifecycle?:string;sourceKind?:string;
 from?:string;to?:string;followup?:'NONE'|'OVERDUE'|'UPCOMING';fieldId?:string;fieldValue?:string;
 conversationState?:string;controller?:'AI'|'HUMAN'|'NONE';payment?:'CONFIRMED'|'NONE';pendingPayment?:'YES';enrollment?:'ENROLLED'|'NONE';attention?:'YES'|'NO';paymentMode?:'LIVE'|'TEST'|'ALL'};
export const operationalFilterProperties={
 assignedFrom:{type:'string',format:'date-time'},assignedTo:{type:'string',format:'date-time'},humanQueue:{enum:['HANDOFF','REPLY']},
 branchId:{type:'string',format:'uuid'},campaignId:{type:'string',format:'uuid'},contactId:{type:'string',format:'uuid'},assignedAgentId:{type:'string',format:'uuid'},unassigned:{enum:['YES']},
 lifecycle:{enum:['OPEN','CLOSED','ARCHIVED']},q:{type:'string',maxLength:200},sourceKind:{type:'string',maxLength:40},
 from:{type:'string',format:'date-time'},to:{type:'string',format:'date-time'},followup:{enum:['NONE','OVERDUE','UPCOMING']},
 fieldId:{type:'string',format:'uuid'},fieldValue:{type:'string',maxLength:2000},conversationState:{enum:['AI_ACTIVE','AI_WAITING_FOR_LEAD','AI_HANDOFF_REQUIRED','WAITING_FOR_HUMAN','HUMAN_ACTIVE','CLOSED']},
 controller:{enum:['AI','HUMAN','NONE']},payment:{enum:['CONFIRMED','NONE']},pendingPayment:{enum:['YES']},enrollment:{enum:['ENROLLED','NONE']},attention:{enum:['YES','NO']},paymentMode:{enum:['LIVE','TEST','ALL']},
} as const;

export type PreparedLeadFilter={value:postgres.JSONValue|null;emptyScope:boolean;calculationKind?:CalculationKind;search?:PreparedSearch};
export function leadFilterFieldAccess(tx:postgres.TransactionSql,actor:Principal){
 return tx`ca.organization_id=${actor.organizationId} AND fd.organization_id=ca.organization_id
   AND (fd.branch_id IS NULL OR fd.branch_id=ca.branch_id) AND (fd.campaign_id IS NULL OR fd.campaign_id=ca.id)
   AND (${actor.role==='SUPER_ADMIN'} OR ca.branch_id=${actor.branchId}) AND cf.active AND fd.active AND cf.filterable
   AND (${actor.role!=='AGENT'} OR EXISTS(SELECT 1 FROM lead visible WHERE visible.campaign_id=ca.id AND visible.organization_id=${actor.organizationId}
    AND visible.branch_id=${actor.branchId} AND visible.assigned_agent_id=${actor.id}))
   AND (${actor.role==='SUPER_ADMIN'} OR ${actor.role==='MANAGER'} AND cf.visible_to_manager OR ${actor.role==='AGENT'} AND cf.visible_to_agent)`;
}
// What the search text matches outside the Lead row, looked up first through the indexes of each table. One condition over
// several tables cannot use those indexes, so a search that finds nothing used to read every Lead.
type PreparedSearch={contacts:string[]|null;fieldCampaigns:string[]};
const listedContacts=1000;
const searchText=(q:LeadFilter)=>{const search=q.q?.trim().normalize('NFKC').toLowerCase()??'';return {search,phone:search.replace(/[\s().-]/g,'')};};
const contactMatches=(tx:postgres.TransactionSql,search:string,phone:string)=>tx`(starts_with(lower(normalize(c.name,NFKC) COLLATE pg_catalog.pg_unicode_fast),${search})
  OR starts_with(c.email_normalized,${search}) ${phone?tx`OR starts_with(c.phone_normalized,${phone})`:tx``})`;
async function prepareSearch(tx:postgres.TransactionSql,actor:Principal,q:LeadFilter):Promise<PreparedSearch|undefined>{
 const {search,phone}=searchText(q);if(!search)return undefined;
 const contacts=await tx`SELECT c.id FROM contact c WHERE c.organization_id=${actor.organizationId} AND ${contactMatches(tx,search,phone)} LIMIT ${listedContacts+1}`;
 const campaigns=await tx`SELECT DISTINCT cf.campaign_id AS id FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id JOIN campaign ca ON ca.id=cf.campaign_id
  WHERE ca.organization_id=${actor.organizationId} AND (${actor.role==='SUPER_ADMIN'} OR ca.branch_id=${actor.branchId})
   AND cf.active AND fd.active AND ${searchableField(tx,actor)}`;
 // A short text such as one letter matches too many people to list. The Lead list then stops at the first full page.
 return {contacts:contacts.length>listedContacts?null:contacts.map(row=>row.id as string),fieldCampaigns:campaigns.map(row=>row.id as string)};
}
export async function prepareLeadFilter(tx:postgres.TransactionSql,actor:Principal,q:LeadFilter):Promise<PreparedLeadFilter>{
 // Most filters are optional. After a few requests PostgreSQL would reuse one plan for all of them, which expects a single lead
 // and compares every lead with every other. Reports then slow down with the square of the number of leads.
 await tx`SET LOCAL plan_cache_mode='force_custom_plan'`;
 const prepared=await prepareFieldFilter(tx,actor,q);
 return prepared.emptyScope?prepared:{...prepared,search:await prepareSearch(tx,actor,q)};
}
export async function prepareFieldFilter(tx:postgres.TransactionSql,actor:Principal,q:LeadFilter):Promise<PreparedLeadFilter>{
 if(q.branchId)requireBranch(actor,q.branchId);
 if(q.from&&q.to&&Date.parse(q.from)>Date.parse(q.to))throw new HttpError(400,'INVALID_DATE_RANGE');
 if(Boolean(q.fieldId)!==Boolean(q.fieldValue))throw new HttpError(400,'FIELD_FILTER_INCOMPLETE');
 // A collection remains empty after ownership is lost. Do not inspect inaccessible Field
 // metadata, normalize a value against it, or reveal whether that Field even exists.
 if(actor.role==='AGENT'&&q.campaignId&&!(await tx`SELECT 1 FROM lead WHERE organization_id=${actor.organizationId}
  AND branch_id=${actor.branchId} AND campaign_id=${q.campaignId} AND assigned_agent_id=${actor.id} LIMIT 1`).length)return {value:null,emptyScope:true};
 if(!q.fieldId)return {value:null,emptyScope:false};
 if(!q.campaignId)throw new HttpError(400,'FIELD_FILTER_REQUIRES_CAMPAIGN');
 const f=(await tx`SELECT fd.field_type,fd.value_mode,fd.options,fd.validation,fd.calculation FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
  JOIN campaign ca ON ca.id=cf.campaign_id WHERE cf.campaign_id=${q.campaignId} AND cf.field_id=${q.fieldId} AND ${leadFilterFieldAccess(tx,actor)}`)[0];
 if(!f)throw new HttpError(404,'FIELD_NOT_FOUND');
 let parsed:unknown;try{parsed=JSON.parse(q.fieldValue!);}catch{throw new HttpError(400,'FIELD_FILTER_INVALID');}
 if(f.value_mode==='CALCULATED'){
  const calculationKind=f.calculation.kind as CalculationKind;
  const type=calculatedFilterType(calculationKind);
  const value=validateFieldValue(type,parsed,[],{min:0}) as number|string|null;
  if(value===null || (typeof value==='number'&&!Number.isSafeInteger(value)))throw new HttpError(400,'FIELD_FILTER_INVALID');
  return {value,calculationKind,emptyScope:false};
 }
 const value=validateFieldValue(f.field_type as FieldType,parsed,f.options as FieldOption[],f.validation as FieldValidation) as postgres.JSONValue;
 if(value===null)throw new HttpError(400,'FIELD_FILTER_INVALID');return {value,emptyScope:false};
}

function fieldPredicate(tx:postgres.TransactionSql,actor:Principal,q:LeadFilter,field:PreparedLeadFilter,asOf?:string){
 if(!q.fieldId)return tx`true`;
 if(field.value===null)return tx`false`;
 const value=tx.json(field.value);
 const calculation=field.calculationKind;
 const definition=tx`FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
   WHERE ${currentLeadFieldScope(tx)} AND cf.field_id=${q.fieldId} AND cf.filterable AND ${currentLeadFieldVisibility(tx,actor)}`;
 if(calculation)return tx`EXISTS(SELECT 1 ${definition}
   AND l.organization_id=${actor.organizationId} AND l.campaign_id=${q.campaignId!}
   AND (${actor.role==='SUPER_ADMIN'} OR l.branch_id=${actor.branchId}
    AND (${actor.role==='MANAGER'} OR l.assigned_agent_id=${actor.id}))
   AND fd.value_mode='CALCULATED' AND fd.calculation->>'kind'=${calculation}
   AND (lead_calculated_field_values(l.id,l.created_at,ARRAY[${calculation}::text],
     coalesce(${asOf??null}::text::timestamptz,statement_timestamp())) -> ${calculation}::text)=${value}::jsonb)`;
 return tx`EXISTS(SELECT 1 ${definition} AND fd.value_mode<>'CALCULATED'
   AND EXISTS(SELECT 1 FROM lead_field_value fv WHERE fv.lead_id=l.id AND fv.field_id=fd.id
    AND md5(fv.value::text)=md5((${value}::jsonb)::text) AND fv.value=${value}::jsonb))`;
}

// Used with the current Lead (l), Campaign binding (cf), and Field definition (fd) in the same statement.
export function currentLeadFieldScope(tx:postgres.TransactionSql){
 return tx`cf.campaign_id=l.campaign_id AND cf.active AND fd.active AND fd.organization_id=l.organization_id
   AND (fd.branch_id IS NULL OR fd.branch_id=l.branch_id) AND (fd.campaign_id IS NULL OR fd.campaign_id=l.campaign_id)`;
}

export function currentLeadFieldVisibility(tx:postgres.TransactionSql,actor:Principal){
 return tx`(${actor.role==='SUPER_ADMIN'} OR ${actor.role==='MANAGER'} AND cf.visible_to_manager OR ${actor.role==='AGENT'} AND cf.visible_to_agent)`;
}

const searchableField=(tx:postgres.TransactionSql,actor:Principal)=>tx`${currentLeadFieldVisibility(tx,actor)}
  AND (${actor.role==='SUPER_ADMIN'} OR cf.show_in_details OR cf.show_in_table)`;
function searchCurrentLeadFields(tx:postgres.TransactionSql,actor:Principal,search:string,phone:string,asOf?:string){
 if(!search)return tx`false`;
 const numeric=search.length<=32 && /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(search) ? search : null;
 const datePrefix=/^\d{4}-\d{2}(?:-\d{2}(?:t[0-9:.z+-]*)?)?$/.test(search) ? search : null;
 const searchableCalculations=calculationKinds.filter(kind=>calculatedFilterType(kind)==='NUMBER' ? numeric!==null : datePrefix!==null);
 const scope=tx`${currentLeadFieldScope(tx)} AND ${searchableField(tx,actor)}`;
 const stored=tx`EXISTS(SELECT 1 FROM lead_field_value fv JOIN field_definition fd ON fd.id=fv.field_id
   JOIN campaign_field cf ON cf.field_id=fd.id AND cf.campaign_id=l.campaign_id
   WHERE fv.lead_id=l.id AND ${scope} AND fd.value_mode<>'CALCULATED' AND (
    CASE jsonb_typeof(fv.value)
    WHEN 'string' THEN CASE fd.field_type
     WHEN 'PHONE' THEN ${phone!==''} AND starts_with(fv.value#>>'{}',${phone})
     WHEN 'DATE' THEN starts_with(fv.value#>>'{}',${search})
     WHEN 'TIME' THEN starts_with(fv.value#>>'{}',${search})
     WHEN 'DATETIME' THEN starts_with(lower(fv.value#>>'{}'),${search})
     ELSE strpos(lower(normalize(fv.value#>>'{}',NFKC) COLLATE pg_catalog.pg_unicode_fast),${search})>0 END
    WHEN 'number' THEN (fv.value#>>'{}')::numeric=${numeric}::numeric
    WHEN 'boolean' THEN fv.value#>>'{}'=${search}
    WHEN 'array' THEN EXISTS(SELECT 1 FROM jsonb_array_elements_text(fv.value) v(value)
     WHERE strpos(lower(normalize(v.value,NFKC) COLLATE pg_catalog.pg_unicode_fast),${search})>0)
    WHEN 'object' THEN fd.field_type='CURRENCY' AND (
     lower(fv.value->>'currency')=${search} OR
     CASE WHEN jsonb_typeof(fv.value->'amount')='number' THEN (fv.value->>'amount')::numeric=${numeric}::numeric ELSE false END
    ) ELSE false END
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(fd.options) opt(value)
     WHERE ((jsonb_typeof(fv.value)='string' AND fv.value#>>'{}'=opt.value->>'value')
       OR (jsonb_typeof(fv.value)='array' AND fv.value ? (opt.value->>'value')))
       AND strpos(lower(normalize(opt.value->>'label',NFKC) COLLATE pg_catalog.pg_unicode_fast),${search})>0)))`;
 const calculated=searchableCalculations.length ? tx`EXISTS(
  SELECT 1 FROM (
   SELECT array_agg(DISTINCT fd.calculation->>'kind') AS kinds
   FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
   WHERE ${scope} AND fd.value_mode='CALCULATED' AND fd.calculation->>'kind'=ANY(${tx.array(searchableCalculations)}::text[])
   HAVING count(*)>0
  ) selected CROSS JOIN LATERAL jsonb_each(lead_calculated_field_values(l.id,l.created_at,selected.kinds,
   COALESCE(${asOf??null}::text::timestamptz,statement_timestamp()))) result(kind,value)
  WHERE CASE jsonb_typeof(result.value)
   WHEN 'number' THEN (result.value#>>'{}')::numeric=${numeric}::numeric
   WHEN 'string' THEN starts_with(lower(result.value#>>'{}'),${datePrefix})
   ELSE false END)` : tx`false`;
 return tx`(${stored} OR ${calculated})`;
}

// Aliases l/c refer to Lead/Contact. Both the ordinary list and Analytics use exactly this predicate.
export function leadOperationalScope(tx:postgres.TransactionSql,actor:Principal){
 return tx`l.organization_id=${actor.organizationId} AND (${actor.role==='SUPER_ADMIN'} OR l.branch_id=${actor.branchId}
  AND (${actor.role==='MANAGER'} OR ${actor.role==='AGENT'} AND l.assigned_agent_id=${actor.id}))`;
}

export function leadPredicate(tx:postgres.TransactionSql,actor:Principal,q:LeadFilter,field:PreparedLeadFilter,asOf?:string){
 const mode=financialReportMode(actor,q.paymentMode,'ALL');
 if(field.emptyScope)return tx`false`;
 const {search,phone}=searchText(q),listed=field.search,fields=searchCurrentLeadFields(tx,actor,search,phone,asOf),id=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(search)?search:null;
 return tx`${leadOperationalScope(tx,actor)}
  AND EXISTS(SELECT 1 FROM campaign ca WHERE ca.id=l.campaign_id AND ca.organization_id=l.organization_id AND ca.branch_id=l.branch_id)
  AND (${q.branchId??null}::uuid IS NULL OR l.branch_id=${q.branchId??null}) AND (${q.campaignId??null}::uuid IS NULL OR l.campaign_id=${q.campaignId??null})
  AND (${q.contactId??null}::uuid IS NULL OR l.contact_id=${q.contactId??null}) AND (${q.assignedAgentId??null}::uuid IS NULL OR l.assigned_agent_id=${q.assignedAgentId??null})
  AND (${q.unassigned!=='YES'} OR l.assigned_agent_id IS NULL)
  AND (${!q.assignedFrom&&!q.assignedTo} OR EXISTS(SELECT 1 FROM assignment_history ah
   WHERE ah.lead_id=l.id AND ah.new_agent_id=l.assigned_agent_id
    AND (${q.assignedFrom??null}::text::timestamptz IS NULL OR ah.created_at>=${q.assignedFrom??null}::text::timestamptz)
    AND (${q.assignedTo??null}::text::timestamptz IS NULL OR ah.created_at<=${q.assignedTo??null}::text::timestamptz)))
  AND (${!q.humanQueue} OR EXISTS(SELECT 1 FROM operational_conversation cv WHERE cv.lead_id=l.id
   AND ${humanQueueConversation(tx,actor,q.humanQueue)}))
  AND (${q.lifecycle??null}::text IS NULL OR l.lifecycle=${q.lifecycle??null}) AND (${q.sourceKind??null}::text IS NULL OR l.source_kind=${q.sourceKind??null})
  ${search ? tx`AND (${listed?.contacts ? tx`l.contact_id=ANY(${tx.array(listed.contacts)}::uuid[])` : contactMatches(tx,search,phone)} ${id ? tx`OR l.id=${id}::uuid` : tx``}
    OR l.campaign_id=ANY(ARRAY(SELECT matching_campaign.id FROM campaign matching_campaign WHERE matching_campaign.organization_id=${actor.organizationId}
       AND starts_with(lower(normalize(matching_campaign.name,NFKC) COLLATE pg_catalog.pg_unicode_fast),${search})))
    OR l.branch_id=ANY(ARRAY(SELECT matching_branch.id FROM branch matching_branch WHERE matching_branch.organization_id=${actor.organizationId}
       AND starts_with(lower(normalize(matching_branch.name,NFKC) COLLATE pg_catalog.pg_unicode_fast),${search})))
    OR l.assigned_agent_id=ANY(ARRAY(SELECT matching_owner.id FROM user_account matching_owner WHERE matching_owner.organization_id=${actor.organizationId}
       AND starts_with(lower(normalize(matching_owner.name,NFKC) COLLATE pg_catalog.pg_unicode_fast),${search})))
     AND EXISTS(SELECT 1 FROM user_account matching_owner WHERE (matching_owner.id,matching_owner.branch_id)=(l.assigned_agent_id,l.branch_id))
    ${!listed ? tx`OR ${fields}` : listed.fieldCampaigns.length ? tx`OR l.campaign_id=ANY(${tx.array(listed.fieldCampaigns)}::uuid[]) AND ${fields}` : tx``})` : tx``}
  AND (${q.from??null}::text::timestamptz IS NULL OR l.created_at>=${q.from??null}::text::timestamptz) AND (${q.to??null}::text::timestamptz IS NULL OR l.created_at<=${q.to??null}::text::timestamptz)
  AND (${q.followup??null}::text IS NULL OR ${q.followup==='NONE'} AND NOT EXISTS(SELECT 1 FROM follow_up f WHERE f.lead_id=l.id AND f.status='OPEN')
   OR ${q.followup==='OVERDUE'} AND EXISTS(SELECT 1 FROM follow_up f WHERE f.lead_id=l.id AND f.status='OPEN' AND f.due_at<transaction_timestamp())
   OR ${q.followup==='UPCOMING'} AND EXISTS(SELECT 1 FROM follow_up f WHERE f.lead_id=l.id AND f.status='OPEN' AND f.due_at>=transaction_timestamp()))
  AND ${fieldPredicate(tx,actor,q,field,asOf)}
  AND (${!q.conversationState&&!q.controller} OR EXISTS(SELECT 1 FROM operational_conversation cv WHERE cv.lead_id=l.id
   AND (${q.conversationState??null}::text IS NULL OR cv.state=${q.conversationState??null}) AND (${q.controller??null}::text IS NULL OR cv.controller_type=${q.controller??null})))
  AND (${!q.payment} OR (${q.payment==='CONFIRMED'})=EXISTS(SELECT 1 FROM analytics_payment_fact pf WHERE pf.lead_id=l.id AND pf.organization_id=l.organization_id AND pf.state='CONFIRMED' AND (${mode}='ALL' OR pf.mode=${mode})))
  ${q.pendingPayment ? tx`AND ${pendingPaymentLead(tx,actor,mode)}` : tx``}
  AND (${!q.enrollment} OR (${q.enrollment==='ENROLLED'})=EXISTS(SELECT 1 FROM enrollment e JOIN analytics_payment_fact pf ON pf.id=e.payment_id
   WHERE e.lead_id=l.id AND pf.lead_id=l.id AND pf.organization_id=l.organization_id AND pf.state='CONFIRMED' AND (${mode}='ALL' OR pf.mode=${mode})))
  AND (${!q.attention} OR (${q.attention==='YES'})=(l.needs_attention_reason IS NOT NULL
   OR automation_review_pending(l.id,l.branch_id,l.campaign_id)
   OR EXISTS(SELECT 1 FROM operational_conversation cv WHERE cv.lead_id=l.id AND cv.needs_attention_reason IS NOT NULL)))`;
}
