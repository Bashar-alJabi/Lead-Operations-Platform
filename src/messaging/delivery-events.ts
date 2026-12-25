import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import type { Database } from '../db.js';
import { processOneIntegrationEvent } from './event-processing.js';
import { attachAcceptedSend, lockMessageConversation } from './send-outcome.js';
import { recordMarketingRejection } from './marketing-stop.js';

export type DeliveryStatus = { senderExternalId: string; providerMessageId: string;
  recipient: string; status: 'sent'|'delivered'|'read'|'failed'; providerTimestamp: string };
const rank: Record<DeliveryStatus['status'], number> = { sent: 1, failed: 2, delivered: 3, read: 4 };
const state: Record<DeliveryStatus['status'], string> = {
  sent: 'SENT', failed: 'FAILED', delivered: 'DELIVERED', read: 'READ',
};

export type MessagingEventKind = 'DELIVERY_STATUS'|'INBOUND_MESSAGE'|'CONTACT_PREFERENCE'|'UNRECOGNIZED';
export function providerEventId(kind: MessagingEventKind, values: string[]): string {
  return createHash('sha256').update(JSON.stringify([kind, ...values])).digest('hex');
}

type DeliveryPayload = { senderExternalId: string; providerMessageId: string; status: DeliveryStatus['status'];
  providerTimestamp: string; callbackId?: string; errorCode?: number };

function deliveryMessage(tx: postgres.TransactionSql, connectionId: string, providerMessageId: string) {
  return tx`SELECT m.id, m.sender_id, m.conversation_id, m.delivery_state,
      m.delivery_rank, m.delivery_provider_at, cv.participant_ref
    FROM conversation_message m JOIN conversation cv ON cv.id = m.conversation_id
    WHERE m.connection_id = ${connectionId} AND m.provider_message_id = ${providerMessageId}`;
}

// A signed callback that returns our own random reference proves which uncertain attempt the provider accepted.
async function reconcileUncertainSend(tx: postgres.TransactionSql, event: postgres.Row, senderId: string,
  value: DeliveryPayload): Promise<'RECONCILED'|'PARTICIPANT_MISMATCH'|null> {
  if (!value.callbackId) return null;
  const found = (await tx`SELECT a.id, a.message_id, cv.participant_ref
    FROM outbound_send_attempt a JOIN conversation_message m ON m.id=a.message_id JOIN conversation cv ON cv.id=m.conversation_id
    WHERE a.callback_id=${value.callbackId} AND a.state='UNKNOWN' AND m.connection_id=${event.connection_id}
      AND m.sender_id=${senderId} AND m.delivery_state='UNKNOWN'`)[0];
  if (!found) return null;
  if (event.participant_ref !== null && event.participant_ref !== found.participant_ref) return 'PARTICIPANT_MISMATCH';
  return await attachAcceptedSend(tx, { attemptId: found.id, messageId: found.message_id,
    providerMessageId: value.providerMessageId, eventId: event.id }) ? 'RECONCILED' : null;
}

export async function applyDeliveryEvent(tx: postgres.TransactionSql, eventId: string): Promise<string> {
  const event = (await tx`SELECT id, connection_id, sender_id, participant_ref, payload, state
    FROM integration_event WHERE id = ${eventId} FOR UPDATE`)[0];
  if (!event || event.state === 'PROCESSED') return 'PROCESSED';
  const value = event.payload as DeliveryPayload;
  let senderId = event.sender_id as string | null;
  if (!senderId) {
    const sender = (await tx`SELECT id FROM messaging_sender WHERE connection_id = ${event.connection_id}
      AND external_sender_id = ${value.senderExternalId}`)[0];
    if (sender) {
      senderId = sender.id;
      await tx`UPDATE integration_event SET sender_id = ${senderId} WHERE id = ${event.id}`;
    }
  }
  if (!senderId) {
    await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = 'SENDER_NOT_FOUND'
      WHERE id = ${event.id}`;
    return 'NEEDS_ATTENTION';
  }
  let known = (await deliveryMessage(tx, event.connection_id, value.providerMessageId))[0];
  if (!known) {
    const outcome = await reconcileUncertainSend(tx, event, senderId, value);
    if (outcome === 'PARTICIPANT_MISMATCH') {
      await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = 'PARTICIPANT_MISMATCH'
        WHERE id = ${event.id}`;
      return 'NEEDS_ATTENTION';
    }
    if (outcome) known = (await deliveryMessage(tx, event.connection_id, value.providerMessageId))[0];
  }
  // Lead, Conversation, Message: the same order as staff actions. Connection and Sender rows are not held here.
  if (known) {
    await lockMessageConversation(tx, known.id);
    await tx`SELECT id FROM conversation_message WHERE id = ${known.id} FOR UPDATE`;
  }
  const message = known ? (await deliveryMessage(tx, event.connection_id, value.providerMessageId))[0] : undefined;
  const attempt = message ? null : (await tx`SELECT id, sender_id, recipient_last4,
      delivery_state, delivery_provider_at
    FROM messaging_connection_test_send WHERE connection_id = ${event.connection_id}
      AND provider_message_id = ${value.providerMessageId} FOR UPDATE`)[0];
  if (!message && !attempt) {
    await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = 'MESSAGE_NOT_FOUND'
      WHERE id = ${event.id}`;
    return 'NEEDS_ATTENTION';
  }
  if ((message ?? attempt)!.sender_id !== senderId) {
    await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = 'SENDER_MISMATCH'
      WHERE id = ${event.id}`;
    return 'NEEDS_ATTENTION';
  }
  // Some callbacks identify the recipient only by a business-scoped ID. The immutable provider message ID already matched.
  if (message && event.participant_ref !== null && message.participant_ref !== event.participant_ref) {
    await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = 'PARTICIPANT_MISMATCH'
      WHERE id = ${event.id}`;
    return 'NEEDS_ATTENTION';
  }
  if (attempt && event.participant_ref !== null && !String(event.participant_ref).endsWith(attempt.recipient_last4)) {
    await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = 'PARTICIPANT_MISMATCH'
      WHERE id = ${event.id}`;
    return 'NEEDS_ATTENTION';
  }
  const incomingAt = new Date(value.providerTimestamp);
  const oldAt = (message ?? attempt)!.delivery_provider_at as Date | null;
  const incomingRank = rank[value.status];
  const currentRank = message ? Number(message.delivery_rank) :
    attempt!.delivery_state === 'READ' ? 4 : attempt!.delivery_state === 'DELIVERED' ? 3 :
      attempt!.delivery_state === 'FAILED' ? 2 : attempt!.delivery_state === 'SENT' ? 1 : 0;
  const advance = (!oldAt || incomingAt >= oldAt) && incomingRank > currentRank;
  if (message) {
    await tx`INSERT INTO message_delivery_event (message_id, integration_event_id, status, provider_timestamp)
      VALUES (${message.id}, ${event.id}, ${state[value.status]}, ${incomingAt})
      ON CONFLICT (integration_event_id) DO NOTHING`;
    if (advance) {
      await tx`UPDATE conversation_message SET delivery_state = ${state[value.status]},
        delivery_rank = ${incomingRank}, delivery_provider_at = ${incomingAt},
        last_error_code = ${value.status === 'failed' ? 'PROVIDER_DELIVERY_FAILED' : null}
        WHERE id = ${message.id}`;

      await tx`INSERT INTO audit_log (organization_id, branch_id, actor_user_id, action,
        target_type, target_id, detail)
        SELECT l.organization_id, COALESCE(t.source_branch_id,l.branch_id), NULL, 'MESSAGE_DELIVERY_UPDATED', 'MESSAGE',
          ${message.id}, ${tx.json({ status: state[value.status], eventId: event.id,
            ...(value.status === 'failed' && value.errorCode !== undefined ? { providerErrorCode: value.errorCode } : {}) })}
        FROM conversation cv JOIN lead l ON l.id = cv.lead_id
        LEFT JOIN lead_branch_transfer t ON (t.lead_id,t.source_version)=(cv.lead_id,cv.archived_transfer_version)
        WHERE cv.id = ${message.conversation_id}`;
      if (value.status === 'failed' && value.errorCode === 131050) await recordMarketingRejection(tx, message.id, incomingAt);
    }
  } else if (advance) {
    await tx`UPDATE messaging_connection_test_send SET delivery_state = ${state[value.status]},
      delivery_provider_at = ${incomingAt}, updated_at = now() WHERE id = ${attempt!.id}`;
  }
  // Never wait for a Sender row while holding Conversation rows. The next delivered callback repeats this if it is busy.
  if (advance && (value.status === 'delivered' || value.status === 'read'))
    await tx`UPDATE messaging_sender SET health = 'HEALTHY' WHERE id = (SELECT id FROM messaging_sender
      WHERE id = ${senderId} AND health <> 'HEALTHY' FOR NO KEY UPDATE SKIP LOCKED)`;
  await tx`UPDATE integration_event SET state = 'PROCESSED', failure_code = NULL WHERE id = ${event.id}`;
  return 'PROCESSED';
}

export async function processOnePendingDeliveryEvent(db: Database): Promise<boolean> {
  return processOneIntegrationEvent(db, 'DELIVERY_STATUS', applyDeliveryEvent);
}
