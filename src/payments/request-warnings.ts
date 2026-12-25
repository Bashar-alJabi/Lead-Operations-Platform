import type postgres from 'postgres';
import { HttpError } from '../security.js';

/** What the person must have read before asking this customer for money again (CR-DEC-12). */
export const paymentRequestWarnings = ['PAYMENT_PROTECTED_HISTORY', 'PAYMENT_SAME_AMOUNT_PAID', 'PAYMENT_SAME_AMOUNT_OPEN'] as const;
export type PaymentRequestWarning = typeof paymentRequestWarnings[number];
export const acknowledgedWarnings = { type: 'array', maxItems: paymentRequestWarnings.length, uniqueItems: true, items: { enum: paymentRequestWarnings } } as const;

/**
 * Several payments can be right, so this never refuses for good: it stops once, and the same request with the warning
 * acknowledged goes through. The protected warning says only that a record exists: no amount, date, branch or count.
 * Requests for one lead are checked one at a time, so two people cannot both miss the other's request.
 */
export async function requireWarningsRead(tx: postgres.TransactionSql, leadId: string, mode: string, amount: string, currency: string,
  acknowledged: readonly PaymentRequestWarning[] = []): Promise<PaymentRequestWarning[]> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'payment-request:' + leadId},0))`;
  const [found] = await tx`WITH requested AS (
      SELECT i.amount,i.currency,p.state,
        (p.state='PENDING' OR p.id IS NULL AND d.state NOT IN ('FAILED','BLOCKED') AND (a.expires_at IS NULL OR a.expires_at>clock_timestamp())) AS open,
        EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.intent_id=i.id) AS protected
      FROM payment_link_intent i LEFT JOIN payment_dispatch d ON d.intent_id=i.id
        LEFT JOIN payment_checkout_ack a ON a.intent_id=i.id LEFT JOIN payment_record p ON p.intent_id=i.id
      WHERE i.lead_id=${leadId} AND i.mode=${mode}
      UNION ALL
      SELECT r.amount,r.currency,p.state,
        p.id IS NULL AND NOT EXISTS(SELECT 1 FROM bank_transfer_non_settlement n WHERE n.request_id=r.id),
        EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.bank_request_id=r.id)
      FROM bank_transfer_request r LEFT JOIN payment_record p ON p.bank_request_id=r.id
      WHERE r.lead_id=${leadId} AND r.mode=${mode}
    ), known AS (
      SELECT *,currency=${currency} AND amount::numeric=${amount}::numeric AS same FROM requested
    ) SELECT coalesce(bool_or(protected AND state='CONFIRMED'),false) AS "PAYMENT_PROTECTED_HISTORY",
      coalesce(bool_or(NOT protected AND same AND state='CONFIRMED'),false) AS "PAYMENT_SAME_AMOUNT_PAID",
      coalesce(bool_or(NOT protected AND same AND open),false) AS "PAYMENT_SAME_AMOUNT_OPEN" FROM known`;
  const applying = paymentRequestWarnings.filter((code) => found![code]);
  const unread = applying.filter((code) => !acknowledged.includes(code));
  if (unread[0]) throw new HttpError(409, unread[0], unread.join(','));
  return applying;
}
