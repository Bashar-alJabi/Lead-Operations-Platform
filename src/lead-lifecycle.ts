import type postgres from 'postgres';
import { HttpError } from './security.js';

export type LeadLifecycle = 'OPEN'|'CLOSED'|'ARCHIVED';
const refusals: Record<string, number> = { LEAD_NOT_FOUND: 404, LEAD_LIFECYCLE_ACCESS_REVOKED: 403, FIELD_REQUIRED: 409,
  EXTERNAL_CONTACT_OUTCOME_REQUIRED: 409 };

// The database applies the change, its history and the work it ends or resumes as one step. The caller holds the Lead lock.
export async function changeLeadLifecycle(tx: postgres.TransactionSql, leadId: string, lifecycle: LeadLifecycle,
  actorId: string, session: string): Promise<LeadLifecycle> {
  try {
    const [result] = await tx`SELECT apply_lead_lifecycle(${leadId},${lifecycle},${actorId},${session},NULL) AS lifecycle`;
    return result!.lifecycle;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'P0001' && refusals[error.message])
      throw new HttpError(refusals[error.message]!, error.message);
    throw error;
  }
}

// What a closure or an archive would end, so the person decides with the numbers in view.
export async function closureImpact(tx: postgres.Sql | postgres.TransactionSql, leadId: string) {
  const [row] = await tx`SELECT
      (SELECT count(*)::int FROM operational_conversation cv WHERE cv.lead_id=l.id AND cv.state<>'CLOSED') AS conversations,
      (SELECT count(*)::int FROM operational_conversation cv WHERE cv.lead_id=l.id AND cv.state<>'CLOSED'
        AND (SELECT m.direction FROM conversation_message m WHERE m.conversation_id=cv.id
          ORDER BY m.created_at DESC,m.id DESC LIMIT 1)='INBOUND') AS awaiting_reply,
      (SELECT count(*)::int FROM closed_lead_follow_ups(l.id)) AS follow_ups,
      (SELECT count(*)::int FROM follow_up f WHERE f.lead_id=l.id AND f.status='OPEN') AS open_follow_ups,
      EXISTS(SELECT 1 FROM external_contact_attempt a WHERE a.lead_id=l.id AND a.completed_at IS NULL) AS contact_unfinished
    FROM lead l WHERE l.id=${leadId}`;
  return { conversations: row!.conversations as number, awaitingReply: row!.awaiting_reply as number,
    followUps: { closed: row!.follow_ups as number, archived: row!.open_follow_ups as number },
    contactUnfinished: row!.contact_unfinished as boolean };
}
