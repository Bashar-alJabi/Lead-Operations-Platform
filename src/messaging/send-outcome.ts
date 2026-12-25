import { setTimeout as delay } from 'node:timers/promises';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { contentionError, infrastructureError } from '../worker-isolation.js';
import type { ProviderSendError } from './provider-errors.js';

export type SendResult = { providerMessageId: string } | ProviderSendError;
// Three uncertain answers in a row on one connection mean the provider path is in doubt, not one customer.
export const connectionPauseAfter = 3;
const senderPauseMinutes = [2,10,30,60]; const connectionPauseMinutes = [5,15,30,60];

// Lead, then Conversation, then Job, Message and Attempt: the order used by every staff and AI action.
export async function lockMessageConversation(tx: postgres.TransactionSql, messageId: string) {
  const [row] = await tx`SELECT cv.id, cv.lead_id FROM conversation_message m
    JOIN conversation cv ON cv.id=m.conversation_id WHERE m.id=${messageId}`;
  if (!row) throw new Error('MESSAGE_CONVERSATION_MISSING');
  await tx`SELECT id FROM lead WHERE id=${row.lead_id} FOR UPDATE`;
  await tx`SELECT id FROM conversation WHERE id=${row.id} FOR UPDATE`;
  return { conversationId: row.id as string, leadId: row.lead_id as string };
}

// The provider call already happened. Only saving its answer is repeated, never the call itself.
export async function saveDispatchedOutcome<T>(save: () => Promise<T>, budgetMs = 40_000): Promise<T> {
  const deadline = Date.now() + budgetMs;
  for (let attempt = 0; ; attempt++) {
    try { return await save(); }
    catch (error) {
      const wait = Math.min(5_000, 50 * 2 ** attempt);
      if (!(contentionError(error) || infrastructureError(error)) || Date.now() + wait > deadline) throw error;
      await delay(wait);
    }
  }
}

// Proof that an uncertain attempt was accepted completes the same message. The attempt keeps its UNKNOWN history.
export async function attachAcceptedSend(tx: postgres.TransactionSql, input: { attemptId: string; messageId: string;
  providerMessageId: string; eventId: string | null }): Promise<boolean> {
  const { conversationId, leadId } = await lockMessageConversation(tx, input.messageId);
  const changed = await tx`UPDATE conversation_message m SET provider_message_id=${input.providerMessageId},delivery_state='SENT',
      delivery_rank=1,sent_at=a.started_at,attempt_count=a.attempt_number,last_error_code=NULL
    FROM outbound_send_attempt a WHERE a.id=${input.attemptId} AND a.state='UNKNOWN' AND a.message_id=m.id
      AND m.id=${input.messageId} AND m.delivery_state='UNKNOWN' AND m.provider_message_id IS NULL RETURNING m.id`;
  if (!changed.length) return false;
  await tx`UPDATE outbound_send_attempt SET provider_message_id=${input.providerMessageId},reconciled_event_id=${input.eventId}
    WHERE id=${input.attemptId}`;
  // Release the staff member only when no other uncertain message still waits for a review in this conversation.
  await tx`UPDATE conversation cv SET needs_attention_reason=NULL,version=version+1
    WHERE cv.id=${conversationId} AND cv.needs_attention_reason='SEND_OUTCOME_UNKNOWN' AND cv.controller_type='HUMAN'
      AND cv.archived_transfer_version IS NULL AND NOT EXISTS(SELECT 1 FROM conversation_message m JOIN outbound_send_attempt a
        ON a.message_id=m.id AND a.state='UNKNOWN' WHERE m.conversation_id=cv.id AND m.delivery_state='UNKNOWN'
        AND a.finished_at>COALESCE((SELECT max(r.created_at) FROM conversation_attention_review r
          WHERE r.conversation_id=cv.id AND r.previous_reason='SEND_OUTCOME_UNKNOWN'),'-infinity'))`;
  await tx`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
    SELECT l.organization_id,l.branch_id,NULL,'OUTBOUND_SEND_OUTCOME_RECONCILED','MESSAGE',${input.messageId},
      ${tx.json({ eventId: input.eventId })} FROM lead l WHERE l.id=${leadId}`;
  return true;
}

// Connection and Sender health are written alone, Connection first, with no Conversation row held.
export async function recordSendHealth(db: Database, input: { senderId: string; connectionId: string; jobId: string },
  result: SendResult, retryDelaySeconds: number): Promise<void> {
  await db.begin(async (tx) => {
    const connection = (await tx`SELECT unknown_outcome_streak FROM integration_connection
      WHERE id=${input.connectionId} FOR NO KEY UPDATE`)[0]!;
    const sender = (await tx`SELECT unknown_outcome_streak FROM messaging_sender
      WHERE id=${input.senderId} FOR NO KEY UPDATE`)[0]!;
    if ('providerMessageId' in result) {
      await tx`UPDATE integration_connection SET last_success_at=now(),last_error_code=NULL,unknown_outcome_streak=0
        WHERE id=${input.connectionId}`;
      await tx`UPDATE messaging_sender SET last_provider_error_code=NULL,unknown_outcome_streak=0 WHERE id=${input.senderId}`;
    } else {
      const unknown = result.kind === 'UNKNOWN';
      // A clear refusal proves the provider answers again. A storage or upload problem of ours proves nothing.
      const answered = result.kind === 'REJECTED' || /_RATE_LIMITED$/.test(result.code);
      const senderStreak = unknown ? Number(sender.unknown_outcome_streak) + 1 : answered ? 0 : Number(sender.unknown_outcome_streak);
      const connectionStreak = unknown ? Number(connection.unknown_outcome_streak) + 1
        : answered ? 0 : Number(connection.unknown_outcome_streak);
      const limited = result.code === 'PROVIDER_RATE_LIMITED';
      const senderPause = unknown ? senderPauseMinutes[Math.min(senderStreak, senderPauseMinutes.length) - 1]! * 60
        : limited ? retryDelaySeconds : 0;
      const connectionPause = unknown && connectionStreak >= connectionPauseAfter
        ? connectionPauseMinutes[Math.min(connectionStreak - connectionPauseAfter, connectionPauseMinutes.length - 1)]! * 60
        : limited && result.scope === 'CONNECTION' ? retryDelaySeconds : 0;
      const stopped = result.kind === 'REJECTED' && result.scope === 'CONNECTION'
        ? result.code === 'PROVIDER_AUTH_FAILED' ? 'AUTH_EXPIRED'
          : ['PROVIDER_ACCOUNT_RESTRICTED','PROVIDER_BILLING_BLOCKED'].includes(result.code) ? 'ERROR' : null : null;
      await tx`UPDATE integration_connection SET last_failure_at=now(),last_error_code=${result.code},
          unknown_outcome_streak=${connectionStreak},status=COALESCE(${stopped},status),
          cooldown_until=CASE WHEN ${connectionPause}>0 THEN GREATEST(COALESCE(cooldown_until,now()),
            now()+${connectionPause}*interval '1 second') ELSE cooldown_until END WHERE id=${input.connectionId}`;
      await tx`UPDATE messaging_sender SET unknown_outcome_streak=${senderStreak},last_provider_error_code=${result.code},
          health=CASE WHEN ${result.kind === 'REJECTED' && result.scope === 'SENDER'} THEN 'UNKNOWN' ELSE health END,
          cooldown_until=CASE WHEN ${senderPause}>0 THEN GREATEST(COALESCE(cooldown_until,now()),
            now()+${senderPause}*interval '1 second') ELSE cooldown_until END WHERE id=${input.senderId}`;
      if (stopped) await tx`UPDATE messaging_sender SET health='UNKNOWN' WHERE connection_id=${input.connectionId}`;
    }
    // The lease held other sends of this Sender back until its pause was visible.
    await tx`DELETE FROM sender_outbound_lease WHERE sender_id=${input.senderId} AND job_id=${input.jobId}`;
  });
}
