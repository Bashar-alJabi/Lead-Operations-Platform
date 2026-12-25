import type postgres from 'postgres';

type Sql = postgres.Fragment | postgres.PendingQuery<postgres.Row[]>;

/**
 * How long staff took to answer a waiting customer (CR-DEC-11), as `staff_responses(lead_id, author_user_id, id, sent_at, delivery_state, seconds)`.
 *
 * The clock starts with the first message that neither staff nor the assistant had answered, or when the author became
 * responsible for the conversation if that was later. The assistant's "a colleague will answer" notice answers nothing. A staff
 * message that answers nobody is not a response. The customer's whole wait is a separate figure and never replaces this one.
 *
 * `source` holds every message of the measured conversations: the conversation_message columns used below and lead_id.
 * Reports and performance routing share this one definition.
 */
export function staffResponseCtes(tx: postgres.TransactionSql, source: Sql) {
  return tx`staff_timeline AS (
    SELECT m.lead_id,m.conversation_id,m.id,m.direction,m.author_type,m.author_user_id,m.sent_at,m.delivery_state,
      CASE m.direction WHEN 'INBOUND' THEN m.received_at ELSE m.sent_at END AS at
    FROM ${source} m
    WHERE m.direction='INBOUND' AND m.author_type='CUSTOMER' AND m.received_at IS NOT NULL
      OR m.direction='OUTBOUND' AND m.author_type IN ('HUMAN','AI') AND m.sent_at IS NOT NULL AND m.ai_notice_action_id IS NULL
  ), staff_turns AS (
    SELECT *,count(*) FILTER(WHERE direction='OUTBOUND') OVER(PARTITION BY conversation_id ORDER BY at,direction,id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS turn
    FROM staff_timeline
  ), staff_waits AS (
    SELECT *,min(at) FILTER(WHERE direction='INBOUND') OVER(PARTITION BY conversation_id,turn) AS waiting_since FROM staff_turns
  ), staff_responses AS (
    SELECT w.lead_id,w.author_user_id,w.id,w.sent_at,w.delivery_state,
      extract(epoch FROM w.sent_at-greatest(w.waiting_since,held.since)) AS seconds
    FROM staff_waits w LEFT JOIN LATERAL (SELECT r.since FROM conversation_responsibility r
      WHERE r.conversation_id=w.conversation_id AND r.user_id=w.author_user_id AND r.since<=w.sent_at ORDER BY r.id DESC LIMIT 1) held ON true
    WHERE w.direction='OUTBOUND' AND w.author_type='HUMAN' AND w.author_user_id IS NOT NULL AND w.waiting_since IS NOT NULL
  )`;
}
