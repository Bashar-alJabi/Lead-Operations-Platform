import type { Database } from '../db.js';
import type postgres from 'postgres';
import { isDeepStrictEqual } from 'node:util';
import { openSecret } from '../credentials.js';
import { HttpError, type Principal } from '../security.js';
import { checkOutboundAuthorityPolicy, lockOutboundAuthority, type OutboundPolicyAuthority } from './authority.js';
import { assertAITestTransport } from '../ai/read-transport.js';
import { scopedRuntimeContext } from '../ai/effective-context.js';
import { approvedCustomerAction,configuredAIRuntime,currentRuntimeApproval,type AIRuntime } from '../ai/runtime-authorization.js';
import { approvedBodyTemplate, parseTextTemplate,type TemplateMediaKind } from './approved-template.js';
import { metaWhatsAppSendAdapter, ProviderSendError, type MessagingConnectionConfig,
  type MessagingCredentials, type MessagingSendAdapter, type SendTextInput,
  type SendTemplateInput } from './providers.js';
import type { UploadMediaInput } from './providers.js';
import { type MediaStorage, configuredMediaStorage } from '../media/storage.js';
import { mediaMaxBytes, validateMedia, MediaError, mediaMimeTypes } from '../media/validation.js';
import { mediaCaptionAllowed } from '../media/outbound-policy.js';
import { validateMetaOutboundMedia } from '../media/meta-outbound.js';
import { isolatedStep, notHeldBack } from '../worker-isolation.js';
import { recordMarketingRejection } from './marketing-stop.js';
import { attachAcceptedSend, connectionPauseAfter, lockMessageConversation, recordSendHealth, saveDispatchedOutcome,
  type SendResult } from './send-outcome.js';

type Claimed = { jobId: string; messageId: string; senderId: string; attemptNo: number; recovered?: boolean; stale?: boolean };

async function auditWorkerEvent(tx: postgres.TransactionSql, messageId: string, action: string,
  detail: { reason?: string; attempt?: number }): Promise<void> {
  await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action,
      target_type, target_id, detail)
    SELECT l.organization_id, l.branch_id, NULL, ${action}, 'MESSAGE', m.id, ${tx.json(detail)}
    FROM conversation_message m JOIN conversation cv ON cv.id = m.conversation_id
    JOIN lead l ON l.id = cv.lead_id WHERE m.id = ${messageId}`;
}

async function claimOne(db: Database): Promise<Claimed | null> {
  return db.begin(async (tx) => {
    const candidates = await tx`SELECT j.id AS job_id, j.status, j.attempts, j.max_attempts,
        m.id AS message_id, m.sender_id, m.connection_id, m.delivery_state, m.attachment_id, c.unknown_outcome_streak
      FROM background_job j JOIN outbound_delivery_job link ON link.job_id = j.id
      JOIN conversation_message m ON m.id = link.message_id
      JOIN messaging_sender s ON s.id = m.sender_id
      JOIN integration_connection c ON c.id = m.connection_id
      WHERE j.queue = 'messaging' AND j.kind = 'SEND_MESSAGE'
        AND ((j.status = 'QUEUED' AND j.run_after <= now()
          AND c.status = 'CONNECTED' AND (c.cooldown_until IS NULL OR c.cooldown_until <= now())
          AND s.active AND s.operator_enabled AND s.health IN ('HEALTHY','DEGRADED')
          AND (s.cooldown_until IS NULL OR s.cooldown_until <= now())) OR
          (j.status = 'RUNNING' AND j.locked_until < now() AND ${notHeldBack(tx, 'OUTBOUND_SETTLEMENT', tx`j.id`)}))
        AND NOT EXISTS (SELECT 1 FROM sender_outbound_lease lease
          WHERE lease.sender_id = m.sender_id AND lease.locked_until > now())
      ORDER BY j.run_after, j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 20`;
    for (const row of candidates) {
      if (row.delivery_state !== 'QUEUED') {
        await tx`UPDATE background_job SET status = 'SUCCEEDED', locked_until = NULL,
          updated_at = now() WHERE id = ${row.job_id}`;
        await tx`DELETE FROM sender_outbound_lease WHERE sender_id = ${row.sender_id} AND job_id = ${row.job_id}`;
        return { jobId: row.job_id, messageId: row.message_id, senderId: row.sender_id,
          attemptNo: row.attempts, recovered: true };
      }
      if (row.status === 'RUNNING') {
        const prepared = (await tx`SELECT id FROM outbound_send_attempt
          WHERE job_id = ${row.job_id} AND state = 'PREPARED' LIMIT 1`)[0];
        // The Conversation must be locked before the Job, so this outcome is settled in its own transaction.
        if (prepared) return { jobId: row.job_id, messageId: row.message_id, senderId: row.sender_id,
          attemptNo: row.attempts, stale: true };
      }
      if (row.attempts >= row.max_attempts) {
        await tx`UPDATE conversation_message SET delivery_state = 'FAILED',
          last_error_code = 'SEND_ATTEMPTS_EXHAUSTED' WHERE id = ${row.message_id}`;
        await tx`UPDATE background_job SET status = 'DEAD',
          last_error_code = 'SEND_ATTEMPTS_EXHAUSTED', locked_until = NULL,
          updated_at = now() WHERE id = ${row.job_id}`;
        await auditWorkerEvent(tx, row.message_id, 'OUTBOUND_MESSAGE_FAILED',
          { reason: 'SEND_ATTEMPTS_EXHAUSTED', attempt: row.attempts });
        await tx`DELETE FROM sender_outbound_lease WHERE sender_id = ${row.sender_id} AND job_id = ${row.job_id}`;
        return { jobId: row.job_id, messageId: row.message_id, senderId: row.sender_id,
          attemptNo: row.attempts, recovered: true };
      }
      if (row.unknown_outcome_streak >= connectionPauseAfter) {
        // After repeated uncertainty one message at a time tests the whole connection. Others wait for its answer.
        const trial = await tx`SELECT c.id FROM integration_connection c WHERE c.id = ${row.connection_id}
          AND NOT EXISTS (SELECT 1 FROM sender_outbound_lease lease JOIN messaging_sender s ON s.id = lease.sender_id
            WHERE s.connection_id = c.id AND lease.locked_until > now()) FOR NO KEY UPDATE SKIP LOCKED`;
        if (!trial.length) continue;
      }
      const leaseSeconds = row.attachment_id ? 180 : 60;
      const lease = await tx`INSERT INTO sender_outbound_lease (sender_id, job_id, locked_until)
        VALUES (${row.sender_id}, ${row.job_id}, now() + ${leaseSeconds} * interval '1 second')
        ON CONFLICT (sender_id) DO UPDATE SET job_id = EXCLUDED.job_id,
          locked_until = EXCLUDED.locked_until, updated_at = now()
          WHERE sender_outbound_lease.locked_until <= now() RETURNING sender_id`;
      if (!lease.length) continue;
      const changed = (await tx`UPDATE background_job SET status = 'RUNNING', attempts = attempts + 1,
        locked_until = now() + ${leaseSeconds} * interval '1 second', updated_at = now()
        WHERE id = ${row.job_id} RETURNING attempts`)[0]!;
      return { jobId: row.job_id, messageId: row.message_id,
        senderId: row.sender_id, attemptNo: changed.attempts };
    }
    return null;
  });
}

// The process stopped between the provider call and saving its answer. Never resend; hold the message for review.
async function settleStaleDispatch(db: Database, claimed: Claimed): Promise<void> {
  await db.begin(async (tx) => {
    const { conversationId } = await lockMessageConversation(tx, claimed.messageId);
    const job = (await tx`SELECT status, attempts, locked_until < now() AS expired FROM background_job
      WHERE id = ${claimed.jobId} FOR UPDATE`)[0];
    if (!job || job.status !== 'RUNNING' || job.attempts !== claimed.attemptNo || !job.expired) return;
    await tx`UPDATE outbound_send_attempt SET state = 'UNKNOWN',
      error_code = 'SEND_OUTCOME_UNKNOWN', finished_at = now() WHERE job_id = ${claimed.jobId} AND state = 'PREPARED'`;
    await tx`UPDATE conversation_message SET delivery_state = 'UNKNOWN',
      last_error_code = 'SEND_OUTCOME_UNKNOWN' WHERE id = ${claimed.messageId} AND delivery_state = 'QUEUED'`;
    await tx`UPDATE conversation SET needs_attention_reason = 'SEND_OUTCOME_UNKNOWN' WHERE id = ${conversationId}`;
    await tx`UPDATE background_job SET status = 'DEAD', last_error_code = 'SEND_OUTCOME_UNKNOWN',
      locked_until = NULL, updated_at = now() WHERE id = ${claimed.jobId}`;
    await auditWorkerEvent(tx, claimed.messageId, 'OUTBOUND_SEND_OUTCOME_UNKNOWN',
      { reason: 'LEASE_EXPIRED_AFTER_DISPATCH', attempt: claimed.attemptNo });
    await tx`DELETE FROM sender_outbound_lease WHERE sender_id = ${claimed.senderId} AND job_id = ${claimed.jobId}`;
  });
}

async function finishWithoutSend(db: Database, claimed: Claimed, code: string): Promise<void> {
  await db.begin(async (tx) => {
    await lockMessageConversation(tx, claimed.messageId);
    const job = (await tx`SELECT status, attempts FROM background_job WHERE id = ${claimed.jobId} FOR UPDATE`)[0];
    if (!job || job.status !== 'RUNNING' || job.attempts !== claimed.attemptNo) return;
    await tx`UPDATE conversation_message SET delivery_state = 'FAILED', last_error_code = ${code}
      WHERE id = ${claimed.messageId} AND delivery_state = 'QUEUED'`;
    await tx`UPDATE outbound_send_attempt SET state = 'REJECTED', error_code = ${code},
      finished_at = now() WHERE job_id = ${claimed.jobId} AND attempt_number = ${claimed.attemptNo}
      AND state = 'PREPARED'`;
    if (code.startsWith('TEMPLATE_')) await tx`UPDATE conversation
      SET needs_attention_reason = ${code}
      WHERE id = (SELECT conversation_id FROM conversation_message WHERE id = ${claimed.messageId})`;
    await tx`UPDATE conversation cv SET state='AI_HANDOFF_REQUIRED',needs_attention_reason='AI_CUSTOMER_SEND_BLOCKED'
      FROM conversation_message m WHERE m.id=${claimed.messageId} AND (m.ai_send_action_id IS NOT NULL OR m.ai_initial_action_id IS NOT NULL) AND cv.id=m.conversation_id
        AND cv.controller_type='AI' AND cv.state IN ('AI_ACTIVE','AI_WAITING_FOR_LEAD') AND cv.needs_attention_reason IS NULL
        AND (SELECT id FROM conversation_message WHERE conversation_id=cv.id ORDER BY created_at DESC,id DESC LIMIT 1)=m.id`;
    await tx`UPDATE background_job SET status = 'DEAD', locked_until = NULL, last_error_code = ${code},
      updated_at = now() WHERE id = ${claimed.jobId}`;
    await auditWorkerEvent(tx, claimed.messageId, 'OUTBOUND_MESSAGE_BLOCKED', { reason: code });
    await tx`DELETE FROM sender_outbound_lease WHERE sender_id = ${claimed.senderId} AND job_id = ${claimed.jobId}`;
  });
}

type Prepared = { kind: 'TEXT'; input: SendTextInput; connectionId: string }
  | { kind: 'TEMPLATE'; input: SendTemplateInput; connectionId: string;mediaUpload?:UploadMediaInput }
  | { kind: 'ATTACHMENT'; input: UploadMediaInput; connectionId: string };
type LoadedMedia = Pick<UploadMediaInput, 'bytes'|'mime'|'mediaKind'|'filename'> & { attachmentId:string;sha256:string;sizeBytes:number };
async function prepare(db: Database, claimed: Claimed, media?: LoadedMedia, mediaDispatch = false, aiTestTransport = false, runtime:AIRuntime|null=null): Promise<Prepared | { blocked: string } |
  { deferredUntil: Date | null; reason?:string }> {
  const message = (await db`SELECT m.conversation_id, m.connection_id, m.sender_id, m.author_type,
      m.author_user_id, m.body, m.delivery_state, m.message_kind, m.template_id,
      m.template_snapshot,m.attachment_id,m.ai_notice_action_id,m.ai_send_action_id,m.ai_initial_action_id,m.ai_followup_action_id, u.organization_id, u.branch_id, u.role,
      u.name, u.email, u.active, m.created_at::text AS approval_horizon
    FROM conversation_message m LEFT JOIN user_account u ON u.id = m.author_user_id
    WHERE m.id = ${claimed.messageId}`)[0];
  if (!message || message.delivery_state !== 'QUEUED') return { blocked: 'MESSAGE_NOT_QUEUED' };
  if (message.author_type === 'AI' && !aiTestTransport && !runtime) return { blocked: 'AI_LIVE_DATA_TRANSFER_DISABLED' };
  if (message.author_type !== 'AI' && (message.author_type !== 'HUMAN' || !message.active || !message.author_user_id))
    return { blocked: 'AUTHOR_NO_LONGER_AUTHORIZED' };
  if (message.author_type === 'AI' && !message.ai_send_action_id && !message.ai_initial_action_id && !message.ai_followup_action_id && !message.ai_notice_action_id) return { blocked: 'AI_SEND_ACTION_REQUIRED' };
  const authority: OutboundPolicyAuthority = message.author_type === 'AI'
    ? message.ai_notice_action_id ? {kind:'AI_HANDOFF_NOTICE',actionId:message.ai_notice_action_id}
      : message.ai_followup_action_id ? {kind:'AI_FOLLOWUP_ACTION',actionId:message.ai_followup_action_id}
      : message.ai_initial_action_id ? {kind:'AI_INITIAL_ACTION',actionId:message.ai_initial_action_id} : { kind: 'AI_ACTION', actionId: message.ai_send_action_id }
    : { kind: 'HUMAN', principal: { id: message.author_user_id, organizationId: message.organization_id,
      branchId: message.branch_id, role: message.role, name: message.name, email: message.email } satisfies Principal };
  try {
    return await db.begin(async (tx) => {
      const managed=message.author_type==='AI' && !aiTestTransport;
      const [scope]=managed ? await tx`SELECT l.organization_id,l.branch_id,l.campaign_id FROM operational_conversation cv
        JOIN lead l ON l.id=cv.lead_id WHERE cv.id=${message.conversation_id}` : [];
      const configuration=scope ? await scopedRuntimeContext(tx,scope.organization_id,scope.branch_id,scope.campaign_id) : null;
      if(managed && !configuration) return {blocked:'AI_RUNTIME_APPROVAL_REVOKED'};
      // AI parent/context locks precede Connection locks, matching configuration and native action writers.
      const aiLocked = authority.kind !== 'HUMAN' ? await lockOutboundAuthority(tx, authority, message.conversation_id) : null;
      const readiness = (await tx`SELECT c.status, c.cooldown_until AS connection_cooldown,
          s.active, s.operator_enabled, s.health, s.cooldown_until AS sender_cooldown
        FROM integration_connection c JOIN messaging_sender s ON s.connection_id = c.id
        WHERE c.id = ${message.connection_id} AND s.id = ${message.sender_id}
        FOR SHARE OF c, s`)[0];
      if (!readiness || readiness.status !== 'CONNECTED' || !readiness.active ||
          !readiness.operator_enabled || !['HEALTHY','DEGRADED'].includes(readiness.health))
        return { deferredUntil: null };
      const until = [readiness.connection_cooldown, readiness.sender_cooldown]
        .filter((value): value is Date => value instanceof Date)
        .reduce<Date | null>((latest, value) => !latest || value > latest ? value : latest, null);
      if (until && until > new Date()) return { deferredUntil: until };
      const locked = aiLocked ?? await lockOutboundAuthority(tx, authority, message.conversation_id);
      if(managed && (configuration!.campaignId!==locked.scope.campaign_id || configuration!.branchId!==locked.scope.branch_id))
        return {blocked:'AI_RUNTIME_APPROVAL_REVOKED'};
      if (authority.kind === 'HUMAN') {
        const principal = authority.principal;
        const [author] = await tx`SELECT u.id FROM user_account u
          JOIN conversation_message m ON m.author_user_id=u.id AND m.id=${claimed.messageId}
          WHERE u.id=${principal.id} AND u.active AND u.organization_id=${principal.organizationId}
            AND u.role=${principal.role} AND u.branch_id IS NOT DISTINCT FROM ${principal.branchId}::uuid
            AND (u.last_deactivated_at IS NULL OR u.last_deactivated_at<m.created_at)
          FOR SHARE OF u`;
        if (!author) return { blocked: 'AUTHOR_NO_LONGER_AUTHORIZED' };
      }
      const decision = await checkOutboundAuthorityPolicy(tx, locked,
        claimed.messageId, message.template_id, media?.mediaKind);
      if (!decision.allowed) {
        if (authority.kind==='AI_FOLLOWUP_ACTION' && 'retryAt' in decision && decision.retryAt)
          return {deferredUntil:decision.retryAt,reason:decision.reason};
        return { blocked: decision.reason };
      }
      if (decision.provider !== 'META_WHATSAPP_CLOUD') return { blocked: 'PROVIDER_SEND_NOT_SUPPORTED' };
      let dispatchApproval:number|null=null;
      if(configuration){
        if(message.ai_notice_action_id) {
          const [notice]=await tx`SELECT proposal_id FROM ai_customer_handoff_action WHERE id=${message.ai_notice_action_id}`;
          if(!notice || !await approvedCustomerAction(tx,runtime,notice.proposal_id,true))
            return {blocked:'AI_RUNTIME_APPROVAL_REVOKED'};
        }
        if(message.ai_send_action_id) {
          const [action]=await tx`SELECT proposal_id FROM ai_customer_send_action WHERE id=${message.ai_send_action_id}`;
          if(!action || !await approvedCustomerAction(tx,runtime,action.proposal_id))
            return {blocked:'AI_RUNTIME_APPROVAL_REVOKED'};
        }
        const approval=await currentRuntimeApproval(tx,runtime,configuration,'CUSTOMER_DISPATCH',message.approval_horizon,true);
        if(!approval)return {blocked:'AI_RUNTIME_APPROVAL_REVOKED'};
        const [usage]=await tx`SELECT count(*)::integer AS requests,count(*) FILTER (WHERE a.state='PREPARED'
          AND j.status='RUNNING' AND j.locked_until>clock_timestamp())::integer AS active
          FROM ai_runtime_dispatch_evidence e JOIN outbound_send_attempt a ON a.id=e.attempt_id
          JOIN background_job j ON j.id=a.job_id WHERE e.campaign_id=${configuration.campaignId}
            AND e.created_at>clock_timestamp()-interval '1 hour'`;
        if(usage!.requests>=approval.requests_per_hour || usage!.active>=approval.concurrency)
          return {deferredUntil:new Date(Date.now()+60000),reason:'AI_RUNTIME_BUDGET_REACHED'};
        dispatchApproval=approval.version;
      }
      const template = message.message_kind === 'TEMPLATE'
        ? await approvedBodyTemplate(tx, message.connection_id,
          locked.scope.campaign_id, message.template_id,
          message.template_snapshot?.bodyParameters ?? [], message.template_snapshot?.headerParameter,message.template_snapshot?.urlParameter,
          { messageId:claimed.messageId,payloads:message.template_snapshot?.quickReplyPayloads,...(media ? { mediaHeader:{
            attachmentId:media.attachmentId,kind:media.mediaKind as TemplateMediaKind,mime:media.mime,sha256:media.sha256,sizeBytes:media.sizeBytes } } : {}) }) : null;
      if (template && (!isDeepStrictEqual(template.snapshot, message.template_snapshot)
        || template.body !== message.body)) return { blocked: 'TEMPLATE_CHANGED' };
      const job = (await tx`SELECT status, attempts FROM background_job WHERE id = ${claimed.jobId} FOR UPDATE`)[0];
      if (!job || job.status !== 'RUNNING' || job.attempts !== claimed.attemptNo)
        return { blocked: 'JOB_LEASE_LOST' };
      const connection = (await tx`SELECT c.config, c.status, s.external_sender_id,
          secret.ciphertext, secret.nonce, secret.auth_tag, secret.key_version
        FROM integration_connection c JOIN messaging_sender s ON s.connection_id = c.id
        LEFT JOIN connection_secret secret ON secret.connection_id = c.id
        WHERE c.id = ${message.connection_id} AND s.id = ${message.sender_id}`)[0];
      if (!connection || connection.status !== 'CONNECTED' || !connection.ciphertext)
        return { blocked: 'CONNECTION_CREDENTIAL_UNAVAILABLE' };
      let credentials: MessagingCredentials;
      try { credentials = JSON.parse(openSecret(message.connection_id, { ciphertext: connection.ciphertext,
        nonce: connection.nonce, authTag: connection.auth_tag, keyVersion: connection.key_version })) as MessagingCredentials; }
      catch { return { blocked: 'CONNECTION_CREDENTIAL_UNAVAILABLE' }; }
      if (!credentials || typeof credentials.accessToken !== 'string' || !credentials.accessToken)
        return { blocked: 'CONNECTION_CREDENTIAL_UNAVAILABLE' };
      let callbackId: string | undefined;
      if (!message.attachment_id || mediaDispatch) {
        const [attempt]=await tx`INSERT INTO outbound_send_attempt (message_id, job_id, attempt_number, state)
          VALUES (${claimed.messageId}, ${claimed.jobId}, ${claimed.attemptNo}, 'PREPARED') RETURNING id, callback_id`;
        callbackId=attempt!.callback_id;
        if(dispatchApproval!==null) await tx`INSERT INTO ai_runtime_dispatch_evidence(attempt_id,campaign_id,approval_version)
          VALUES(${attempt!.id},${configuration!.campaignId},${dispatchApproval})`;
      }
      const common = { config: connection.config as MessagingConnectionConfig, credentials,
        externalSenderId: connection.external_sender_id, recipient: decision.recipient, ...(callbackId ? { callbackId } : {}) };
      if (message.message_kind === 'ATTACHMENT') {
        if (!media) return { blocked: 'ATTACHMENT_NOT_READY' };
        return { kind: 'ATTACHMENT', input: { ...common, ...media, caption: message.body },
          connectionId: message.connection_id as string };
      }
      return template ? { kind: 'TEMPLATE', input: { ...common,
        templateName: template.snapshot.name, templateLanguage: template.snapshot.language,
        bodyParameters: template.snapshot.bodyParameters ?? [],
        ...(template.snapshot.headerParameter!==undefined ? { headerParameter:template.snapshot.headerParameter } : {}),
        ...(template.snapshot.urlParameter!==undefined ? { urlButton:{ index:parseTextTemplate(template.snapshot.components)!.urlParameterIndex!,suffix:template.snapshot.urlParameter } } : {}),
        ...(template.snapshot.quickReplyPayloads ? { quickReplyButtons:template.snapshot.quickReplyPayloads.map((payload,index)=>({ index,payload })) } : {}) },
        connectionId: message.connection_id as string,...(media ? { mediaUpload:{ ...common,...media,caption:'' } } : {}) } : { kind: 'TEXT',
        input: { ...common, body: message.body }, connectionId: message.connection_id as string };
    });
  } catch (error) {
    if(error instanceof Error && error.message==='AI_NOTICE_CONTEXT_CHANGED')return {blocked:error.message};
    if (error instanceof Error && error.message === 'AI_SEND_CURRENT_DISPATCH_LEASE_REQUIRED') return { blocked: 'AI_SEND_DISPATCH_LEASE_EXPIRED' };
    if (error instanceof Error && error.message === 'AI_SEND_CURRENT_ATTEMPT_REQUIRED') return { blocked: 'AI_SEND_DISPATCH_CONTEXT_CHANGED' };
    if (error instanceof HttpError) return { blocked: error.code === 'CONVERSATION_NOT_FOUND'
      ? 'AUTHOR_NO_LONGER_AUTHORIZED' : error.code==='TEMPLATE_MEDIA_INVALID' ? 'TEMPLATE_CHANGED' : error.code };
    throw error;
  }
}

async function deferClaim(db: Database, claimed: Claimed, until: Date | null, reason?:string): Promise<void> {
  await db.begin(async (tx) => {
    await tx`UPDATE background_job SET status = 'QUEUED', attempts = attempts - 1,
      run_after = GREATEST(now(), ${until}::timestamptz), locked_until = NULL,
      last_error_code = COALESCE(${reason??null},last_error_code),
      updated_at = now() WHERE id = ${claimed.jobId} AND status = 'RUNNING'
        AND attempts = ${claimed.attemptNo}`;
    await tx`DELETE FROM sender_outbound_lease WHERE sender_id = ${claimed.senderId}
      AND job_id = ${claimed.jobId}`;
  });
}

function retryDelay(claimed: Claimed, result: SendResult): number {
  return 'providerMessageId' in result ? 0 : Math.min(3600, Math.max(result.retryAfterSeconds ?? 30,
    30 * 2 ** Math.min(claimed.attemptNo, 6)));
}

// No Connection or Sender row is locked here: waiting for one while holding a Conversation could deadlock with
// incoming messages. Provider health is recorded afterwards, on its own.
async function saveAttempt(db: Database, claimed: Claimed, result: SendResult): Promise<boolean> {
  return db.begin(async (tx) => {
    const { conversationId } = await lockMessageConversation(tx, claimed.messageId);
    const job = (await tx`SELECT status, attempts, max_attempts FROM background_job
      WHERE id = ${claimed.jobId} FOR UPDATE`)[0];
    if (!job || job.status !== 'RUNNING' || job.attempts !== claimed.attemptNo) {
      // The lease expired and the outcome was held as unknown, but this process still knows the provider's answer.
      const late = 'providerMessageId' in result ? (await tx`SELECT id FROM outbound_send_attempt
        WHERE job_id = ${claimed.jobId} AND attempt_number = ${claimed.attemptNo} AND state = 'UNKNOWN'`)[0] : null;
      if (late && 'providerMessageId' in result) await attachAcceptedSend(tx, { attemptId: late.id,
        messageId: claimed.messageId, providerMessageId: result.providerMessageId, eventId: null });
      return false;
    }
    if ('providerMessageId' in result) {
      await tx`UPDATE conversation_message SET provider_message_id = ${result.providerMessageId},
        delivery_state = 'SENT', delivery_rank = 1, attempt_count = ${claimed.attemptNo},
        sent_at = now(), last_error_code = NULL WHERE id = ${claimed.messageId} AND delivery_state = 'QUEUED'`;
      await tx`UPDATE outbound_send_attempt SET state = 'ACKNOWLEDGED',
        provider_message_id = ${result.providerMessageId}, finished_at = now()
        WHERE job_id = ${claimed.jobId} AND attempt_number = ${claimed.attemptNo}`;
      await tx`UPDATE background_job SET status = 'SUCCEEDED', locked_until = NULL,
        last_error_code = NULL, updated_at = now() WHERE id = ${claimed.jobId}`;
      await auditWorkerEvent(tx, claimed.messageId, 'OUTBOUND_MESSAGE_SENT',
        { attempt: claimed.attemptNo });
      await tx`UPDATE conversation cv SET state='AI_WAITING_FOR_LEAD' FROM conversation_message m,ai_customer_send_action a
        WHERE m.id=${claimed.messageId} AND m.ai_send_action_id=a.id AND cv.id=m.conversation_id AND cv.controller_type='AI'
          AND cv.state='AI_ACTIVE' AND cv.needs_attention_reason IS NULL AND cv.version=(a.context->'conversation'->>'version')::integer
          AND (SELECT id FROM conversation_message WHERE conversation_id=cv.id ORDER BY created_at DESC,id DESC LIMIT 1)=m.id`;
      await tx`UPDATE conversation cv SET state='AI_WAITING_FOR_LEAD' FROM conversation_message m,ai_initial_send_action a
        WHERE m.id=${claimed.messageId} AND m.ai_initial_action_id=a.id AND cv.id=m.conversation_id AND cv.ai_initial_admission_id=a.admission_id
          AND cv.controller_type='AI' AND cv.state='AI_ACTIVE' AND cv.needs_attention_reason IS NULL AND cv.version=1
          AND (SELECT id FROM conversation_message WHERE conversation_id=cv.id ORDER BY created_at DESC,id DESC LIMIT 1)=m.id`;
    } else {
      const retry = result.kind === 'RETRYABLE' && claimed.attemptNo < job.max_attempts;
      const unknown = result.kind === 'UNKNOWN';
      await tx`UPDATE outbound_send_attempt SET state = ${unknown ? 'UNKNOWN' : 'REJECTED'},
        error_code = ${result.code}, provider_error_code = ${result.providerCode}, finished_at = now()
        WHERE job_id = ${claimed.jobId} AND attempt_number = ${claimed.attemptNo}`;
      await tx`UPDATE conversation_message SET delivery_state = ${retry ? 'QUEUED' : unknown ? 'UNKNOWN' : 'FAILED'},
        attempt_count = ${claimed.attemptNo}, last_error_code = ${result.code}
        WHERE id = ${claimed.messageId} AND delivery_state = 'QUEUED'`;
      await tx`UPDATE background_job SET status = ${retry ? 'QUEUED' : 'DEAD'},
        run_after = now() + (${retryDelay(claimed, result)} * interval '1 second'), locked_until = NULL,
        last_error_code = ${result.code}, updated_at = now() WHERE id = ${claimed.jobId}`;
      if (unknown) await tx`UPDATE conversation SET needs_attention_reason = 'SEND_OUTCOME_UNKNOWN'
        WHERE id = ${conversationId}`;
      if (result.code === 'PROVIDER_MARKETING_OPT_OUT') await recordMarketingRejection(tx, claimed.messageId);
      await auditWorkerEvent(tx, claimed.messageId,
        unknown ? 'OUTBOUND_SEND_OUTCOME_UNKNOWN' : retry ? 'OUTBOUND_SEND_RETRY_SCHEDULED' : 'OUTBOUND_MESSAGE_FAILED',
        { reason: result.code, attempt: claimed.attemptNo });
    }
    return true;
  });
}

async function finishAttempt(db: Database, claimed: Claimed, connectionId: string, result: SendResult): Promise<void> {
  if (!await saveDispatchedOutcome(() => saveAttempt(db, claimed, result))) return;
  // The message is settled. If health cannot be saved, the sender lease simply expires and the next answer updates it.
  await saveDispatchedOutcome(() => recordSendHealth(db, { ...claimed, connectionId }, result, retryDelay(claimed, result)), 10_000)
    .catch(() => { process.stderr.write(JSON.stringify({ event: 'messaging_health_unavailable' }) + '\n'); });
}

export async function processOneMessagingJob(db: Database,
  adapter: MessagingSendAdapter = metaWhatsAppSendAdapter, options: { mediaStorage?: MediaStorage; syntheticAI?: true; aiRuntime?:AIRuntime|null } = {}): Promise<boolean> {
  if (options.syntheticAI && adapter === metaWhatsAppSendAdapter) throw new Error('AI_SEND_EXPLICIT_TEST_ADAPTER_REQUIRED');
  const aiTestTransport = await assertAITestTransport(db, options.syntheticAI === true);
  const runtime=aiTestTransport?null:options.aiRuntime===undefined?await configuredAIRuntime(db):options.aiRuntime;
  if(runtime?.mode==='SYNTHETIC' && adapter===metaWhatsAppSendAdapter)throw new Error('AI_SEND_EXPLICIT_TEST_ADAPTER_REQUIRED');
  const claimed = await claimOne(db);
  if (!claimed) return false;
  if (claimed.recovered) return true;
  if (claimed.stale) return isolatedStep(db, 'OUTBOUND_SETTLEMENT', async (mark) => {
    mark(claimed.jobId); await settleStaleDispatch(db, claimed); return true; });
  let media: LoadedMedia | undefined;
  const file = (await db`SELECT m.message_kind, m.connection_id, m.conversation_id, m.body,
    a.upload_conversation_id, a.state, a.media_kind, a.mime_type, a.storage_key, a.storage_backend,
    a.content_sha256, a.size_bytes, a.id FROM conversation_message m
    LEFT JOIN message_attachment a ON a.id = m.attachment_id WHERE m.id = ${claimed.messageId}`)[0];
  if (file?.id || file?.message_kind === 'ATTACHMENT') {
    if (file.upload_conversation_id !== file.conversation_id || file.state !== 'READY'
      || !Object.hasOwn(mediaMimeTypes,file.media_kind)) {
      await finishWithoutSend(db, claimed, 'ATTACHMENT_NOT_READY'); return true;
    }
    if (file.message_kind==='ATTACHMENT' && !mediaCaptionAllowed(file.media_kind,file.body)) {
      await finishWithoutSend(db,claimed,'MEDIA_CAPTION_NOT_SUPPORTED'); return true;
    }
    try {
      const storage = options.mediaStorage ?? configuredMediaStorage();
      if (storage.backend !== file.storage_backend) throw new Error('Storage mismatch');
      const bytes = await storage.get(file.storage_key, mediaMaxBytes());
      if (bytes.length !== file.size_bytes) throw new MediaError('MEDIA_SIZE_MISMATCH');
      const valid = await validateMedia(bytes, file.media_kind, file.mime_type, file.content_sha256);
      await validateMetaOutboundMedia(bytes,file.media_kind,valid.mime);
      media = { bytes, mediaKind: file.media_kind, mime: valid.mime, filename: `attachment-${file.id}.${valid.extension}`,
        attachmentId:file.id,sha256:file.content_sha256,sizeBytes:file.size_bytes };
    } catch (error) {
      if (error instanceof MediaError && !error.retryable) await finishWithoutSend(db, claimed, 'ATTACHMENT_INTEGRITY_FAILED');
      else await finishAttempt(db, claimed, file.connection_id,
        new ProviderSendError('RETRYABLE', error instanceof MediaError ? error.code : 'ATTACHMENT_STORAGE_UNAVAILABLE'));
      return true;
    }
  }
  const prepared = await prepare(db, claimed, media, false, aiTestTransport,runtime);
  if ('deferredUntil' in prepared) {
    await deferClaim(db, claimed, prepared.deferredUntil, prepared.reason);
    return true;
  }
  if ('blocked' in prepared) {
    await finishWithoutSend(db, claimed, prepared.blocked);
    return true;
  }
  if (prepared.kind === 'TEMPLATE' && !adapter.sendTemplate) {
    await finishWithoutSend(db, claimed, 'TEMPLATE_SEND_NOT_SUPPORTED');
    return true;
  }
  if ((prepared.kind === 'ATTACHMENT' || (prepared.kind==='TEMPLATE' && prepared.mediaUpload))
    && (!adapter.uploadMedia || (prepared.kind==='ATTACHMENT' && !adapter.sendMedia))) {
    await finishWithoutSend(db, claimed, 'MEDIA_SEND_NOT_SUPPORTED'); return true;
  }
  if (prepared.kind === 'ATTACHMENT' || (prepared.kind==='TEMPLATE' && prepared.mediaUpload)) {
    let uploaded: { providerMediaId: string };
    try { uploaded = await adapter.uploadMedia!(prepared.kind==='ATTACHMENT' ? prepared.input : prepared.mediaUpload!); }
    catch (error) {
      await finishAttempt(db, claimed, prepared.connectionId, error instanceof ProviderSendError ? error
        : new ProviderSendError('RETRYABLE', 'PROVIDER_MEDIA_UPLOAD_UNAVAILABLE'));
      return true;
    }
    // Uploading a private provider asset is retryable. Re-check all rules immediately before customer dispatch.
    const dispatch = await prepare(db, claimed, media, true, aiTestTransport,runtime);
    if ('deferredUntil' in dispatch) { await deferClaim(db, claimed, dispatch.deferredUntil, dispatch.reason); return true; }
    if ('blocked' in dispatch) { await finishWithoutSend(db, claimed, dispatch.blocked); return true; }
    if (dispatch.kind==='TEXT' || dispatch.kind !== prepared.kind || dispatch.input.externalSenderId !== prepared.input.externalSenderId) {
      await finishWithoutSend(db, claimed, 'ATTACHMENT_SENDER_CHANGED'); return true;
    }
    let mediaResult: { providerMessageId: string } | ProviderSendError;
    try { mediaResult = dispatch.kind==='TEMPLATE'
      ? await adapter.sendTemplate!({ ...dispatch.input,mediaHeader:{ kind:media!.mediaKind as TemplateMediaKind,
        providerMediaId:uploaded.providerMediaId,filename:media!.filename } })
      : await adapter.sendMedia!({ config: dispatch.input.config, credentials: dispatch.input.credentials,
      recipient: dispatch.input.recipient, externalSenderId: dispatch.input.externalSenderId, callbackId: dispatch.input.callbackId,
      providerMediaId: uploaded.providerMediaId, caption: dispatch.input.caption,
      mediaKind: dispatch.input.mediaKind, filename: dispatch.input.filename }); }
    catch (error) { mediaResult = error instanceof ProviderSendError ? error
      : new ProviderSendError('UNKNOWN', 'PROVIDER_SEND_OUTCOME_UNKNOWN'); }
    await finishAttempt(db, claimed, dispatch.connectionId, mediaResult); return true;
  }
  let result: { providerMessageId: string } | ProviderSendError;
  try { result = prepared.kind === 'TEMPLATE'
    ? await adapter.sendTemplate!(prepared.input) : await adapter.sendText(prepared.input); }
  catch (error) { result = error instanceof ProviderSendError ? error
    : new ProviderSendError('UNKNOWN', 'PROVIDER_SEND_OUTCOME_UNKNOWN'); }
  await finishAttempt(db, claimed, prepared.connectionId, result);
  return true;
}
