import type postgres from 'postgres';
import type { Principal } from '../security.js';

type PaymentMode = 'LIVE' | 'TEST' | 'ALL';

export function agentFinancialLiveOnly(actor: Pick<Principal, 'role' | 'testFinancialVisibility'>): boolean {
  return actor.role === 'AGENT' && actor.testFinancialVisibility !== true;
}

export function financialReportMode(
  actor: Pick<Principal, 'role' | 'testFinancialVisibility'>,
  requested?: PaymentMode,
  fallback: PaymentMode = 'LIVE',
): PaymentMode {
  return agentFinancialLiveOnly(actor) ? 'LIVE' : requested ?? fallback;
}

// Financial notifications retain the payment identifier for their original evidence.
export function liveOrNonFinancialNotification(tx: postgres.TransactionSql) {
  return tx`(e.payment_id IS NULL OR EXISTS (SELECT 1 FROM payment_record p WHERE p.id=e.payment_id AND p.mode='LIVE'))`;
}

export function pendingPaymentLead(tx: postgres.TransactionSql, actor: Principal, mode: PaymentMode) {
  return tx`(EXISTS (
    SELECT 1 FROM payment_link_intent i JOIN payment_dispatch d ON d.intent_id=i.id
    LEFT JOIN payment_checkout_ack a ON a.intent_id=i.id LEFT JOIN payment_record p ON p.intent_id=i.id
    WHERE (i.lead_id,i.branch_id,i.campaign_id)=(l.id,l.branch_id,l.campaign_id)
      AND i.organization_id=${actor.organizationId} AND (${mode}='ALL' OR i.mode=${mode})
      AND NOT EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.intent_id=i.id)
      AND (p.state='PENDING' OR p.id IS NULL AND d.state='ACCEPTED' AND a.intent_id IS NOT NULL
        AND (a.expires_at IS NULL OR a.expires_at>statement_timestamp()))
  ) OR EXISTS (
    SELECT 1 FROM bank_transfer_request r LEFT JOIN payment_record p ON p.bank_request_id=r.id
    WHERE (r.lead_id,r.branch_id)=(l.id,l.branch_id) AND r.organization_id=${actor.organizationId} AND (${mode}='ALL' OR r.mode=${mode})
      AND NOT EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.bank_request_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM bank_transfer_non_settlement n WHERE n.request_id=r.id)
      AND (p.id IS NULL OR p.state='PENDING')
  ))`;
}
