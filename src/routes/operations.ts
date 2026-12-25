import {maxManualFields} from '../field-limits.js';
import { manualLeadRequest } from '../manual-lead-request.js';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../db.js';
import { HttpError, lockCurrentSession, principalFromRequest, requireBranch, requireLead, requireRole } from '../security.js';
import { routeLead } from '../routing.js';
import { capturePermissions, manualPermissionAnswers, manualPermissionSchema, type ManualPermission } from '../messaging/consent.js';
import { recordLeadIntakeOrigin } from '../lead-intake-origin.js';
import { currentPaymentSession } from '../payments/access.js';
import { decodeCursor, encodeCursor, timestampPage } from '../pagination.js';
import { identityLockKeys, normalizeContact } from '../contacts.js';
import { prepareManualFieldValues, storeManualFieldValues, type ManualFieldInput } from '../field-values.js';
import { isImportCampaignSource } from '../intake-fields.js';
import { registerCampaignRoutes } from './campaigns.js';
import { registerBranchTimezoneRoutes } from './branch-timezone.js';
import {customerWaitingSince,humanQueueConversation,leadOperationalScope,leadPredicate,prepareLeadFilter,operationalFilterProperties,type LeadFilter} from '../lead-query.js';
import {financialActivityVisible,leadActivityBoundary} from '../lead-activity.js';
import {campaignTableFieldAccess,maxLeadTableFields,readCampaignTableFields} from '../lead-table-fields.js';
import {reportingPayments} from '../financial-reporting.js';
import {agentFinancialLiveOnly} from '../payments/visibility.js';

const idParam = { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } } as const;
const pageQuery={type:'object',additionalProperties:false,properties:{...operationalFilterProperties,
 page:{type:'integer',minimum:1,maximum:1000000},limit:{type:'integer',minimum:1,maximum:100},cursor:{type:'string',maxLength:256},sort:{enum:['CREATED_DESC','CREATED_ASC','WAITING']},
 tableFields:{type:'boolean'},fieldColumn:{type:'array',maxItems:maxLeadTableFields,uniqueItems:true,items:{type:'string',format:'uuid'}}}} as const;

export function registerOperationsRoutes(app: FastifyInstance, db: Database): void {
  registerCampaignRoutes(app, db);
  registerBranchTimezoneRoutes(app, db);
  app.get<{Querystring:{limit?:number;cursor?:string}}>('/api/branches',{schema:{querystring:{
    type:'object',additionalProperties:false,properties:{limit:{type:'integer',minimum:1,maximum:100},cursor:{type:'string',format:'uuid'}}
  }}},async request=>{
    const actor=await principalFromRequest(request,db);
    const {cursor,limit=100}=request.query;
    const rows=await db`SELECT id,name,timezone,active FROM branch
      WHERE organization_id=${actor.organizationId} AND (${actor.role==='SUPER_ADMIN'} OR id=${actor.branchId})
        AND (${cursor??null}::uuid IS NULL OR name>(SELECT b.name FROM branch b
          WHERE b.id=${cursor??null} AND b.organization_id=${actor.organizationId}
            AND (${actor.role==='SUPER_ADMIN'} OR b.id=${actor.branchId})))
      ORDER BY name LIMIT ${limit+1}`;
    return {items:rows.slice(0,limit),nextCursor:rows.length>limit?rows[limit-1]!.id:null};
  });

  app.post<{ Body: { name: string; timezone: string } }>('/api/branches', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['name','timezone'], properties: {
      name: { type: 'string', minLength: 1, maxLength: 200 }, timezone: { type: 'string', minLength: 1, maxLength: 100 },
    } } },
  }, async (request, reply) => {
    const actor = await principalFromRequest(request, db);
    requireRole(actor, 'SUPER_ADMIN');
    try { new Intl.DateTimeFormat('en', { timeZone: request.body.timezone }); } catch { throw new HttpError(400, 'INVALID_TIMEZONE'); }
    const rows = await db.begin(async (tx) => {
      const created = await tx`INSERT INTO branch (organization_id, name, timezone)
        VALUES (${actor.organizationId}, ${request.body.name.trim()}, ${request.body.timezone}) RETURNING id`;
      if (!await lockCurrentSession(tx, actor, request)) throw new HttpError(403, 'BRANCH_ACCESS_REVOKED');
      await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action, target_type, target_id)
        VALUES (${actor.organizationId}, ${created[0]!.id}, ${actor.id}, 'BRANCH_CREATED', 'BRANCH', ${created[0]!.id})`;
      return created;
    });
    reply.code(201); return { id: rows[0]!.id };
  });

  app.post<{ Body: { requestId?: string; branchId: string; campaignId: string; contact: { name: string; phone?: string; email?: string }; fields?: ManualFieldInput[]; permission?: ManualPermission } }>('/api/leads', {
    schema: { body: { type: 'object', additionalProperties: false, required: ['branchId','campaignId','contact'], properties: {
      requestId: { type:'string', format:'uuid' }, branchId: { type: 'string', format: 'uuid' }, campaignId: { type: 'string', format: 'uuid' },
      contact: { type: 'object', additionalProperties: false, required: ['name'], properties: {
        name: { type: 'string', minLength: 1, maxLength: 200 }, phone: { type: 'string', maxLength: 50 }, email: { type: 'string', maxLength: 320 },
      } },
      fields: { type: 'array', maxItems: maxManualFields, items: { type: 'object', additionalProperties: false, required: ['fieldId','value'], properties: {
        fieldId: { type: 'string', format: 'uuid' }, value: {},
      } } },
      permission: manualPermissionSchema,
    } } },
  }, async (request, reply) => {
    const actor = await principalFromRequest(request, db);
    requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
    requireBranch(actor, request.body.branchId);
    const answers = manualPermissionAnswers(request.body.permission);
    const normalized = normalizeContact(request.body.contact);
    const result = await db.begin(async (tx) => {
      // Serialize intake against deactivation so a request checked earlier cannot create a lead afterward.
      const [branch] = await tx`SELECT id,active FROM branch WHERE id = ${request.body.branchId} AND organization_id = ${actor.organizationId} FOR NO KEY UPDATE`;
      if (!branch?.active) throw new HttpError(404,'ACTIVE_CAMPAIGN_NOT_FOUND');
      const campaigns = await tx`SELECT c.id,c.source_kind,c.routing_method,b.timezone FROM campaign c JOIN branch b ON b.id = c.branch_id
        WHERE c.id = ${request.body.campaignId} AND c.branch_id = ${request.body.branchId}
          AND c.organization_id = ${actor.organizationId} AND c.status='ACTIVE' FOR NO KEY UPDATE OF c`;
      const campaign = campaigns[0];
      if (!campaign || isImportCampaignSource(campaign.source_kind)) throw new HttpError(404, 'ACTIVE_CAMPAIGN_NOT_FOUND');
      const fieldValues = await prepareManualFieldValues(tx, campaign.id, actor, request.body.fields ?? []);
      const intakeSession = await currentPaymentSession(tx, actor, request);
      if (!intakeSession) throw new HttpError(403, 'LEAD_INTAKE_ACCESS_REVOKED');
      const receipt = await manualLeadRequest(tx,actor,request.body);
      if(receipt.prior) return receipt.prior;
      for (const identity of identityLockKeys(actor.organizationId, normalized)) await tx`SELECT pg_advisory_xact_lock(hashtextextended(${identity}, 0))`;
      const matches = await tx`SELECT id FROM contact WHERE organization_id = ${actor.organizationId}
        AND ((${normalized.phoneNormalized}::text IS NOT NULL AND phone_normalized = ${normalized.phoneNormalized})
          OR (${normalized.emailNormalized}::text IS NOT NULL AND email_normalized = ${normalized.emailNormalized}))
        ORDER BY id`;
      const crossBranchOnly = matches.length === 1 && actor.role === 'MANAGER' &&
        !(await tx`SELECT 1 FROM lead WHERE contact_id = ${matches[0]!.id} AND branch_id = ${request.body.branchId} LIMIT 1`).length;
      if (matches.length > 1 || crossBranchOnly) {
        const reason = crossBranchOnly ? 'CONTACT_SCOPE_REVIEW' : 'CONTACT_AMBIGUOUS';
        const review = await tx`INSERT INTO source_submission
          (organization_id, branch_id, campaign_id, source_kind, raw_payload, state, failure_code)
          VALUES (${actor.organizationId}, ${request.body.branchId}, ${campaign.id}, 'MANUAL',
            ${tx.json({ contact: request.body.contact, fields: request.body.fields ?? [], permission: request.body.permission ?? null, candidateContactIds: matches.map((item) => item.id) })}, 'NEEDS_ATTENTION', ${reason})
          RETURNING id`;
        await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action, target_type, target_id, detail)
          VALUES (${actor.organizationId}, ${request.body.branchId}, ${actor.id}, 'CONTACT_MATCH_REVIEW_CREATED', 'SOURCE_SUBMISSION', ${review[0]!.id}, ${tx.json({ reason })})`;
        return receipt.record({ reviewId: review[0]!.id as string });
      }
      let contactId = matches[0]?.id as string | undefined;
      if (!contactId) {
        const created = await tx`INSERT INTO contact (organization_id, name, phone, phone_normalized, email, email_normalized)
          VALUES (${actor.organizationId}, ${normalized.name}, ${normalized.phone}, ${normalized.phoneNormalized}, ${normalized.email}, ${normalized.emailNormalized}) RETURNING id`;
        contactId = created[0]!.id as string;
        await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action, target_type, target_id)
          VALUES (${actor.organizationId}, ${request.body.branchId}, ${actor.id}, 'CONTACT_CREATED', 'CONTACT', ${contactId})`;
      }
      const leads = await tx`INSERT INTO lead (organization_id, branch_id, campaign_id, contact_id, source_kind)
        VALUES (${actor.organizationId}, ${request.body.branchId}, ${campaign.id}, ${contactId}, 'MANUAL') RETURNING id`;
      const leadId = leads[0]!.id as string;
      await storeManualFieldValues(tx, leadId, actor.id, fieldValues);
      const intakeSubmission = (await tx`INSERT INTO source_submission (organization_id, branch_id, campaign_id, lead_id, source_kind, raw_payload, state)
        VALUES (${actor.organizationId}, ${request.body.branchId}, ${campaign.id}, ${leadId}, 'MANUAL', ${tx.json({ contact: request.body.contact, fields: request.body.fields ?? [] })}, 'PROCESSED') RETURNING id`)[0]!;
      await capturePermissions(tx, { organizationId: actor.organizationId, branchId: request.body.branchId, contactId, leadId, submissionId: intakeSubmission.id,
        origin: 'STAFF', source: 'MANUAL_ENTRY', givenAt: null, actor, answers });
      await tx`INSERT INTO lead_activity (lead_id, actor_user_id, event_type) VALUES (${leadId}, ${actor.id}, 'LEAD_CREATED')`;
      await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action, target_type, target_id)
        VALUES (${actor.organizationId}, ${request.body.branchId}, ${actor.id}, 'LEAD_CREATED', 'LEAD', ${leadId})`;
      await routeLead(tx, campaign.id, request.body.branchId, campaign.routing_method, campaign.timezone, leadId);
      await recordLeadIntakeOrigin(tx, leadId, intakeSubmission.id, { kind: 'HUMAN_MANUAL', actorId: actor.id, sessionId: intakeSession });
      return receipt.record({ id: leadId });
    });
    if ('reviewId' in result) { reply.code(202); return { reviewId: result.reviewId, status: 'NEEDS_ATTENTION' }; }
    reply.code(201); return result;
  });

  app.get<{Params:{id:string};Querystring:{after?:string}}>('/api/campaigns/:id/table-fields',{
    schema:{params:idParam,querystring:{type:'object',additionalProperties:false,properties:{after:{type:'string',format:'uuid'}}}},
  },async request=>{
    const actor=await principalFromRequest(request,db),after=request.query.after??null;
    return db.begin(async tx=>{
      if(!await currentPaymentSession(tx,actor,request)) throw new HttpError(403,'LEAD_QUERY_ACCESS_REVOKED');
      const rows=await tx`WITH allowed AS MATERIALIZED (
        SELECT fd.id,fd.label,cf.position,fd.key FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
         JOIN campaign c ON c.id=cf.campaign_id WHERE c.id=${request.params.id} AND ${campaignTableFieldAccess(tx,actor)}
       ), marker AS (SELECT position,key,id FROM allowed WHERE id=${after})
       SELECT id,label FROM allowed WHERE (${after}::uuid IS NULL OR (position,key,id)>(SELECT position,key,id FROM marker))
       ORDER BY position,key,id LIMIT 26`;
      const items=rows.slice(0,25);
      return {items,nextAfter:rows.length>25 ? items.at(-1)!.id : null};
    });
  });

  app.get<{Querystring:LeadFilter&{page?:number;limit?:number;cursor?:string;sort?:'CREATED_DESC'|'CREATED_ASC'|'WAITING';tableFields?:boolean;fieldColumn?:string[]}}>('/api/leads',{schema:{querystring:pageQuery}},async request=>{
   const actor=await principalFromRequest(request,db),q=request.query,limit=q.limit??30,byWaiting=q.sort==='WAITING'&&q.humanQueue!==undefined,ascending=byWaiting||q.sort==='CREATED_ASC';
   if(q.page && q.cursor) throw new HttpError(400,'INVALID_PAGINATION');
   const cursor=decodeCursor(q.cursor);
   return db.begin(async tx=>{
    if(q.page || (q.tableFields && q.campaignId)) await tx`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`;
    if(q.page || q.q?.trim()) await tx`SET LOCAL statement_timeout='8s'`;
    if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'LEAD_QUERY_ACCESS_REVOKED');const field=await prepareLeadFilter(tx,actor,q);
    const predicate=leadPredicate(tx,actor,q,field);
    const waitingSince=q.humanQueue ? tx`(SELECT min(${customerWaitingSince(tx)}) FROM operational_conversation cv WHERE cv.lead_id=l.id
      AND ${humanQueueConversation(tx,actor,q.humanQueue)})` : tx`NULL::timestamptz`;
    const order=byWaiting ? waitingSince : tx`l.created_at`;
    const total=q.page
      ? Number((await tx`SELECT count(*) AS total FROM lead l
         JOIN campaign ON campaign.id=l.campaign_id AND campaign.organization_id=l.organization_id
         LEFT JOIN contact c ON c.id=l.contact_id WHERE ${predicate}`)[0]!.total)
      : undefined;
    const rows=await tx`SELECT l.id,l.branch_id,l.campaign_id,l.contact_id,l.assigned_agent_id,l.lifecycle,l.version,l.source_kind,l.needs_attention_reason,l.created_at,${order}::text AS cursor_at,${waitingSince} AS waiting_since,
     automation_review_pending(l.id,l.branch_id,l.campaign_id) AS automation_review_pending,
     campaign.name AS campaign_name,c.name AS contact_name,c.phone,c.email,
     (SELECT min(f.due_at) FROM follow_up f WHERE f.lead_id=l.id AND f.status='OPEN') AS next_followup_at
     FROM lead l JOIN campaign ON campaign.id=l.campaign_id AND campaign.organization_id=l.organization_id
     LEFT JOIN contact c ON c.id=l.contact_id WHERE ${predicate} AND
      (${cursor?.timestamp??null}::text::timestamptz IS NULL OR ${ascending} AND (${order},l.id)>(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid)
       OR NOT ${ascending} AND (${order},l.id)<(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid))
     ORDER BY ${order} ${tx.unsafe(ascending?'ASC':'DESC')},l.id ${tx.unsafe(ascending?'ASC':'DESC')} LIMIT ${limit+1} OFFSET ${q.page?(q.page-1)*limit:0}`;
    const items=rows.slice(0,limit),last=items.at(-1);
    const nextCursor=rows.length>limit&&last?encodeCursor({timestamp:last.cursor_at,id:last.id}):null;
    const pagination={nextCursor,...(total===undefined?{}:{total})};
    if(!q.tableFields || !q.campaignId) return {items,...pagination};
    const table=await readCampaignTableFields(tx,actor,q.campaignId,items.map(item=>item.id as string),q.fieldColumn);
    return {tableFields:table.fields,items:items.map(item=>({...item,tableValues:table.values.get(item.id)??{}})),...pagination};
   });
  });

  app.get<{Params:{id:string}}>('/api/leads/:id/financial-summary',{schema:{params:idParam}},async(request,reply)=>{
    const actor=await principalFromRequest(request,db);
    reply.header('Cache-Control','private, no-store');
    return db.begin(async tx=>{
      await tx`SET LOCAL statement_timeout='5s'`;
      const lead=await requireLead(tx,actor,request.params.id,true);
      if(!await currentPaymentSession(tx,actor,request))throw new HttpError(403,'LEAD_ACCESS_REVOKED');
      const paymentMode=agentFinancialLiveOnly(actor)?'LIVE':'ALL';
      const items=await tx`WITH scoped AS (SELECT id,branch_id,campaign_id FROM lead WHERE id=${lead.id})
        SELECT p.mode,p.currency,sum(p.amount)::text AS amount,count(*)::text AS payments,count(p.enrolled_at)::text AS enrollments
        FROM (${reportingPayments(tx,actor,{paymentMode},'scoped')}) p
        WHERE p.lead_id=${lead.id} AND p.state='CONFIRMED' GROUP BY p.mode,p.currency ORDER BY p.mode,p.currency`;
      return {items};
    });
  });

  app.get<{Params:{id:string};Querystring:{summary?:boolean;relatedCursor?:string}}>('/api/leads/:id', { schema: { params:idParam,querystring:{type:'object',additionalProperties:false,properties:{summary:{type:'boolean'},relatedCursor:{type:'string',maxLength:256}}} } }, async (request) => {
    const actor = await principalFromRequest(request, db);
    return db.begin(async tx => {
      const lead = await requireLead(tx, actor, request.params.id, true);
      if (!await currentPaymentSession(tx, actor, request)) throw new HttpError(403, 'LEAD_ACCESS_REVOKED');
      const cursor=decodeCursor(request.query.relatedCursor);
      const boundary = request.query.summary ? null : await leadActivityBoundary(tx, lead.id, actor.role==='SUPER_ADMIN');
      const activities = request.query.summary ? undefined : await tx`SELECT id,CASE WHEN id>=COALESCE(${boundary}::bigint,0) THEN actor_user_id END AS actor_user_id,
        event_type,CASE WHEN id>=COALESCE(${boundary}::bigint,0) OR event_type='NOTE_ADDED' THEN detail ELSE '{}'::jsonb END AS detail,
        created_at FROM lead_activity a WHERE lead_id=${lead.id}
          AND (${boundary}::bigint IS NULL OR id>=${boundary}::bigint OR event_type NOT IN
            ('PAYMENT_LINK_REQUESTED','BANK_TRANSFER_REQUESTED','PAYMENT_STATE_CHANGED','ENROLLMENT_CONFIRMED','CONVERSATION_CLOSED','AI_CONTROL_RESUMED'))
          AND (${actor.role==='SUPER_ADMIN'} OR NOT transferred_activity_protected(detail))
          AND ${financialActivityVisible(tx,actor)}
        ORDER BY id DESC LIMIT 100`;
      const relatedLeads = lead.contact_id ? await tx`
        SELECT l.id,l.lifecycle,l.created_at,l.created_at::text AS cursor_at,campaign.name AS campaign_name
        FROM lead l JOIN campaign ON campaign.id=l.campaign_id AND campaign.organization_id=l.organization_id AND campaign.branch_id=l.branch_id
        WHERE l.id<>${lead.id} AND l.contact_id=${lead.contact_id} AND ${leadOperationalScope(tx,actor)}
          AND (${cursor?.timestamp??null}::text::timestamptz IS NULL OR
            (l.created_at,l.id)<(${cursor?.timestamp??null}::text::timestamptz,${cursor?.id??null}::uuid))
        ORDER BY l.created_at DESC,l.id DESC LIMIT 21` : [];
      const related=timestampPage(relatedLeads,20);
      return { lead, activities, relatedLeads:related.items, nextRelatedCursor:related.nextCursor };
    });
  });
}
