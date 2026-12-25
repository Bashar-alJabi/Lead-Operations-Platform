import type postgres from 'postgres';
import { changeLeadLifecycle } from '../lead-lifecycle.js';
import type { Database } from '../db.js';
import { HttpError, type Principal } from '../security.js';
import { MediaError, parseInboundMedia } from '../media/validation.js';
import { applyStopRequest } from './stop-request.js';
import { processOneIntegrationEvent } from './event-processing.js';
import { parseInboundQuickReply } from './quick-replies.js';
import { parseTextTemplate } from './approved-template.js';
import { identityLockKeys, normalizeSourceContact } from '../contacts.js';
import { parseMetaSourceReference, type SourceReference } from './source-reference.js';
import { recordBlockedCustomerAIInbound } from '../ai/customer-inbound.js';
import { enqueueCustomerProposal } from '../ai/customer-worker.js';
import { reopenReturningConversation } from './returning-conversation.js';
import { intakeReturningLead } from './returning-lead-intake.js';

type InboundPayload = { senderExternalId: string; message: Record<string, unknown>; oversized?: { bytes: number } };
type EventRow = { id: string; connection_id: string; sender_id: string | null;
  participant_ref: string | null; payload: InboundPayload; state: string; failure_code: string | null;
  lead_id: string | null; conversation_id: string | null };

async function attention(tx: postgres.TransactionSql, id: string, reason: string) {
  await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = ${reason}
    WHERE id = ${id}`;
  return { state: 'NEEDS_ATTENTION', reason } as const;
}

export async function candidateLeads(tx: postgres.TransactionSql,
  event: { sender_id: string | null; participant_ref: string | null }, reference: SourceReference|null = null, ended = false) {
  if (!event.sender_id || !event.participant_ref) return [];
  return tx`SELECT l.id, l.branch_id, l.campaign_id, l.assigned_agent_id, l.lifecycle,
      c.name AS contact_name, ca.name AS campaign_name, b.name AS branch_name
    FROM lead l JOIN contact c ON c.id = l.contact_id
    JOIN campaign ca ON ca.id = l.campaign_id JOIN branch b ON b.id = l.branch_id
    JOIN messaging_sender s ON s.id = ${event.sender_id}
    JOIN integration_connection ic ON ic.id = s.connection_id
    WHERE l.organization_id = ic.organization_id AND (l.lifecycle = 'OPEN') = ${!ended}
      AND (ic.branch_id IS NULL OR ic.branch_id = l.branch_id)
      AND c.phone_normalized = ${event.participant_ref}
      AND (${reference === null} OR (${reference?.namespace ?? null}='META_AD' AND EXISTS
        (SELECT 1 FROM messaging_meta_ad_context(ic.organization_id, ${reference?.externalId ?? null}) ref
          WHERE ref.campaign_id=l.campaign_id)))
      AND (ca.sender_override_id = s.id OR
        (ca.sender_override_id IS NULL AND b.default_sender_id = s.id) OR
        (ca.sender_override_id IS NULL AND b.default_sender_id IS NULL
          AND ic.branch_id IS NULL AND EXISTS (SELECT 1 FROM sender_branch_binding binding
            WHERE binding.sender_id = s.id AND binding.branch_id = l.branch_id
              AND binding.allow_shared_fallback)))
    ORDER BY l.created_at DESC, l.id DESC LIMIT 101`;
}

export async function activeConversations(tx: postgres.TransactionSql,
  event: { sender_id: string|null; connection_id: string; participant_ref: string|null }, reference: SourceReference|null = null) {
  if (!event.sender_id || !event.participant_ref) return [];
  return tx`SELECT cv.id, cv.lead_id, cv.state, cv.controller_type, cv.participant_ref,
      l.branch_id,c.name AS contact_name,ca.name AS campaign_name,b.name AS branch_name
    FROM operational_conversation cv JOIN lead l ON l.id = cv.lead_id
      LEFT JOIN contact c ON c.id=l.contact_id JOIN campaign ca ON ca.id=l.campaign_id JOIN branch b ON b.id=l.branch_id
      JOIN integration_connection ic ON ic.id=cv.connection_id
    WHERE cv.connection_id = ${event.connection_id} AND cv.sender_id = ${event.sender_id}
      AND cv.participant_ref = ${event.participant_ref} AND cv.state <> 'CLOSED'
      AND l.organization_id=ic.organization_id AND (ic.branch_id IS NULL OR l.branch_id=ic.branch_id)
      AND (${reference === null} OR (${reference?.namespace ?? null}='META_AD' AND EXISTS
        (SELECT 1 FROM messaging_meta_ad_context(ic.organization_id, ${reference?.externalId ?? null}) ref
          WHERE ref.campaign_id=l.campaign_id)))
    ORDER BY cv.started_at DESC, cv.id DESC LIMIT 101`;
}

export async function hasSourceReferenceContext(tx: postgres.TransactionSql, connectionId: string, reference: SourceReference|null) {
  if (reference?.namespace !== 'META_AD') return false;
  return (await tx`SELECT 1 FROM integration_connection ic
    JOIN messaging_meta_ad_context(ic.organization_id, ${reference.externalId}) ref ON true
    JOIN campaign c ON c.id=ref.campaign_id
    WHERE ic.id=${connectionId} AND c.organization_id=ic.organization_id
      AND (ic.branch_id IS NULL OR c.branch_id=ic.branch_id) LIMIT 1`).length > 0;
}

function closedConversations(tx: postgres.TransactionSql, event: EventRow & { sender_id: string; participant_ref: string }, reference: SourceReference|null) {
  return tx`SELECT cv.id,cv.lead_id,l.lifecycle FROM operational_conversation cv JOIN lead l ON l.id=cv.lead_id
    JOIN integration_connection ic ON ic.id=cv.connection_id AND ic.organization_id=l.organization_id
    WHERE (cv.connection_id,cv.sender_id,cv.participant_ref)=(${event.connection_id},${event.sender_id},${event.participant_ref})
      AND cv.channel='WHATSAPP' AND cv.state='CLOSED' AND (ic.branch_id IS NULL OR ic.branch_id=l.branch_id)
      AND (${reference===null} OR (${reference?.namespace??null}='META_AD' AND EXISTS(SELECT 1
        FROM messaging_meta_ad_context(l.organization_id,${reference?.externalId??null}) ref WHERE ref.campaign_id=l.campaign_id)))
    ORDER BY l.lifecycle='OPEN' DESC LIMIT 2`;
}

const e164 = /^\+[1-9]\d{7,14}$/;
export const providerUserPattern = /^[A-Za-z0-9._-]{3,160}$/;

// Some callbacks name the customer only by a business-scoped ID. The phone comes from an earlier signed event that
// carried both, or from a manager who confirmed it. It is never guessed.
async function resolveParticipant(tx: postgres.TransactionSql, event: EventRow,
  decision?: InboundDecision): Promise<string | null> {
  const user = event.payload?.message?.from_user_id;
  if (event.participant_ref || typeof user !== 'string' || !providerUserPattern.test(user)) return event.participant_ref;
  let link = (await tx`SELECT participant_ref,conflicted_at FROM messaging_participant_identity
    WHERE connection_id=${event.connection_id} AND provider_user_id=${user} FOR SHARE`)[0];
  if (decision?.participant) {
    if (!e164.test(decision.participant.phone)) throw new HttpError(400, 'INBOUND_PHONE_INVALID');
    if (decision.participant.reason.trim().length < 3) throw new HttpError(400, 'REVIEW_REASON_REQUIRED');
    if (!link) {
      link = (await tx`INSERT INTO messaging_participant_identity(connection_id,provider_user_id,participant_ref,method,source_event_id,confirmed_by)
        VALUES(${event.connection_id},${user},${decision.participant.phone},'STAFF_CONFIRMED',${event.id},${decision.actor.id})
        ON CONFLICT DO NOTHING RETURNING participant_ref,conflicted_at`)[0];
      if (link) await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
        SELECT organization_id,branch_id,${decision.actor.id},'INBOUND_PARTICIPANT_CONFIRMED','INTEGRATION_EVENT',${event.id},
          ${tx.json({ participantLast4: decision.participant.phone.slice(-4), reason: decision.participant.reason.trim() })}
        FROM integration_connection WHERE id=${event.connection_id}`;
    }
    if (!link || link.conflicted_at || link.participant_ref !== decision.participant.phone)
      throw new HttpError(409, 'INBOUND_PHONE_CONFLICT');
  }
  if (!link || link.conflicted_at) return null;
  await tx`UPDATE integration_event SET participant_ref=${link.participant_ref} WHERE id=${event.id}`;
  return link.participant_ref;
}
async function rememberParticipant(tx: postgres.TransactionSql, event: EventRow & { participant_ref: string }): Promise<void> {
  const user = event.payload?.message?.from_user_id;
  if (typeof user !== 'string' || !providerUserPattern.test(user)) return;
  const inserted = await tx`INSERT INTO messaging_participant_identity(connection_id,provider_user_id,participant_ref,method,source_event_id)
    VALUES(${event.connection_id},${user},${event.participant_ref},'SIGNED_EVENT',${event.id}) ON CONFLICT DO NOTHING RETURNING 1`;
  // Two phones for one ID: stop using the link. Messages without a phone go to review instead of a guess.
  if (!inserted.length) await tx`UPDATE messaging_participant_identity SET conflicted_at=clock_timestamp()
    WHERE connection_id=${event.connection_id} AND provider_user_id=${user} AND participant_ref<>${event.participant_ref}
      AND conflicted_at IS NULL`;
}

export type InboundDecision = { actor: Principal; leadId?: string; conversationId?: string;
  participant?: { phone: string; reason: string };
  // The reviewer's session, when the chosen Lead has ended and must be reopened in the same step.
  reopenSession?: string };
type InboundResult = { state: string; reason?: string; leadId?: string; conversationId?: string; messageId?: string; existing?: boolean };

export async function processInboundEvent(tx: postgres.TransactionSql, eventId: string, decision?: InboundDecision): Promise<InboundResult> {
  const result = await attachInboundEvent(tx, eventId, decision);
  // A clear request to stop counts even while a manager still has to choose where the message belongs.
  if (result.state === 'NEEDS_ATTENTION') await recordUnattachedStop(tx, eventId);
  return result;
}

async function recordUnattachedStop(tx: postgres.TransactionSql, eventId: string): Promise<void> {
  const [event] = await tx`SELECT e.participant_ref, e.payload->'message' AS message, ic.organization_id, ic.branch_id
    FROM integration_event e JOIN integration_connection ic ON ic.id = e.connection_id WHERE e.id = ${eventId}`;
  const body = event?.message?.type === 'button' ? event.message.button?.text : event?.message?.text?.body;
  if (!event?.participant_ref || typeof body !== 'string') return;
  const contacts = await tx`SELECT id FROM contact WHERE organization_id = ${event.organization_id}
    AND phone_normalized = ${event.participant_ref} LIMIT 2`;
  if (contacts.length === 1) await applyStopRequest(tx, { organizationId: event.organization_id, branchId: event.branch_id,
    contactId: contacts[0]!.id, eventId, conversationId: null, messageId: null, body });
}

async function attachInboundEvent(tx: postgres.TransactionSql, eventId: string, decision?: InboundDecision): Promise<InboundResult> {
  const stored = (await tx`SELECT id, connection_id, sender_id, participant_ref, payload,
      event_kind, state, failure_code, lead_id, conversation_id
    FROM integration_event WHERE id = ${eventId} FOR UPDATE`)[0] as (EventRow & { event_kind: string }) | undefined;
  if (!stored || stored.event_kind !== 'INBOUND_MESSAGE') throw new HttpError(404, 'INBOUND_EVENT_NOT_FOUND');
  if (stored.state === 'PROCESSED') {
    if (decision && decision.conversationId && decision.conversationId !== stored.conversation_id)
      throw new HttpError(409, 'INBOUND_ALREADY_RESOLVED');
    if (decision && decision.leadId && decision.leadId !== stored.lead_id)
      throw new HttpError(409, 'INBOUND_ALREADY_RESOLVED');
    return { state: 'PROCESSED', leadId: stored.lead_id!, conversationId: stored.conversation_id!, existing: true };
  }
  if (stored.state === 'IGNORED') throw new HttpError(409, 'INBOUND_ALREADY_IGNORED');
  if (stored.state === 'FAILED') throw new HttpError(409, 'EVENT_RETRY_REQUIRED');
  if (!stored.sender_id) return attention(tx, stored.id, 'SENDER_OR_PARTICIPANT_UNRESOLVED');
  const participant = await resolveParticipant(tx, stored, decision);
  // Only a customer with a provider ID can be linked to a confirmed phone. Without either, nobody can be named safely.
  if (!participant) return attention(tx, stored.id, stored.payload.message?.from_user_id
    ? 'PARTICIPANT_PHONE_UNAVAILABLE' : 'SENDER_OR_PARTICIPANT_UNRESOLVED');
  if (!e164.test(participant)) return attention(tx, stored.id, 'SENDER_OR_PARTICIPANT_UNRESOLVED');
  const event = { ...stored, sender_id: stored.sender_id, participant_ref: participant };
  const organization = (await tx`SELECT organization_id FROM integration_connection WHERE id=${event.connection_id}`)[0];
  if (!organization) return attention(tx, event.id, 'SENDER_OR_PARTICIPANT_UNRESOLVED');
  // Same identity mutex as Contact edits and Source intake; re-read authority after any wait.
  for (const key of identityLockKeys(organization.organization_id, normalizeSourceContact({ phone:event.participant_ref })!))
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
  // Rows are locked in the order of the OF list: Connection before Sender, everywhere.
  const sender = (await tx`SELECT s.id, s.connection_id, s.active, s.operator_enabled,
      ic.organization_id, ic.branch_id, ic.status AS connection_status
    FROM integration_connection ic JOIN messaging_sender s ON s.connection_id = ic.id
    WHERE s.id = ${event.sender_id} AND ic.id = ${event.connection_id} FOR SHARE OF ic,s`)[0];
  if (!sender) return attention(tx, event.id, 'SENDER_OR_PARTICIPANT_UNRESOLVED');
  await rememberParticipant(tx, event);
  if (sender.connection_status === 'DISABLED') return attention(tx, event.id, 'CONNECTION_DISABLED');
  if (!sender.active || !sender.operator_enabled) return attention(tx, event.id, 'SENDER_DISABLED');
  const message = event.payload?.message;
  if (!message || typeof message.id !== 'string' || !message.id || message.id.length > 255)
    return attention(tx, event.id, 'INBOUND_PAYLOAD_INVALID');
  if (event.payload.oversized) return attention(tx, event.id, 'INBOUND_CONTENT_TOO_LARGE');
  let sourceReference: SourceReference|null;
  try { sourceReference=parseMetaSourceReference(message); }
  catch { return attention(tx,event.id,'INBOUND_SOURCE_REFERENCE_INVALID'); }
  const knownSourceReference=await hasSourceReferenceContext(tx,event.connection_id,sourceReference);
  let body: string; let attachmentId: string | null = null;
  const quickReply=message.type==='button' ? parseInboundQuickReply(message) : null;
  if (message.type==='button' && !quickReply) return attention(tx,event.id,'QUICK_REPLY_PAYLOAD_INVALID');
  if (message.type === 'text' && message.text && typeof message.text === 'object'
    && typeof (message.text as Record<string, unknown>).body === 'string'
    && (message.text as { body: string }).body.trim()
    && (message.text as { body: string }).body.length <= 20000) {
    body = (message.text as { body: string }).body;
  } else if (quickReply) { body=quickReply.body; }
  else {
    let media;
    try { media = parseInboundMedia(message); }
    catch (error) { return attention(tx, event.id, error instanceof MediaError ? error.code : 'MEDIA_PAYLOAD_INVALID'); }
    if (!media) return attention(tx, event.id, 'INBOUND_CONTENT_UNSUPPORTED');
    const attachment = (await tx`INSERT INTO message_attachment (integration_event_id, media_kind,
      provider_media_id, declared_mime, expected_sha256)
      VALUES (${event.id}, ${media.kind}, ${media.providerId}, ${media.mime}, ${media.sha256})
      ON CONFLICT (integration_event_id) DO NOTHING RETURNING id`)[0]
      ?? (await tx`SELECT id FROM message_attachment WHERE integration_event_id = ${event.id}`)[0]!;
    attachmentId = attachment.id; body = media.caption;
  }
  const timestamp = typeof message.timestamp === 'string' && /^\d{10,11}$/.test(message.timestamp)
    ? new Date(Number(message.timestamp) * 1000) : new Date();
  const contextId = message.context && typeof message.context === 'object'
    ? (message.context as { id?: unknown }).id : null;
  if (contextId != null && (typeof contextId !== 'string' || !contextId || contextId.length > 255))
    return attention(tx, event.id, 'INBOUND_CONTEXT_INVALID');

  let conversationId = decision?.conversationId ?? null;
  let leadId = decision?.leadId ?? null;
  let providerContext = false;
  let returningLead = false;
  let sourceEvidence: postgres.Row|null = null;
  if (decision) {
    if (Boolean(conversationId) === Boolean(leadId)) throw new HttpError(400, 'INBOUND_TARGET_REQUIRED');
    if (decision.actor.organizationId !== sender.organization_id
      || (decision.actor.role === 'MANAGER' && sender.branch_id !== decision.actor.branchId))
      throw new HttpError(404, 'INBOUND_EVENT_NOT_FOUND');
    const currentActor=(await tx`SELECT 1 FROM user_account WHERE id=${decision.actor.id} AND active
      AND organization_id=${sender.organization_id} AND role=${decision.actor.role}
      AND (role='SUPER_ADMIN' OR (role='MANAGER' AND branch_id=${decision.actor.branchId})) FOR SHARE`)[0];
    if (!currentActor) throw new HttpError(403,'INBOUND_REVIEW_ACCESS_DENIED');
    if (decision.reopenSession) {
      const [ended]=await tx`SELECT l.id FROM lead l JOIN contact c ON c.id=l.contact_id WHERE l.id=${leadId}
        AND l.organization_id=${sender.organization_id} AND (${sender.branch_id}::uuid IS NULL OR l.branch_id=${sender.branch_id})
        AND c.phone_normalized=${event.participant_ref} FOR UPDATE OF l`;
      if (!ended) throw new HttpError(404,'LEAD_NOT_FOUND');
      await changeLeadLifecycle(tx,ended.id,'OPEN',decision.actor.id,decision.reopenSession);
    }
  }
  if (quickReply) {
    const prior=(await tx`SELECT prior.id,prior.provider_message_id,prior.template_snapshot,
        cv.id AS conversation_id,cv.lead_id,cv.archived_transfer_version
      FROM conversation_message prior JOIN conversation cv ON cv.id=prior.conversation_id
      WHERE prior.id=${quickReply.messageId} AND prior.direction='OUTBOUND' AND prior.message_kind='TEMPLATE'
        AND prior.connection_id=${event.connection_id} AND prior.sender_id=${event.sender_id}
        AND cv.participant_ref=${event.participant_ref}`)[0];
    if (!prior) return attention(tx,event.id,'QUICK_REPLY_REFERENCE_NOT_FOUND');
    if (prior.archived_transfer_version) return attention(tx,event.id,'TRANSFERRED_CONVERSATION');
    const parsed=parseTextTemplate(prior.template_snapshot?.components);const button=parsed?.buttons[quickReply.index];
    if (!button || button.type!=='QUICK_REPLY' || button.text!==body
      || prior.template_snapshot?.quickReplyPayloads?.[quickReply.index]!==quickReply.payload)
      return attention(tx,event.id,'QUICK_REPLY_REFERENCE_MISMATCH');
    if (!prior.provider_message_id) return attention(tx,event.id,'QUICK_REPLY_REFERENCE_PENDING');
    if (contextId && contextId!==prior.provider_message_id) return attention(tx,event.id,'QUICK_REPLY_CONTEXT_MISMATCH');
    if (decision && ((conversationId && conversationId!==prior.conversation_id) || (leadId && leadId!==prior.lead_id)))
      throw new HttpError(409,'INBOUND_CONTEXT_TARGET_CONFLICT');
    conversationId=prior.conversation_id;leadId=prior.lead_id;providerContext=true;
  }
  if (contextId) {
    const references = await tx`SELECT cv.id, cv.lead_id, cv.state, cv.participant_ref,cv.archived_transfer_version
      FROM conversation_message prior JOIN conversation cv ON cv.id = prior.conversation_id
      WHERE prior.connection_id = ${event.connection_id} AND prior.sender_id = ${event.sender_id}
        AND prior.provider_message_id = ${contextId} LIMIT 2`;
    if (references.length > 1) return attention(tx, event.id, 'AMBIGUOUS_CONTEXT');
    if (references.length === 1) {
      if (references[0]!.participant_ref !== event.participant_ref)
        return attention(tx, event.id, 'CONTEXT_PARTICIPANT_MISMATCH');
      if (references[0]!.archived_transfer_version) return attention(tx,event.id,'TRANSFERRED_CONVERSATION');
      if (decision && ((conversationId && conversationId !== references[0]!.id)
        || (leadId && leadId !== references[0]!.lead_id)))
        throw new HttpError(409, 'INBOUND_CONTEXT_TARGET_CONFLICT');
      if (!decision) {
        conversationId = references[0]!.id; leadId = references[0]!.lead_id;
      } else if (references[0]!.state==='CLOSED') {
        return attention(tx,event.id,'CLOSED_CONVERSATION');
      }
      providerContext=true;
    }
  }
  if (!conversationId && !leadId) {
    if (sourceReference && !knownSourceReference)
      return attention(tx,event.id,'SOURCE_REFERENCE_UNRESOLVED');
    if (!knownSourceReference && (await tx`SELECT 1 FROM conversation WHERE
      (connection_id,sender_id,participant_ref)=(${event.connection_id},${event.sender_id},${event.participant_ref})
      AND archived_transfer_version IS NOT NULL LIMIT 1`).length)
      return attention(tx,event.id,'TRANSFERRED_CONVERSATION');
    const active = await activeConversations(tx, event, sourceReference);
    if (active.length > 1) return attention(tx, event.id, 'MULTIPLE_ACTIVE_CONVERSATIONS');
    if (active.length === 1) { conversationId = active[0]!.id; leadId = active[0]!.lead_id; }
    else {
      const leads = await candidateLeads(tx, event, sourceReference);
      const threads=await closedConversations(tx,event,sourceReference);
      // The only open Lead is where the customer belongs: threads of Leads that have ended do not compete with it.
      const closed=leads.length===1 ? threads.filter(row=>row.lifecycle==='OPEN') : threads;
      if(closed.length>1)return attention(tx,event.id,'MULTIPLE_RETURNING_CONVERSATIONS');
      if(leads.length>1)return attention(tx,event.id,'MULTIPLE_ACTIVE_LEADS');
      if(closed[0] && leads.some(lead=>lead.id!==closed[0]!.lead_id))
        return attention(tx,event.id,'MULTIPLE_RETURNING_CONVERSATIONS');
      if(closed[0]){conversationId=closed[0].id;leadId=closed[0].lead_id;}
      else if (leads.length === 1) leadId=leads[0]!.id;
      else {
        const candidates = await tx`SELECT candidate.lead_id,candidate.lifecycle,p.definition->'returningContact'->>'closedLead' AS action
          FROM returning_unthreaded_candidates(${event.id}) candidate JOIN lead l ON l.id=candidate.lead_id
          LEFT JOIN ai_behavior_policy p ON (p.scope,p.resource_id,p.branch_id)=('CAMPAIGN',l.campaign_id,l.branch_id)`;
        if (candidates.length > 1) return attention(tx,event.id,'MULTIPLE_RETURNING_LEADS');
        const candidate = candidates[0];
        if (!candidate) return attention(tx,event.id,'NO_UNIQUE_LEAD');
        if (candidate.lifecycle === 'ARCHIVED') return attention(tx,event.id,'ARCHIVED_LEAD_REQUIRES_REVIEW');
        if (candidate.lifecycle !== 'CLOSED') return attention(tx,event.id,'NO_UNIQUE_LEAD');
        if (candidate.action==='CREATE_NEW') {
          const intake=await intakeReturningLead(tx,event.id,{leadId:candidate.lead_id});
          if ('block' in intake) return attention(tx,event.id,intake.block);
          leadId=intake.leadId;
          conversationId=intake.conversationId;
        } else {
          const [check] = await tx`SELECT returning_first_thread_reason(${event.id},${candidate.lead_id}) AS reason`;
          if (check!.reason) return attention(tx,event.id,check!.reason);
          const [thread] = await tx`INSERT INTO messaging_returning_first_thread(event_id,lead_id)
            VALUES(${event.id},${candidate.lead_id}) RETURNING conversation_id`;
          leadId=candidate.lead_id;
          conversationId=thread!.conversation_id;
        }
      }
    }
  }
  if (conversationId) {
    if(!decision&&knownSourceReference){
      // Take routing's parent locks before the old Lead if this inbound could create a successor.
      await tx`SELECT b.id FROM operational_conversation cv JOIN lead l ON l.id=cv.lead_id JOIN branch b ON b.id=l.branch_id
        JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
        JOIN ai_behavior_policy p ON p.scope='CAMPAIGN' AND (p.resource_id,p.branch_id)=(ca.id,b.id)
        WHERE cv.id=${conversationId} AND (cv.connection_id,cv.sender_id,cv.participant_ref)=(${event.connection_id},${event.sender_id},${event.participant_ref})
          AND l.organization_id=${sender.organization_id} AND (${sender.branch_id}::uuid IS NULL OR l.branch_id=${sender.branch_id})
          AND l.lifecycle='CLOSED' AND p.definition->'returningContact'->>'closedLead'='CREATE_NEW' FOR NO KEY UPDATE OF b,ca`;
    }
    // All conversation mutations take Lead before Conversation, including reassignment.
    await tx`SELECT l.id FROM lead l JOIN operational_conversation cv ON cv.lead_id=l.id
      WHERE cv.id=${conversationId} AND cv.connection_id=${event.connection_id} AND cv.sender_id=${event.sender_id}
        AND cv.participant_ref=${event.participant_ref} AND l.organization_id=${sender.organization_id}
        AND (${sender.branch_id}::uuid IS NULL OR l.branch_id=${sender.branch_id}) FOR UPDATE OF l`;
    const cv = (await tx`SELECT cv.id, cv.lead_id, cv.state, l.branch_id,l.campaign_id,l.lifecycle
      FROM operational_conversation cv JOIN lead l ON l.id = cv.lead_id
      WHERE cv.id = ${conversationId} AND cv.connection_id = ${event.connection_id}
        AND cv.sender_id = ${event.sender_id} AND cv.participant_ref = ${event.participant_ref}
        AND l.organization_id=${sender.organization_id}
        AND (${sender.branch_id}::uuid IS NULL OR l.branch_id=${sender.branch_id}) FOR UPDATE OF cv`)[0];
    if (!cv) return attention(tx, event.id, 'CONVERSATION_NOT_AVAILABLE');
    if (decision?.actor.role === 'MANAGER' && cv.branch_id !== decision.actor.branchId)
      throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
    leadId = cv.lead_id;
    sourceEvidence = knownSourceReference ? (await tx`SELECT ref.* FROM lead l
      JOIN messaging_meta_ad_context(l.organization_id,${sourceReference!.externalId}) ref ON ref.campaign_id=l.campaign_id
      WHERE l.id=${leadId} ORDER BY ref.evidence_kind DESC,ref.evidence_id LIMIT 1`)[0] ?? null : null;
    if (knownSourceReference && !sourceEvidence) return attention(tx,event.id,'SOURCE_REFERENCE_TARGET_CONFLICT');
    if(cv.lifecycle==='ARCHIVED')return attention(tx,event.id,'ARCHIVED_LEAD_REQUIRES_REVIEW');
    if(cv.lifecycle==='CLOSED'){
      if(decision)return attention(tx,event.id,'CLOSED_LEAD_REQUIRES_REVIEW');
      const [policy]=await tx`SELECT definition->'returningContact'->>'closedLead' AS action FROM ai_behavior_policy
        WHERE scope='CAMPAIGN' AND resource_id=${cv.campaign_id} AND branch_id=${cv.branch_id}`;
      if(policy?.action==='CREATE_NEW'){
        if(!sourceEvidence||quickReply)return attention(tx,event.id,'NEW_LEAD_TRUSTED_CONTEXT_REQUIRED');
        const intake=await intakeReturningLead(tx,event.id,{conversationId:cv.id});
        if('block' in intake)return attention(tx,event.id,intake.block);
        leadId=intake.leadId;conversationId=intake.conversationId;
      } else {
        if(!(await tx`SELECT 1 FROM verified_returning_lead(${event.id},${cv.id})`).length)
          return attention(tx,event.id,'CLOSED_LEAD_REQUIRES_REVIEW');
        returningLead=true;
      }
    } else if(cv.state==='CLOSED'){
      if(decision)return attention(tx,event.id,'CLOSED_CONVERSATION');
      const block=await reopenReturningConversation(tx,{eventId:event.id,conversationId:cv.id,leadId:cv.lead_id,
        organizationId:sender.organization_id,branchId:cv.branch_id,campaignId:cv.campaign_id,
        senderId:event.sender_id,connectionId:event.connection_id});
      if(block)return attention(tx,event.id,block);
    }
  } else {
    if (!leadId) return attention(tx, event.id, 'NO_UNIQUE_LEAD');
    const lead = (await tx`SELECT l.id, l.branch_id, l.assigned_agent_id, u.active AS agent_active
      FROM lead l LEFT JOIN user_account u ON u.id = l.assigned_agent_id
      WHERE l.id = ${leadId} AND l.organization_id = ${sender.organization_id}
        AND l.lifecycle = 'OPEN' FOR UPDATE OF l`)[0];
    if (!lead) return attention(tx, event.id, 'LEAD_NOT_AVAILABLE');
    if (decision?.actor.role === 'MANAGER' && lead.branch_id !== decision.actor.branchId)
      throw new HttpError(404, 'LEAD_NOT_FOUND');
    const eligible = await tx`SELECT l.id FROM lead l JOIN contact c ON c.id=l.contact_id
      JOIN campaign ca ON ca.id=l.campaign_id JOIN branch b ON b.id=l.branch_id
      WHERE l.id=${leadId} AND l.organization_id=${sender.organization_id}
        AND (${sender.branch_id}::uuid IS NULL OR l.branch_id=${sender.branch_id})
        AND c.phone_normalized=${event.participant_ref}
        AND (ca.sender_override_id=${event.sender_id} OR (ca.sender_override_id IS NULL AND b.default_sender_id=${event.sender_id})
          OR (ca.sender_override_id IS NULL AND b.default_sender_id IS NULL AND ${sender.branch_id}::uuid IS NULL
            AND EXISTS (SELECT 1 FROM sender_branch_binding binding WHERE binding.sender_id=${event.sender_id}
              AND binding.branch_id=l.branch_id AND binding.allow_shared_fallback)))`;
    if (!eligible.length)
      return attention(tx, event.id, 'LEAD_SENDER_SCOPE_MISMATCH');
    sourceEvidence = knownSourceReference ? (await tx`SELECT ref.* FROM lead l
      JOIN messaging_meta_ad_context(l.organization_id,${sourceReference!.externalId}) ref ON ref.campaign_id=l.campaign_id
      WHERE l.id=${leadId} ORDER BY ref.evidence_kind DESC,ref.evidence_id LIMIT 1`)[0] ?? null : null;
    if (knownSourceReference && !sourceEvidence)
      return attention(tx,event.id,'SOURCE_REFERENCE_TARGET_CONFLICT');
    const pinned = await tx`SELECT id, sender_id, connection_id, participant_ref FROM operational_conversation
      WHERE lead_id = ${leadId} AND channel = 'WHATSAPP' AND state <> 'CLOSED'
      ORDER BY started_at DESC, id DESC LIMIT 2`;
    if (pinned.length > 1) return attention(tx, event.id, 'MULTIPLE_ACTIVE_CONVERSATIONS');
    if (pinned.length === 1) {
      if (pinned[0]!.sender_id !== event.sender_id || pinned[0]!.connection_id !== event.connection_id
        || pinned[0]!.participant_ref !== event.participant_ref)
        return attention(tx, event.id, 'PINNED_SENDER_MISMATCH');
      conversationId = pinned[0]!.id;
    } else {
      const human = lead.assigned_agent_id && lead.agent_active ? lead.assigned_agent_id : null;
      const created = (await tx`INSERT INTO conversation (lead_id, connection_id, sender_id, channel,
        participant_ref, controller_type, controller_user_id, state, needs_attention_reason)
        VALUES (${leadId}, ${event.connection_id}, ${event.sender_id}, 'WHATSAPP',
          ${event.participant_ref}, ${human ? 'HUMAN' : 'NONE'}, ${human},
          ${human ? 'HUMAN_ACTIVE' : 'WAITING_FOR_HUMAN'},
          ${human ? null : 'NO_HUMAN_CONTROLLER'}) RETURNING id`)[0]!;
      conversationId = created.id;
      await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action,
        target_type, target_id, detail) VALUES (${sender.organization_id}, ${lead.branch_id},
          ${decision?.actor.id ?? null}, 'INBOUND_CONVERSATION_OPENED', 'CONVERSATION',
          ${conversationId}, ${tx.json({ leadId, eventId: event.id })})`;
    }
  }
  const inserted = await tx`INSERT INTO conversation_message (conversation_id, connection_id,
    sender_id, direction, author_type, body, provider_message_id, delivery_state, received_at,
    message_kind, attachment_id,reply_to_message_id,reply_button_index,source_event_id,source_reference)
    VALUES (${conversationId}, ${event.connection_id}, ${event.sender_id}, 'INBOUND', 'CUSTOMER',
      ${body}, ${message.id}, 'RECEIVED', ${timestamp}, ${attachmentId ? 'ATTACHMENT' : 'TEXT'}, ${attachmentId},
      ${quickReply?.messageId ?? null},${quickReply?.index ?? null},${event.id},${sourceReference ? tx.json(sourceReference) : null})
    ON CONFLICT DO NOTHING RETURNING id`;
  const existing = inserted.length ? null : (await tx`SELECT id, conversation_id FROM conversation_message
    WHERE connection_id = ${event.connection_id} AND provider_message_id = ${message.id}`)[0];
  if (existing && existing.conversation_id !== conversationId)
    throw new HttpError(409, 'INBOUND_MESSAGE_ALREADY_ATTACHED');
  // The customer writing again reopens the reply window, so a message that needed a template no longer holds the conversation.
  await tx`UPDATE operational_conversation SET last_message_at = GREATEST(coalesce(last_message_at, ${timestamp}), ${timestamp}),
    needs_attention_reason = CASE WHEN controller_type <> 'AI' THEN NULLIF(needs_attention_reason,'TEMPLATE_REQUIRED') ELSE needs_attention_reason END
    WHERE id=${conversationId}`;
  await tx`UPDATE integration_event SET state = 'PROCESSED', failure_code = NULL,
    lead_id = ${leadId}, conversation_id = ${conversationId}, resolved_by = ${decision?.actor.id ?? null},
    resolved_at = now() WHERE id = ${event.id}`;
  if(returningLead)await tx`INSERT INTO messaging_returning_lead_reopen(event_id,conversation_id)
    VALUES(${event.id},${conversationId})`;
  const messageId = inserted[0]?.id as string | undefined;
  const subject = messageId ? (await tx`SELECT organization_id, branch_id, contact_id FROM lead WHERE id = ${leadId}`)[0]! : null;
  const stopped = subject !== null && await applyStopRequest(tx, { organizationId: subject.organization_id, branchId: subject.branch_id,
    contactId: subject.contact_id, eventId: event.id, conversationId, messageId: messageId!, body });
  // Preserve active AI only for a newly eligible implemented tool path. Diagnostic attention never grants execution.
  const admission=stopped ? {after_return:false,allowed:false} : (await tx`WITH source AS (SELECT ai_customer_proposal_context(${event.id}) AS context)
    SELECT ai_inbound_after_control_return(${event.id}) AS after_return,
      ai_qualification_admissible(context) OR ai_handoff_admissible(context) OR ai_send_admissible(context) AS allowed FROM source`)[0]!;
  if (admission.after_return && !admission.allowed) await tx`UPDATE operational_conversation SET
    -- Fresh diagnostic work may replace a processing diagnostic, never an unknown send or operational safety stop.
    needs_attention_reason = CASE WHEN controller_type = 'AI' AND (needs_attention_reason IS NULL OR
      needs_attention_reason IN ('AI_PROCESSING_NOT_READY','AI_CUSTOMER_CONTEXT_TOO_LARGE','AI_QUEUE_BACKPRESSURE')) THEN 'AI_PROCESSING_NOT_READY'
      ELSE needs_attention_reason END,
    state = CASE WHEN controller_type = 'AI' THEN 'AI_HANDOFF_REQUIRED' ELSE state END
    WHERE id = ${conversationId}`;
  if(admission.after_return){
    const trace=await recordBlockedCustomerAIInbound(tx,event.id);
    if(trace&&!trace.duplicate) await enqueueCustomerProposal(tx,event.id);
  }
  await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action,
    target_type, target_id, detail) SELECT l.organization_id, l.branch_id,
      ${decision?.actor.id ?? null}, 'INBOUND_MESSAGE_ATTACHED', 'MESSAGE', ${inserted[0]?.id ?? existing?.id},
      ${tx.json({ eventId: event.id, conversationId,
        resolutionBasis: decision ? 'MANUAL_REVIEW' : providerContext ? 'PROVIDER_CONTEXT' : sourceReference ? 'SOURCE_REFERENCE' : 'PARTICIPANT',
        sourceReference:sourceReference ? { namespace:sourceReference.namespace,externalId:sourceReference.externalId } : null,
        sourceEvidence:sourceEvidence ?? null })} FROM lead l WHERE l.id = ${leadId}`;
  return { state: 'PROCESSED', leadId: leadId!, conversationId: conversationId!,
    messageId: inserted[0]?.id ?? existing?.id, existing: Boolean(existing) };
}

export async function processOneInboundEvent(db: Database): Promise<boolean> {
  return processOneIntegrationEvent(db, 'INBOUND_MESSAGE', processInboundEvent);
}
