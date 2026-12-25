import type postgres from 'postgres';
import type { Database } from '../db.js';
import type { Principal } from '../security.js';

// One definition of "waiting to be matched", so the number on the dashboard is the length of the list behind it.
export function awaitingInboundReview(sql: Database | postgres.TransactionSql, actor: Principal) {
  return sql`e.event_kind IN ('INBOUND_MESSAGE','UNRECOGNIZED') AND e.state = 'NEEDS_ATTENTION'
    AND (${actor.role === 'SUPER_ADMIN'} OR (e.failure_code IS DISTINCT FROM 'TRANSFERRED_CONVERSATION'
      AND NOT EXISTS(SELECT 1 FROM conversation c WHERE c.id=e.conversation_id AND c.archived_transfer_version IS NOT NULL)))`;
}
