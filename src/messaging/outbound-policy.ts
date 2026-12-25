import type postgres from 'postgres';
import { HttpError, type Principal } from '../security.js';
import { recheckedOnHumanSend, staffMayAnswer } from './attention.js';
import { evaluateSend, type SendAuthor } from './policy.js';
import { resolveConfiguredSender } from './sender-resolution.js';

type ApprovedScope = { organizationId: string; branchId: string; campaignId: string; leadId: string };
async function loadOutboundScope(tx: postgres.TransactionSql, conversationId: string, actor: Principal | null, approved: ApprovedScope | null, lock = true) {
  const scope = (await tx`SELECT l.id AS lead_id, l.organization_id, l.branch_id, l.campaign_id,
      l.contact_id, l.assigned_agent_id, l.lifecycle, ct.phone_normalized,
      b.active AS branch_active, b.timezone, COALESCE(ca.follow_up_timezone,b.timezone) AS follow_up_timezone, b.messaging_window,
      ca.status AS campaign_status, ca.messaging_config, ca.messaging_policy
    FROM operational_conversation cv JOIN lead l ON l.id = cv.lead_id
    LEFT JOIN contact ct ON ct.id = l.contact_id JOIN branch b ON b.id = l.branch_id
    JOIN campaign ca ON ca.id = l.campaign_id
    WHERE cv.id = ${conversationId} AND l.organization_id = ${actor?.organizationId ?? approved?.organizationId ?? null}
      AND ((${actor !== null} AND (${actor?.role === 'SUPER_ADMIN'} OR
        (${actor?.role === 'MANAGER'} AND l.branch_id = ${actor?.branchId ?? null}) OR
        (${actor?.role === 'AGENT'} AND l.assigned_agent_id = ${actor?.id ?? null}))) OR
        (${approved !== null} AND l.id=${approved?.leadId ?? null} AND l.branch_id=${approved?.branchId ?? null} AND l.campaign_id=${approved?.campaignId ?? null}))
    ${lock ? tx`FOR UPDATE OF l` : tx``}`)[0];
  if (!scope) throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
  if (lock) await tx`SELECT id FROM contact WHERE id = ${scope.contact_id} FOR SHARE`;
  const conversation = (await tx`SELECT id, lead_id, connection_id, sender_id, channel,
      participant_ref, controller_type, controller_user_id, state, needs_attention_reason, closed_at
    FROM operational_conversation WHERE id = ${conversationId} ${lock ? tx`FOR UPDATE` : tx``}`)[0];
  if (!conversation) throw new HttpError(404, 'CONVERSATION_NOT_FOUND');
  return { scope, conversation };
}

// A notice is bound to the exact approved handoff while the customer is still waiting.
export async function lockNoticeScope(tx:postgres.TransactionSql,actionId:string,conversationId:string,dispatch:boolean){
  const [parent]=await tx`SELECT p.branch_id,p.campaign_id,p.lead_id,p.organization_id FROM ai_customer_handoff_action a
    JOIN ai_customer_proposal p ON p.id=a.proposal_id WHERE a.id=${actionId} AND a.conversation_id=${conversationId}`;
  if(!parent)throw new HttpError(409,'AI_NOTICE_CONTEXT_CHANGED');
  await tx`SELECT id FROM branch WHERE id=${parent.branch_id} FOR SHARE`;
  await tx`SELECT id FROM campaign WHERE id=${parent.campaign_id} FOR SHARE`;
  const locked=await loadOutboundScope(tx,conversationId,null,{organizationId:parent.organization_id,
    branchId:parent.branch_id,campaignId:parent.campaign_id,leadId:parent.lead_id});
  const [proof]=dispatch
    ?await tx`SELECT context FROM ai_handoff_notice WHERE action_id=${actionId} AND message_id IS NOT NULL
       AND context=ai_notice_context(action_id,message_id)`
    :await tx`SELECT ai_notice_context(${actionId},NULL) AS context`;
  if(!proof?.context)throw new HttpError(409,dispatch?'AI_NOTICE_CONTEXT_CHANGED':'AI_NOTICE_NOT_APPROVED');
  return {...locked,notice:proof.context};
}

// The same facts without holding anything, for showing a person what a send would meet.
export function readOutboundScope(tx: postgres.TransactionSql, actor: Principal, conversationId: string) {
  return loadOutboundScope(tx, conversationId, actor, null, false);
}

export function lockOutboundScope(tx: postgres.TransactionSql, actor: Principal, conversationId: string) {
  return loadOutboundScope(tx, conversationId, actor, null);
}

// A source can be inspected before inference; this is not an execution receipt or permission to enqueue a message.
export async function lockAIOutboundPolicyScope(tx: postgres.TransactionSql, proposalId: string, conversationId: string) {
  const context = (await tx`SELECT ai_customer_send_admission_context(${proposalId}) AS context`)[0]?.context;
  if (!context || context.scope.conversationId !== conversationId) throw new HttpError(409, 'AI_SEND_ADMISSION_CONTEXT_CHANGED');
  return loadOutboundScope(tx, conversationId, null, context.scope as ApprovedScope);
}

export async function lockAIOutboundDispatchScope(tx: postgres.TransactionSql, actionId: string, conversationId: string) {
  const context = (await tx`SELECT ai_customer_send_dispatch_context(${actionId}) AS context`)[0]?.context;
  if (!context || context.scope.conversationId !== conversationId) throw new HttpError(409, 'AI_SEND_DISPATCH_CONTEXT_CHANGED');
  return loadOutboundScope(tx, conversationId, null, context.scope as ApprovedScope);
}

export async function lockInitialOutboundScope(tx:postgres.TransactionSql,id:string,conversationId:string,dispatch:boolean){
  const context=dispatch?(await tx`SELECT ai_initial_dispatch_context(${id}) AS context`)[0]?.context
    :(await tx`SELECT ai_initial_execution_context(${id},${conversationId}) AS context`)[0]?.context;
  if(!context)throw new HttpError(409,'AI_INITIAL_CONTEXT_CHANGED');
  if(dispatch&&context.scope.conversationId!==conversationId)throw new HttpError(409,'AI_INITIAL_CONTEXT_CHANGED');
  return loadOutboundScope(tx,conversationId,null,context.scope as ApprovedScope);
}

export async function lockFollowupOutboundScope(tx:postgres.TransactionSql,id:string,conversationId:string,dispatch:boolean){
  const [scheduled]=dispatch ? await tx`SELECT s.id,s.branch_id,s.campaign_id FROM ai_followup_send_action a
    JOIN ai_followup_schedule s ON s.id=a.schedule_id WHERE a.id=${id} AND a.message_id IS NOT NULL AND s.conversation_id=${conversationId}`
    : await tx`SELECT id,branch_id,campaign_id FROM ai_followup_schedule WHERE id=${id} AND conversation_id=${conversationId}`;
  if (!scheduled) throw new HttpError(409,'AI_FOLLOWUP_CONTEXT_CHANGED');
  await tx`SELECT id FROM branch WHERE id=${scheduled.branch_id} FOR SHARE`;
  await tx`SELECT id FROM campaign WHERE id=${scheduled.campaign_id} FOR SHARE`;
  const scheduleId=scheduled.id;
  async function currentContext() {
    const [source]=await tx`SELECT ai_followup_send_context(${scheduleId}) AS context`;
    if (source?.context) return source.context;
    const [stopped]=await tx`SELECT ai_followup_stop_reason(s) AS reason FROM ai_followup_schedule s
      WHERE s.id=${scheduleId} AND s.automation_execution_id IS NOT NULL`;
    throw new HttpError(409,stopped?.reason ?? 'AI_FOLLOWUP_CONTEXT_CHANGED');
  }
  const context=await currentContext();
  const locked=await loadOutboundScope(tx,conversationId,null,context.scope as ApprovedScope);
  await currentContext();
  return locked;
}

export type LockedOutboundScope = Awaited<ReturnType<typeof lockOutboundScope>>;

// Judges a send without changing anything. `attention` is the reason a refused send records on the conversation;
// `recheck` says that the recorded reason has just been checked again and no longer applies.
export async function evaluateOutbound(tx: postgres.TransactionSql, locked: LockedOutboundScope,
  actor: Pick<Principal, 'id'> | null, author: SendAuthor, excludeMessageId?: string, templateId?: string | null, mediaKind?: string,
  deferTemporalPolicy = false) {
  const { scope, conversation } = locked;
  if (!scope.contact_id) return { allowed: false as const, reason: 'CONTACT_REQUIRED' };
  // Stopping a campaign ends its automated contact. Staff keep answering the customers it already brought.
  const campaignOpen = scope.campaign_status === 'ACTIVE' || (author === 'HUMAN' && scope.campaign_status === 'INACTIVE');
  if (!scope.branch_active || !campaignOpen || scope.messaging_config?.enabled !== true)
    return { allowed: false as const, reason: 'MESSAGING_NOT_ACTIVE' };
  if (scope.lifecycle !== 'OPEN') return { allowed: false as const, reason: 'LEAD_NOT_OPEN' };
  if (conversation.channel !== 'WHATSAPP') return { allowed: false as const, reason: 'CHANNEL_NOT_SUPPORTED' };
  if (conversation.state === 'CLOSED') return { allowed: false as const, reason: 'CONVERSATION_CLOSED' };
  if (excludeMessageId && conversation.closed_at) {
    const [delivery] = await tx`SELECT m.created_at <= cv.closed_at AS predates_closure
      FROM conversation_message m JOIN operational_conversation cv ON cv.id = m.conversation_id
      WHERE m.id = ${excludeMessageId} AND cv.id = ${conversation.id}`;
    if (delivery?.predates_closure) return { allowed: false as const, reason: 'CONVERSATION_CLOSED' };
  }
  const recheck = author === 'HUMAN' && recheckedOnHumanSend(conversation.needs_attention_reason);
  if (conversation.needs_attention_reason && !recheck && !(author==='HANDOFF_NOTICE' && conversation.needs_attention_reason==='AI_HUMAN_HANDOFF_REQUESTED' && 'notice' in locked)) return { allowed: false as const, reason: conversation.needs_attention_reason as string };
  if (!scope.phone_normalized || scope.phone_normalized !== conversation.participant_ref) {
    return { allowed: false as const, reason: 'PARTICIPANT_CHANGED', attention: true };
  }
  const resolved = await resolveConfiguredSender(tx, { organizationId: scope.organization_id,
    branchId: scope.branch_id, campaignId: scope.campaign_id, pinnedSenderId: conversation.sender_id });
  if (!resolved.sender) {
    return { allowed: false as const, reason: resolved.reason, attention: true };
  }
  if (resolved.sender.connectionId !== conversation.connection_id) {
    return { allowed: false as const, reason: 'CONNECTION_SENDER_MISMATCH', attention: true };
  }
  const consent = (await tx`SELECT status, do_not_contact, marketing_status FROM messaging_consent
    WHERE contact_id = ${scope.contact_id} AND channel = 'WHATSAPP'`)[0];
  const [limits] = await tx`SELECT
    EXISTS(SELECT 1 FROM messaging_stop_request WHERE contact_id = ${scope.contact_id} AND decision IS NULL) AS stop_request,
    EXISTS(SELECT 1 FROM provider_message_template WHERE id = ${templateId ?? null} AND category = 'MARKETING') AS marketing,
    EXISTS(SELECT 1 FROM messaging_marketing_stop WHERE connection_id = ${conversation.connection_id}
      AND participant_ref = ${conversation.participant_ref} AND stopped) AS marketing_stopped`;
  if (mediaKind) {
    const capability = (await tx`SELECT capabilities FROM messaging_sender WHERE id = ${conversation.sender_id}`)[0]?.capabilities;
    if (!Array.isArray(capability?.media) || !capability.media.includes(mediaKind))
      return { allowed: false as const, reason: 'MEDIA_SEND_NOT_SUPPORTED' };
  }
  const connection = (await tx`SELECT provider FROM integration_connection
    WHERE id = ${conversation.connection_id}`)[0]!;
  // The receipt, frequency and cooldown instants are stored by PostgreSQL. Use the same clock on every replica.
  const timing = (await tx`SELECT clock_timestamp() AS now, (SELECT received_at FROM conversation_message
    WHERE conversation_id = ${conversation.id} AND direction = 'INBOUND'
    ORDER BY received_at DESC NULLS LAST, id DESC LIMIT 1) AS latest_inbound`)[0]!;
  const latestInbound = timing.latest_inbound as Date | null;
  const now = timing.now as Date;
  const inboundAge = latestInbound ? now.getTime() - latestInbound.getTime() : null;
  const withinMetaServiceWindow = inboundAge !== null && inboundAge >= 0 && inboundAge < 24 * 60 * 60 * 1000;
  const policy = scope.messaging_policy || {};
  const sendingWindow = policy.sendingWindow ?? (scope.messaging_window?.start ? scope.messaging_window : null);
  const proactive = deferTemporalPolicy || author === 'FOLLOW_UP';
  // The interval remains a safeguard across automated contacts. Only proactive sends spend the dedicated quota.
  const attempt = author!=='HUMAN' ? (await tx`SELECT count(*) FILTER (WHERE m.ai_followup_action_id IS NOT NULL OR m.author_type='FOLLOW_UP')::integer AS attempts, max(COALESCE(m.sent_at,
      (SELECT max(a.started_at) FROM outbound_send_attempt a WHERE a.message_id=m.id),m.created_at)) AS last_sent_at
    FROM conversation_message m JOIN operational_conversation c ON c.id = m.conversation_id
    WHERE c.lead_id = ${scope.lead_id} AND m.direction = 'OUTBOUND'
      AND m.author_type IN ('AI','AUTOMATION','FOLLOW_UP')
      AND (m.delivery_state IN ('QUEUED','SENT','DELIVERED','READ','UNKNOWN') OR m.sent_at IS NOT NULL)
      AND (${excludeMessageId ?? null}::uuid IS NULL OR m.id <> ${excludeMessageId ?? null}::uuid)`)[0] : null;
  const decision = evaluateSend({ author, actorUserId: actor?.id,
    controllerType: conversation.controller_type, controllerUserId: conversation.controller_user_id,
    conversationState: conversation.state, consentStatus: consent?.status ?? 'UNKNOWN',
    doNotContact: consent?.do_not_contact ?? false, consentRequired: true, stopRequestOpen: limits!.stop_request,
    marketing: limits!.marketing ? { permission: consent?.marketing_status ?? 'UNKNOWN', stoppedAtProvider: limits!.marketing_stopped } : null,
    sender: { ...resolved.sender, requiresTemplate: resolved.sender.requiresTemplate ||
      (connection.provider === 'META_WHATSAPP_CLOUD' && !withinMetaServiceWindow) },
    templateId,
    timezone: proactive ? scope.follow_up_timezone : scope.timezone, sendingWindow,
    attempts: attempt?.attempts ?? 0, maxAttempts: proactive ? policy.maxAttempts : null,
    lastSentAt: attempt?.last_sent_at ?? null,
    minIntervalSeconds: author!=='HUMAN' ? policy.minIntervalSeconds : null, now });
  if (!decision.allowed) {
    const reason=decision.reason??'MESSAGE_BLOCKED';
    if (deferTemporalPolicy && reason==='FREQUENCY_LIMIT' && attempt?.last_sent_at && policy.minIntervalSeconds) {
      return {allowed:false as const,reason,retryAt:new Date((attempt.last_sent_at as Date).getTime()+policy.minIntervalSeconds*1000)};
    }
    if (deferTemporalPolicy && reason==='OUTSIDE_SENDING_WINDOW' && sendingWindow && sendingWindow.start!==sendingWindow.end
      && /^([01]\d|2[0-3]):[0-5]\d$/.test(sendingWindow.start) && /^([01]\d|2[0-3]):[0-5]\d$/.test(sendingWindow.end)) {
      const [next]=await tx`SELECT campaign_messaging_open(${scope.campaign_id},${now}) AS instant`;
      if (next?.instant) return {allowed:false as const,reason,retryAt:next.instant as Date};
    }
    return {allowed:false as const,reason};
  }
  return { allowed: true as const, recheck, sender: resolved.sender, provider: connection.provider as string,
    recipient: conversation.participant_ref as string };
}

export async function checkCurrentOutbound(tx: postgres.TransactionSql, locked: LockedOutboundScope,
  ...rest: Parameters<typeof evaluateOutbound> extends [unknown, unknown, ...infer Rest] ? Rest : never) {
  const decision = await evaluateOutbound(tx, locked, ...rest);
  const id = locked.conversation.id;
  if (!decision.allowed) {
    if (decision.attention) await tx`UPDATE operational_conversation SET needs_attention_reason = ${decision.reason} WHERE id = ${id}`;
    return decision;
  }
  if (decision.recheck) {
    // Everything the reason was about has just been checked and is in order. A failed delivery still waiting for review returns here.
    const [cleared] = await tx`UPDATE operational_conversation SET needs_attention_reason = NULL WHERE id = ${id} RETURNING needs_attention_reason`;
    if (cleared!.needs_attention_reason && !staffMayAnswer(cleared!.needs_attention_reason)) return { allowed: false as const, reason: cleared!.needs_attention_reason as string };
  }
  return decision;
}
