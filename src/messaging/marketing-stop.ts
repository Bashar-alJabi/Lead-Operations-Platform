import type postgres from 'postgres';
import type { Database } from '../db.js';
import { HttpError } from '../security.js';
import { processOneIntegrationEvent } from './event-processing.js';

// The provider lets a customer switch marketing messages off and on for one business account. The switch covers marketing
// only: it never records a refusal of service replies, and switching it back on never creates a permission.
export async function recordMarketingSwitch(tx: postgres.TransactionSql, input: { connectionId: string; participant: string;
  stopped: boolean; at: Date | null; eventId?: string; messageId?: string }): Promise<void> {
  await tx`INSERT INTO messaging_marketing_stop (connection_id, participant_ref, stopped, signal, signalled_at, event_id, message_id)
    VALUES (${input.connectionId}, ${input.participant}, ${input.stopped}, ${input.eventId ? 'CUSTOMER_PREFERENCE' : 'PROVIDER_REJECTION'},
      COALESCE(${input.at}::timestamptz, clock_timestamp()), ${input.eventId ?? null}, ${input.messageId ?? null})
    ON CONFLICT (connection_id, participant_ref) DO UPDATE SET stopped = EXCLUDED.stopped, signal = EXCLUDED.signal,
      signalled_at = EXCLUDED.signalled_at, event_id = EXCLUDED.event_id, message_id = EXCLUDED.message_id
    WHERE messaging_marketing_stop.signalled_at < EXCLUDED.signalled_at
      OR (messaging_marketing_stop.signalled_at = EXCLUDED.signalled_at AND EXCLUDED.stopped)`;
  await tx`INSERT INTO audit_log (organization_id, branch_id, action, target_type, target_id, detail)
    SELECT ic.organization_id, ic.branch_id, 'CUSTOMER_MARKETING_SWITCH_RECORDED', ${input.eventId ? 'INTEGRATION_EVENT' : 'MESSAGE'},
      ${input.eventId ?? input.messageId ?? null}, ${tx.json({ stopped: input.stopped, contactId: null })}::jsonb
        || jsonb_build_object('contactId', (SELECT c.id FROM contact c WHERE c.organization_id = ic.organization_id
          AND c.phone_normalized = ${input.participant}))
    FROM integration_connection ic WHERE ic.id = ${input.connectionId}`;
}

// The provider refused a marketing message because the customer had switched marketing off (error 131050).
export async function recordMarketingRejection(tx: postgres.TransactionSql, messageId: string, at: Date | null = null): Promise<void> {
  const [message] = await tx`SELECT cv.connection_id, cv.participant_ref FROM conversation_message m
    JOIN conversation cv ON cv.id = m.conversation_id WHERE m.id = ${messageId} AND cv.participant_ref ~ '^\\+[1-9][0-9]{7,14}$'`;
  if (message) await recordMarketingSwitch(tx, { connectionId: message.connection_id, participant: message.participant_ref, stopped: true, at, messageId });
}

export async function processContactPreference(tx: postgres.TransactionSql, eventId: string): Promise<void> {
  const event = (await tx`SELECT connection_id, participant_ref, payload, state, event_kind FROM integration_event
    WHERE id = ${eventId} FOR UPDATE`)[0];
  if (!event || event.event_kind !== 'CONTACT_PREFERENCE') throw new HttpError(404, 'CONTACT_PREFERENCE_NOT_FOUND');
  if (event.state === 'PROCESSED') return;
  // Some events name the customer only by the provider's own ID. The phone comes from a proven link, never from a guess.
  const participant = event.participant_ref ?? (await tx`SELECT participant_ref FROM messaging_participant_identity
    WHERE connection_id = ${event.connection_id} AND provider_user_id = ${event.payload.providerUserId ?? null}
      AND conflicted_at IS NULL FOR SHARE`)[0]?.participant_ref;
  if (!participant) {
    await tx`UPDATE integration_event SET state = 'NEEDS_ATTENTION', failure_code = 'PARTICIPANT_PHONE_UNAVAILABLE' WHERE id = ${eventId}`;
    return;
  }
  await recordMarketingSwitch(tx, { connectionId: event.connection_id, participant, stopped: event.payload.value === 'stop',
    at: new Date(event.payload.providerTimestamp), eventId });
  await tx`UPDATE integration_event SET participant_ref = ${participant}, state = 'PROCESSED', failure_code = NULL, resolved_at = now()
    WHERE id = ${eventId}`;
}

export function processOneContactPreference(db: Database): Promise<boolean> {
  return processOneIntegrationEvent(db, 'CONTACT_PREFERENCE', processContactPreference);
}
