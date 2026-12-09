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
