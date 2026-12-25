import type postgres from 'postgres';
import type { Principal } from '../security.js';

export type BankEvidenceScope = { branchId: string | null; mode: 'LIVE' | 'TEST' | 'ALL' };

/**
 * Bank evidence that confirmed nothing: a signed notice the platform could not match, or a transfer a manager found in the
 * bank that does not fit its request. A manager never sees evidence protected by a lead's move to another branch.
 */
export function bankEvidence(tx: postgres.TransactionSql, actor: Principal, { branchId, mode }: BankEvidenceScope) {
  const branch = actor.role === 'SUPER_ADMIN' ? branchId : actor.branchId;
  return tx`(
    SELECT e.id AS key,'TRUSTED_FEED' AS source,j.error_code AS reason,e.account_id,a.branch_id,e.mode,e.transaction_id,e.reference,
      e.amount,e.currency,e.settled_at,e.received_at AS recorded_at,NULL::text AS explanation,NULL::uuid AS recorded_by,j.version,
      j.attempts<5 AND j.error_code IN ('BANK_LEASE_EXPIRED','BANK_RECONCILIATION_FAILED') AS retryable,
      v.note AS review_note,v.actor_id AS reviewed_by,v.created_at AS reviewed_at
    FROM bank_settlement_job j JOIN bank_settlement_event e ON e.id=j.event_id JOIN bank_transfer_account a ON a.id=e.account_id
    LEFT JOIN bank_evidence_review v ON (v.event_id,v.event_version)=(e.id,j.version)
    WHERE j.state='NEEDS_ATTENTION' AND a.organization_id=${actor.organizationId}
      AND (${branch}::uuid IS NULL OR a.branch_id=${branch}::uuid) AND (${mode}='ALL' OR e.mode=${mode})
      AND (${actor.role === 'SUPER_ADMIN'} OR NOT transferred_bank_reference(e.account_id,e.mode,e.reference))
    UNION ALL
    SELECT m.id,'AUTHORIZED_MANUAL',m.review_code,r.account_id,r.branch_id,r.mode,m.transaction_id,r.reference,
      coalesce(m.amount,r.amount),coalesce(m.currency,r.currency),m.settled_at,m.created_at,m.reason,m.actor_id,1,false,
      v.note,v.actor_id,v.created_at
    FROM bank_transfer_manual_conflict m JOIN bank_transfer_request r ON r.id=m.request_id
    LEFT JOIN bank_evidence_review v ON v.conflict_id=m.id
    WHERE r.organization_id=${actor.organizationId}
      AND (${branch}::uuid IS NULL OR r.branch_id=${branch}::uuid) AND (${mode}='ALL' OR r.mode=${mode})
      AND (${actor.role === 'SUPER_ADMIN'} OR NOT transferred_bank_reference(r.account_id,r.mode,r.reference))
  )`;
}
