import type { FastifyInstance } from 'fastify';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { HttpError, lockCurrentSession, principalFromRequest, requireLead, requireRole, type Principal } from '../security.js';
import { answeredByHumanControl, recheckedOnHumanSend } from '../messaging/attention.js';
import { stopRequestOpen } from '../messaging/consent.js';
import { replyReadiness } from '../messaging/reply-readiness.js';
import { resolveConfiguredSender } from '../messaging/sender-resolution.js';
import { decodeCursor, timestampPage } from '../pagination.js';
import { metaMediaCapabilities } from '../media/meta-outbound.js';
import { currentPaymentSession } from '../payments/access.js';
import { assertExternalContactFinished, registerExternalContactRoutes } from './external-contact.js';

function withMediaRules(row:Record<string,unknown>) {
  const { sender_provider,...rest }=row;
  const reason=rest.needs_attention_reason as string|null;
  const conversation={...rest,attention_blocks_reply:reason!==null&&!recheckedOnHumanSend(reason)};
  if (sender_provider!=='META_WHATSAPP_CLOUD') return conversation;
  const capabilities=row.sender_capabilities as { media?:string[] };
  const profile=metaMediaCapabilities();
  return { ...conversation,sender_capabilities:{ ...capabilities,mediaProfile:profile.mediaProfile,
    mediaRules:Object.fromEntries(Object.entries(profile.mediaRules).filter(([kind])=>capabilities.media?.includes(kind))) } };
}

// An archived or ended conversation takes no reply, so there is nothing to explain.
async function withReply(tx:postgres.TransactionSql,actor:Principal,row:Record<string,unknown>) {
  const open=!row.archived && row.state!=='CLOSED';
  return {...withMediaRules(row),reply:open ? await replyReadiness(tx,actor,row.id as string) : null};
}

const idParam = { type: 'object', additionalProperties: false, required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } } } as const;
const senderAttentionReason = 'MESSAGING_SENDER_REVIEW_REQUIRED';

// Opening again also proves that a single active conversation is left.
function recheckableAttention(reason: string | null): boolean {
  return recheckedOnHumanSend(reason) || reason === 'AMBIGUOUS_ACTIVE_CONVERSATIONS';
}

async function lockConversationLead(tx:postgres.TransactionSql,actor:Principal,conversationId:string){
  const [branch]=await tx`SELECT b.id,b.active FROM branch b JOIN lead l ON l.branch_id=b.id JOIN operational_conversation cv ON cv.lead_id=l.id
    WHERE cv.id=${conversationId} AND l.organization_id=${actor.organizationId}
      AND (${actor.role==='SUPER_ADMIN'} OR l.branch_id=${actor.branchId})
      AND (${actor.role!=='AGENT'} OR l.assigned_agent_id=${actor.id}) FOR SHARE OF b`;
  if(!branch) throw new HttpError(404,'CONVERSATION_NOT_FOUND');
  if(!branch.active) throw new HttpError(409,'BRANCH_DISABLED');
  const [lead]=await tx<{id:string;branch_id:string;campaign_id:string;contact_id:string|null;lifecycle:string}[]>`SELECT l.id,l.branch_id,l.campaign_id,l.contact_id,l.lifecycle FROM operational_conversation cv
    JOIN lead l ON l.id=cv.lead_id WHERE cv.id=${conversationId} AND l.organization_id=${actor.organizationId}
      AND (${actor.role==='SUPER_ADMIN'} OR l.branch_id=${actor.branchId})
      AND (${actor.role!=='AGENT'} OR l.assigned_agent_id=${actor.id}) FOR UPDATE OF l`;
  if(!lead) throw new HttpError(404,'CONVERSATION_NOT_FOUND');
  if(lead.branch_id!==branch.id) throw new HttpError(409,'CONVERSATION_CONTEXT_CHANGED');
  return lead;
}

export function registerConversationRoutes(app: FastifyInstance, db: Database): void {
  registerExternalContactRoutes(app,db,lockConversationLead);
  app.post<{ Params: { id: string } }>('/api/leads/:id/conversations', {
    schema: { params: idParam },
  }, async (request, reply) => {
    const actor = await principalFromRequest(request, db);
    const result = await db.begin(async (tx) => {
      const lead = (await tx`SELECT l.id, l.branch_id, l.campaign_id, l.lifecycle, l.assigned_agent_id,
          c.phone_normalized FROM lead l LEFT JOIN contact c ON c.id = l.contact_id
        WHERE l.id = ${request.params.id} AND l.organization_id = ${actor.organizationId}
          AND (${actor.role === 'SUPER_ADMIN'} OR
            (${actor.role === 'MANAGER'} AND l.branch_id = ${actor.branchId}) OR
            (${actor.role === 'AGENT'} AND l.assigned_agent_id = ${actor.id})) FOR UPDATE OF l`)[0];
      if (!lead) throw new HttpError(404, 'LEAD_NOT_FOUND');
      if (!await currentPaymentSession(tx,actor,request)) throw new HttpError(403,'CONVERSATION_ACCESS_REVOKED');
      if (lead.lifecycle !== 'OPEN') throw new HttpError(409, 'LEAD_NOT_OPEN');
      if (!lead.phone_normalized || !/^\+[1-9]\d{7,14}$/.test(lead.phone_normalized))
        throw new HttpError(409, 'CONTACT_PHONE_REQUIRED');
      const prior = await tx`SELECT id, sender_id, connection_id, participant_ref, state, needs_attention_reason
        FROM operational_conversation WHERE lead_id = ${lead.id} AND channel = 'WHATSAPP' AND state <> 'CLOSED'
        ORDER BY started_at DESC, id DESC LIMIT 2`;
      if (prior.length > 1) {
        await tx`UPDATE operational_conversation SET needs_attention_reason = 'AMBIGUOUS_ACTIVE_CONVERSATIONS'
          WHERE lead_id = ${lead.id} AND channel = 'WHATSAPP' AND state <> 'CLOSED'`;
        return { blocked: 'AMBIGUOUS_ACTIVE_CONVERSATIONS' } as const;
      }
      const current = prior[0];
      if (current?.needs_attention_reason && !recheckableAttention(current.needs_attention_reason))
        return { id: current.id, senderId: current.sender_id, connectionId: current.connection_id,
          state: current.state, existing: true } as const;
      if (current && current.participant_ref !== lead.phone_normalized) {
        await tx`UPDATE operational_conversation SET needs_attention_reason = 'PARTICIPANT_CHANGED' WHERE id = ${current.id}`;
        return { blocked: 'PARTICIPANT_CHANGED' } as const;
      }
      const selection = await resolveConfiguredSender(tx, { organizationId: actor.organizationId,
        branchId: lead.branch_id, campaignId: lead.campaign_id, pinnedSenderId: current?.sender_id });
      if (!selection.sender) {
        if (current) await tx`UPDATE operational_conversation SET needs_attention_reason = ${selection.reason} WHERE id = ${current.id}`;
        else await tx`UPDATE lead SET needs_attention_reason = ${senderAttentionReason}
          WHERE id = ${lead.id} AND needs_attention_reason IS NULL`;
        return { blocked: selection.reason } as const;
      }
      if (current && current.connection_id !== selection.sender.connectionId) {
        await tx`UPDATE operational_conversation SET needs_attention_reason = 'CONNECTION_SENDER_MISMATCH' WHERE id = ${current.id}`;
        return { blocked: 'CONNECTION_SENDER_MISMATCH' } as const;
      }
      if (current) {
        if (recheckableAttention(current.needs_attention_reason))
          await tx`UPDATE operational_conversation SET needs_attention_reason = NULL WHERE id = ${current.id}`;
        return { id: current.id, senderId: current.sender_id, connectionId: current.connection_id,
          state: current.state, existing: true } as const;
      }
      const created = (await tx`INSERT INTO conversation (lead_id, connection_id, sender_id, channel,
          participant_ref, controller_type, controller_user_id, state)
        VALUES (${lead.id}, ${selection.sender.connectionId}, ${selection.sender.id}, 'WHATSAPP',
          ${lead.phone_normalized}, 'HUMAN', ${actor.id}, 'HUMAN_ACTIVE') RETURNING id`)[0]!;
      await tx`UPDATE lead SET needs_attention_reason = NULL
        WHERE id = ${lead.id} AND needs_attention_reason = ${senderAttentionReason}`;
      await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action, target_type, target_id,
        detail) VALUES (${actor.organizationId}, ${lead.branch_id}, ${actor.id}, 'CONVERSATION_OPENED',
          'CONVERSATION', ${created.id}, ${tx.json({ leadId: lead.id, senderId: selection.sender.id })})`;
      return { id: created.id, senderId: selection.sender.id, connectionId: selection.sender.connectionId,
        state: 'HUMAN_ACTIVE', existing: false } as const;
    });
    if (typeof result.blocked === 'string') throw new HttpError(409, result.blocked);
    reply.code(result.existing ? 200 : 201);
    return result;
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: number; cursor?: string } }>(
    '/api/leads/:id/conversations', { schema: { params: idParam, querystring: { type: 'object',
      additionalProperties: false, properties: { limit: { type: 'integer', minimum: 1, maximum: 100 },
        cursor: { type: 'string', maxLength: 256 } } } } }, async (request) => {
      const actor = await principalFromRequest(request, db);
      await requireLead(db, actor, request.params.id);
      const limit = request.query.limit ?? 30;
      const cursor = decodeCursor(request.query.cursor);
      const rows = await db`SELECT c.id, c.sender_id, s.display_name AS sender_name,
          s.capabilities AS sender_capabilities, ic.provider AS sender_provider, c.connection_id,
          c.channel, c.participant_ref, c.controller_type, c.controller_user_id, c.version,
          u.name AS controller_name, c.state, c.needs_attention_reason, c.started_at, c.started_at::text AS cursor_at, c.last_message_at,
          c.archived_transfer_version IS NOT NULL AS archived,origin.name AS origin_branch,prior.name AS origin_campaign,
          c.archived_transfer_version IS NULL AND COALESCE(ca.ai_config->>'enabled'='true' AND ca.messaging_config->>'enabled'='true',false) AS ai_control_enabled
        FROM conversation c JOIN lead l ON l.id = c.lead_id
        LEFT JOIN lead_branch_transfer t ON (t.lead_id,t.source_version)=(c.lead_id,c.archived_transfer_version)
        LEFT JOIN branch origin ON origin.id=t.source_branch_id LEFT JOIN campaign prior ON prior.id=t.source_campaign_id
        JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
        JOIN messaging_sender s ON s.id = c.sender_id JOIN integration_connection ic ON ic.id = c.connection_id
        LEFT JOIN user_account u ON u.id = c.controller_user_id
        WHERE c.lead_id = ${request.params.id} AND l.organization_id = ${actor.organizationId}
          AND (${actor.role === 'SUPER_ADMIN'} OR c.archived_transfer_version IS NULL)
          AND (${actor.role === 'SUPER_ADMIN'} OR
            (${actor.role === 'MANAGER'} AND l.branch_id = ${actor.branchId}) OR
            (${actor.role === 'AGENT'} AND l.assigned_agent_id = ${actor.id}))
          AND (${cursor?.timestamp ?? null}::text::timestamptz IS NULL OR
            (c.started_at, c.id) < (${cursor?.timestamp ?? null}::text::timestamptz, ${cursor?.id ?? null}::uuid))
        ORDER BY c.started_at DESC, c.id DESC LIMIT ${limit + 1}`;
      const {items,nextCursor}=timestampPage(rows,limit);
      return db.begin(async tx=>{
        const shown=[];
        for (const row of items) shown.push(await withReply(tx,actor,row));
        return {items:shown,nextCursor};
      });
    });

  app.get<{ Params: { id: string } }>('/api/conversations/:id', {
    schema: { params: idParam },
  }, async (request) => {
    const actor = await principalFromRequest(request, db);
    const conversation = (await db`SELECT c.id, c.lead_id, c.sender_id, s.display_name AS sender_name,
        s.capabilities AS sender_capabilities, ic.provider AS sender_provider,
        c.connection_id, c.channel, c.participant_ref, c.controller_type, c.controller_user_id, c.version,
        u.name AS controller_name, c.state, c.needs_attention_reason,
        c.archived_transfer_version IS NOT NULL AS archived,origin.name AS origin_branch,prior.name AS origin_campaign,
        c.archived_transfer_version IS NULL AND COALESCE(ca.ai_config->>'enabled'='true' AND ca.messaging_config->>'enabled'='true',false) AS ai_control_enabled,
        c.started_at, c.last_message_at FROM conversation c JOIN lead l ON l.id = c.lead_id
        LEFT JOIN lead_branch_transfer t ON (t.lead_id,t.source_version)=(c.lead_id,c.archived_transfer_version)
        LEFT JOIN branch origin ON origin.id=t.source_branch_id LEFT JOIN campaign prior ON prior.id=t.source_campaign_id
        JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
        JOIN messaging_sender s ON s.id = c.sender_id JOIN integration_connection ic ON ic.id = c.connection_id
        LEFT JOIN user_account u ON u.id = c.controller_user_id
        WHERE c.id = ${request.params.id} AND l.organization_id = ${actor.organizationId}
          AND (${actor.role === 'SUPER_ADMIN'} OR c.archived_transfer_version IS NULL)
        AND (${actor.role === 'SUPER_ADMIN'} OR
          (${actor.role === 'MANAGER'} AND l.branch_id = ${actor.branchId}) OR
          (${actor.role === 'AGENT'} AND l.assigned_agent_id = ${actor.id}))`)[0];
    if (!conversation) throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
    return { conversation:await db.begin(tx=>withReply(tx,actor,conversation)) };
  });

  // Reading the conversation answers its reply notice, so nobody has to clear it a second time in the notification list.
  app.post<{ Params: { id: string } }>('/api/conversations/:id/seen', { schema: { params: idParam } }, async (request) => {
    const actor = await principalFromRequest(request, db);
    return db.begin(async (tx) => {
      const [scope] = await tx`SELECT l.id AS lead_id, l.branch_id, l.campaign_id FROM operational_conversation cv JOIN lead l ON l.id = cv.lead_id
        WHERE cv.id = ${request.params.id} AND l.organization_id = ${actor.organizationId}
          AND (${actor.role === 'SUPER_ADMIN'} OR l.branch_id = ${actor.branchId})
          AND (${actor.role !== 'AGENT'} OR l.assigned_agent_id = ${actor.id})`;
      if (!scope) throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
      await tx`SELECT id FROM branch WHERE id = ${scope.branch_id} FOR SHARE`;
      await tx`SELECT id FROM lead WHERE id = ${scope.lead_id} FOR SHARE`;
      await tx`SELECT id FROM campaign WHERE id = ${scope.campaign_id} FOR SHARE`;
      await tx`SELECT id FROM operational_conversation WHERE id = ${request.params.id} FOR SHARE`;
      const session = await currentPaymentSession(tx, actor, request);
      if (!session) throw new HttpError(403, 'CONVERSATION_ACCESS_REVOKED');
      const marked = await tx`INSERT INTO notification_state (user_id, event_id, version, is_read, session_id)
        SELECT ${actor.id}, e.id, 1, true, ${session} FROM notification_event e
        LEFT JOIN notification_state s ON s.event_id = e.id AND s.user_id = ${actor.id}
        WHERE e.event_type = 'CUSTOMER_REPLIED' AND e.conversation_id = ${request.params.id} AND e.recipient_user_id = ${actor.id}
          AND NOT COALESCE(s.is_read, false) AND notification_access(e.id, ${actor.id}) ORDER BY e.id
        ON CONFLICT (user_id, event_id) DO UPDATE SET version = notification_state.version + 1, is_read = true, session_id = excluded.session_id
          WHERE NOT notification_state.is_read RETURNING event_id`;
      return { marked: marked.length };
    });
  });

  app.get<{ Params: { id: string }; Querystring: { limit?: number; before?: string } }>(
    '/api/conversations/:id/attention-reviews', { schema: { params: idParam,
      querystring: { type: 'object', additionalProperties: false, properties: {
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        before: { type: 'string', pattern: '^[1-9][0-9]{0,18}$' },
      } } } }, async (request) => {
      const actor = await principalFromRequest(request, db);
      requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
      const authorized = await db`SELECT 1 FROM conversation cv JOIN lead l ON l.id = cv.lead_id
        WHERE cv.id = ${request.params.id} AND l.organization_id = ${actor.organizationId}
          AND (${actor.role === 'SUPER_ADMIN'} OR (l.branch_id = ${actor.branchId} AND cv.archived_transfer_version IS NULL))`;
      if (!authorized.length) throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
      const limit = request.query.limit ?? 30;
      const rows = await db`SELECT r.id, r.previous_reason, r.review_note,
          r.reviewed_by, u.name AS reviewer_name, r.created_at
        FROM conversation_attention_review r JOIN user_account u ON u.id = r.reviewed_by
        JOIN conversation c ON c.id=r.conversation_id JOIN lead l ON l.id=c.lead_id
        WHERE r.conversation_id = ${request.params.id}
          AND l.organization_id=${actor.organizationId}
          AND (${actor.role==='SUPER_ADMIN'} OR (l.branch_id=${actor.branchId} AND c.archived_transfer_version IS NULL))
          AND (${request.query.before ?? null}::bigint IS NULL OR r.id < ${request.query.before ?? null}::bigint)
        ORDER BY r.id DESC LIMIT ${limit + 1}`;
      const items = rows.slice(0, limit);
      return { items, nextBefore: rows.length > limit ? items.at(-1)!.id : null };
    });

  app.post<{ Params: { id: string }; Body: { version: number; expectedReason: string;
    reviewNote: string; reviewConfirmed: true } }>(
    '/api/conversations/:id/attention/acknowledge', { schema: { params: idParam,
      body: { type: 'object', additionalProperties: false,
        required: ['version','expectedReason','reviewNote','reviewConfirmed'], properties: {
          version: { type: 'integer', minimum: 1 },
          expectedReason: { type: 'string', enum: ['SEND_OUTCOME_UNKNOWN','DELIVERY_FAILED','TEMPLATE_CHANGED'] },
          reviewNote: { type: 'string', minLength: 10, maxLength: 2000 },
          reviewConfirmed: { type: 'boolean', const: true },
        } },
    } }, async (request) => {
      const actor = await principalFromRequest(request, db);
      requireRole(actor, 'SUPER_ADMIN', 'MANAGER');
      if (request.body.reviewNote.trim().length < 10) throw new HttpError(400, 'REVIEW_NOTE_REQUIRED');
      return db.begin(async (tx) => {
        const lead = (await tx`SELECT l.id, l.branch_id FROM operational_conversation cv
          JOIN lead l ON l.id = cv.lead_id WHERE cv.id = ${request.params.id}
            AND l.organization_id = ${actor.organizationId}
            AND (${actor.role === 'SUPER_ADMIN'} OR l.branch_id = ${actor.branchId})
          FOR UPDATE OF l`)[0];
        if (!lead) throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
        if (!await currentPaymentSession(tx,actor,request)) throw new HttpError(403,'CONVERSATION_ACCESS_REVOKED');
        const current = (await tx`SELECT version, state, needs_attention_reason FROM operational_conversation
          WHERE id = ${request.params.id} FOR UPDATE`)[0]!;
        if (current.version !== request.body.version) throw new HttpError(409, 'CONVERSATION_VERSION_CONFLICT');
        if (current.state === 'CLOSED') throw new HttpError(409, 'CONVERSATION_CLOSED');
        if (current.needs_attention_reason !== request.body.expectedReason)
          throw new HttpError(409, 'ATTENTION_REASON_CHANGED');
        const reviewed = (await tx`INSERT INTO conversation_attention_review
          (conversation_id, previous_reason, review_note, reviewed_by)
          VALUES (${request.params.id}, ${request.body.expectedReason},
            ${request.body.reviewNote.trim()}, ${actor.id}) RETURNING id`)[0]!;
        if (request.body.expectedReason === 'DELIVERY_FAILED')
          await tx`UPDATE message_delivery_failure SET review_id=${reviewed.id} WHERE conversation_id=${request.params.id} AND review_id IS NULL AND recovered_at IS NULL`;
        const changed = (await tx`UPDATE operational_conversation SET needs_attention_reason = NULL,
          version = version + 1 WHERE id = ${request.params.id} RETURNING version`)[0]!;
        await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action,
          target_type, target_id, detail) VALUES (${actor.organizationId}, ${lead.branch_id},
            ${actor.id}, 'CONVERSATION_ATTENTION_REVIEWED', 'CONVERSATION', ${request.params.id},
            ${tx.json({ reviewId: reviewed.id, previousReason: request.body.expectedReason })})`;
        return { version: changed.version, reviewId: reviewed.id,
          acknowledgedReason: request.body.expectedReason };
      });
    });

  app.post<{ Params: { id: string }; Body: { version: number; reason: string } }>(
    '/api/conversations/:id/takeover', { schema: { params: idParam, body: {
      type: 'object', additionalProperties: false, required: ['version','reason'], properties: {
        version: { type: 'integer', minimum: 1 }, reason: { type: 'string', minLength: 3, maxLength: 500 },
      },
    } } }, async (request) => {
      const actor = await principalFromRequest(request, db);
      if (!request.body.reason.trim()) throw new HttpError(400, 'TAKEOVER_REASON_REQUIRED');
      return db.begin(async (tx) => {
        const lead=await lockConversationLead(tx,actor,request.params.id);
        const cv = (await tx`SELECT id, state, version, controller_type, controller_user_id,
            needs_attention_reason FROM operational_conversation WHERE id = ${request.params.id} FOR UPDATE`)[0]!;
        if (!await currentPaymentSession(tx, actor, request)) throw new HttpError(403, 'CONVERSATION_ACCESS_REVOKED');
        if (cv.state === 'CLOSED') throw new HttpError(409, 'CONVERSATION_CLOSED');
        if (cv.version !== request.body.version) throw new HttpError(409, 'CONVERSATION_VERSION_CONFLICT');
        const attention = answeredByHumanControl(cv.needs_attention_reason) ? null : cv.needs_attention_reason;
        if (cv.controller_type === 'HUMAN' && cv.controller_user_id === actor.id && cv.state === 'HUMAN_ACTIVE') {
          // Already held by this person. Only a leftover reason from before the handover is cleared.
          if (attention === cv.needs_attention_reason) return { state: cv.state, version: cv.version, existing: true };
          const kept = (await tx`UPDATE operational_conversation SET needs_attention_reason = ${attention}, version = version + 1
            WHERE id = ${cv.id} RETURNING version`)[0]!;
          return { state: cv.state, version: kept.version, existing: true };
        }
        const changed = (await tx`UPDATE operational_conversation SET controller_type = 'HUMAN',
          controller_user_id = ${actor.id}, state = 'HUMAN_ACTIVE',
          needs_attention_reason = ${attention}, version = version + 1
          WHERE id = ${cv.id} RETURNING version`)[0]!;
        await tx`INSERT INTO conversation_handoff (conversation_id, from_controller, from_user_id,
          to_controller, to_user_id, reason, requested_by)
          VALUES (${cv.id}, ${cv.controller_type}, ${cv.controller_user_id}, 'HUMAN', ${actor.id},
            ${request.body.reason.trim()}, ${actor.id})`;
        await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action,
          target_type, target_id, detail) VALUES (${actor.organizationId}, ${lead.branch_id}, ${actor.id},
            'CONVERSATION_TAKEN_OVER', 'CONVERSATION', ${cv.id},
            ${tx.json({ previousController: cv.controller_type, reason: request.body.reason.trim() })})`;
        return { state: 'HUMAN_ACTIVE', version: changed.version, existing: false };
      });
    });

  app.post<{Params:{id:string};Body:{version:number;reason:string}}>('/api/conversations/:id/close',{
    schema:{params:idParam,body:{type:'object',additionalProperties:false,required:['version','reason'],properties:{
      version:{type:'integer',minimum:1,maximum:2147483646},reason:{type:'string',minLength:3,maxLength:500},
    }}},
  },async request=>{
    const actor=await principalFromRequest(request,db);
    const reason=request.body.reason.trim();
    if(reason.length<3||/[\x00-\x1f\x7f]/.test(reason))throw new HttpError(400,'CONVERSATION_CLOSE_REASON_REQUIRED');
    return db.begin(async tx=>{
      const lead=await lockConversationLead(tx,actor,request.params.id);
      const [conversation]=await tx`SELECT id,version,state,controller_type,controller_user_id FROM operational_conversation
        WHERE id=${request.params.id} AND lead_id=${lead.id} FOR UPDATE`;
      if(!conversation||!await lockCurrentSession(tx,actor,request))throw new HttpError(403,'CONVERSATION_ACCESS_REVOKED');
      if(conversation.version!==request.body.version)throw new HttpError(409,'CONVERSATION_VERSION_CONFLICT');
      if(conversation.state!=='HUMAN_ACTIVE'||conversation.controller_type!=='HUMAN'||conversation.controller_user_id!==actor.id)
        throw new HttpError(403,'CONVERSATION_CLOSE_CONTROLLER_REQUIRED');
      await assertExternalContactFinished(tx,lead.id);
      const [closed]=await tx`UPDATE operational_conversation SET state='CLOSED',controller_type='NONE',controller_user_id=NULL,
        closed_at=clock_timestamp(),version=version+1 WHERE id=${conversation.id} RETURNING version,closed_at::text AS closed_at`;
      await tx`INSERT INTO conversation_handoff(conversation_id,from_controller,from_user_id,to_controller,reason,requested_by,created_at)
        VALUES(${conversation.id},'HUMAN',${actor.id},'NONE',${reason},${actor.id},${closed!.closed_at}::text::timestamptz)`;
      const detail={conversationId:conversation.id,reason,version:closed!.version};
      await tx`INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail)
        VALUES(${lead.id},${actor.id},'CONVERSATION_CLOSED',${tx.json(detail)})`;
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${lead.branch_id},${actor.id},'CONVERSATION_CLOSED','CONVERSATION',${conversation.id},${tx.json(detail)})`;
      return {state:'CLOSED',version:closed!.version};
    });
  });

  app.post<{Params:{id:string};Body:{version:number;reason:string}}>('/api/conversations/:id/return-to-ai',{
    schema:{params:idParam,body:{type:'object',additionalProperties:false,required:['version','reason'],properties:{
      version:{type:'integer',minimum:1,maximum:2147483646},reason:{type:'string',minLength:3,maxLength:500},
    }}},
  },async request=>{
    const actor=await principalFromRequest(request,db),reason=request.body.reason.trim();
    if(reason.length<3||/[\x00-\x1f\x7f]/.test(reason)) throw new HttpError(400,'AI_RETURN_REASON_REQUIRED');
    return db.begin(async tx=>{
      const lead=await lockConversationLead(tx,actor,request.params.id);
      const [campaign]=await tx`SELECT id,status,ai_config,messaging_config FROM campaign
        WHERE (id,branch_id,organization_id)=(${lead.campaign_id},${lead.branch_id},${actor.organizationId}) FOR SHARE`;
      const [cv]=await tx`SELECT id,version,state,controller_type,controller_user_id,channel,participant_ref,sender_id,connection_id,needs_attention_reason
        FROM operational_conversation WHERE id=${request.params.id} AND lead_id=${lead.id} FOR UPDATE`;
      if(!cv||!await currentPaymentSession(tx,actor,request)) throw new HttpError(403,'CONVERSATION_ACCESS_REVOKED');
      if(cv.version!==request.body.version) throw new HttpError(409,'CONVERSATION_VERSION_CONFLICT');
      if(lead.lifecycle!=='OPEN'||cv.state!=='HUMAN_ACTIVE'||cv.controller_type!=='HUMAN') throw new HttpError(409,'AI_RETURN_REQUIRES_HUMAN_CONTROL');
      if(actor.role==='AGENT'&&cv.controller_user_id!==actor.id) throw new HttpError(403,'AI_RETURN_CONTROLLER_REQUIRED');
      await assertExternalContactFinished(tx,lead.id);
      if(!campaign||campaign.status!=='ACTIVE'||campaign.ai_config?.enabled!==true||campaign.messaging_config?.enabled!==true)
        throw new HttpError(409,'AI_RETURN_CAMPAIGN_NOT_ENABLED');
      if(cv.needs_attention_reason) throw new HttpError(409,'AI_RETURN_ATTENTION_REQUIRED');
      const [contact]=await tx`SELECT phone_normalized FROM contact WHERE id=${lead.contact_id}
        AND organization_id=${actor.organizationId} FOR SHARE`;
      if(cv.channel!=='WHATSAPP'||!contact?.phone_normalized||contact.phone_normalized!==cv.participant_ref)
        throw new HttpError(409,'AI_RETURN_PARTICIPANT_CHANGED');
      const [consent]=await tx`SELECT status,do_not_contact FROM messaging_consent WHERE contact_id=${lead.contact_id} AND channel='WHATSAPP' FOR SHARE`;
      if(consent?.status!=='GRANTED'||consent.do_not_contact) throw new HttpError(409,'AI_RETURN_CONSENT_REQUIRED');
      if(await stopRequestOpen(tx,lead.contact_id!)) throw new HttpError(409,'STOP_REQUEST_PENDING');
      await tx`SELECT s.id FROM integration_connection ic JOIN messaging_sender s ON s.connection_id=ic.id
        WHERE s.id=${cv.sender_id} AND ic.id=${cv.connection_id} FOR SHARE OF ic,s`;
      const sender=await resolveConfiguredSender(tx,{organizationId:actor.organizationId,branchId:lead.branch_id,
        campaignId:lead.campaign_id,pinnedSenderId:cv.sender_id});
      if(!sender.sender||sender.sender.connectionId!==cv.connection_id) throw new HttpError(409,'AI_RETURN_SENDER_UNAVAILABLE');
      const [setup]=await tx`SELECT coalesce((cc.definition->'profiles'->>'CONVERSATION')::uuid,
          (bc.definition->'profiles'->>'CONVERSATION')::uuid) AS profile_id,
        (SELECT version FROM ai_knowledge_publication WHERE campaign_id=${lead.campaign_id} ORDER BY version DESC LIMIT 1) AS knowledge_version,
        ai_effective_tool_policy(${lead.branch_id},${lead.campaign_id})->'allowedTools' ? 'sendConversationMessage' AS send_allowed
        FROM campaign c LEFT JOIN ai_operational_config cc ON cc.scope='CAMPAIGN' AND cc.resource_id=c.id
        LEFT JOIN ai_operational_config bc ON bc.scope='BRANCH' AND bc.resource_id=c.branch_id WHERE c.id=${lead.campaign_id}`;
      if(!setup?.profile_id||!setup.knowledge_version||!setup.send_allowed) throw new HttpError(409,'AI_RETURN_CONFIGURATION_NOT_READY');
      await tx`SELECT p.id FROM ai_model_profile p JOIN integration_connection ic ON ic.id=p.connection_id
        WHERE p.id=${setup.profile_id} FOR SHARE OF p,ic`;
      const [profile]=await tx`SELECT ai_operational_profile_usable(${lead.branch_id},${setup.profile_id},'CONVERSATION') AS usable`;
      if(!profile?.usable) throw new HttpError(409,'AI_RETURN_CONFIGURATION_NOT_READY');
      const [updated]=await tx`UPDATE operational_conversation SET controller_type='AI',controller_user_id=NULL,state='AI_ACTIVE',version=version+1
        WHERE id=${cv.id} RETURNING version`;
      await tx`INSERT INTO conversation_handoff(conversation_id,from_controller,from_user_id,to_controller,reason,requested_by,created_at)
        VALUES(${cv.id},'HUMAN',${cv.controller_user_id},'AI',${reason},${actor.id},clock_timestamp())`;
      const detail={conversationId:cv.id,reason,previousControllerUserId:cv.controller_user_id};
      await tx`INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail)
        VALUES(${lead.id},${actor.id},'CONVERSATION_RETURNED_TO_AI',${tx.json(detail)})`;
      await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        VALUES(${actor.organizationId},${lead.branch_id},${actor.id},'CONVERSATION_RETURNED_TO_AI','CONVERSATION',${cv.id},
          ${tx.json({...detail,profileId:setup.profile_id,knowledgeVersion:setup.knowledge_version})})`;
      return {state:'AI_ACTIVE',version:updated!.version};
    });
  });
}
