import type postgres from 'postgres';
import type { Principal } from './security.js';
import { agentFinancialLiveOnly } from './payments/visibility.js';

export async function leadActivityBoundary(tx: postgres.TransactionSql, leadId: string, includeAllScopes: boolean) {
  if (includeAllScopes) return null;
  const [transfer] = await tx`SELECT id FROM lead_activity WHERE lead_id=${leadId} AND event_type='LEAD_BRANCH_TRANSFERRED'
    ORDER BY created_at DESC,id DESC LIMIT 1`;
  return transfer?.id ?? null;
}

// Activity rows link to immutable financial records through their typed event details.
export function financialActivityVisible(tx: postgres.TransactionSql, actor: Principal) {
  if (!agentFinancialLiveOnly(actor)) return tx`true`;
  return tx`CASE
    WHEN a.event_type IN ('PAYMENT_LINK_REQUESTED','PAYMENT_LINK_CREATED','PAYMENT_CAPTURE_ACCEPTED') THEN EXISTS(
      SELECT 1 FROM payment_link_intent i WHERE i.id=transfer_detail_uuid(a.detail->>'intentId') AND i.lead_id=a.lead_id AND i.mode='LIVE')
    WHEN a.event_type='BANK_TRANSFER_REQUESTED' THEN EXISTS(
      SELECT 1 FROM bank_transfer_request r WHERE r.id=transfer_detail_uuid(a.detail->>'requestId') AND r.lead_id=a.lead_id AND r.mode='LIVE')
    WHEN a.event_type IN ('PAYMENT_STATE_CHANGED','ENROLLMENT_CONFIRMED') THEN EXISTS(
      SELECT 1 FROM payment_record p WHERE p.id=transfer_detail_uuid(a.detail->>'paymentId') AND p.mode='LIVE')
    ELSE true
  END`;
}
