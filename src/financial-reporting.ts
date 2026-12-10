import type postgres from 'postgres';
import { leadPredicate, type LeadFilter } from './lead-query.js';
import type { Principal } from './security.js';

export const financialModes = ['LIVE', 'TEST'] as const;
export type FinancialMode = typeof financialModes[number];

export function financialCohortScope({payment: _payment, enrollment: _enrollment, ...scope}: LeadFilter): LeadFilter {
  return scope;
}

export function paymentRecordFilter(tx: postgres.TransactionSql, q: LeadFilter) {
  return tx`(${!q.payment} OR ${q.payment === 'CONFIRMED'} = (p.state='CONFIRMED'))
    AND (${!q.enrollment} OR ${q.enrollment === 'ENROLLED'} = (e.payment_id IS NOT NULL))`;
}

export function currentFinancialPayments(tx: postgres.TransactionSql, actor: Principal, q: LeadFilter,
  cohort: 'reporting_scope' | 'scoped') {
  const mode = q.paymentMode ?? 'LIVE';
  return tx`SELECT p.*, l.branch_id, l.campaign_id, false AS archived, e.enrolled_at
    FROM analytics_payment_fact p JOIN ${tx(cohort)} l ON l.id=p.lead_id
    LEFT JOIN enrollment e ON e.payment_id=p.id AND e.lead_id=p.lead_id AND p.state='CONFIRMED'
    WHERE p.organization_id=${actor.organizationId} AND (${mode}='ALL' OR p.mode=${mode})
      AND ${paymentRecordFilter(tx,q)}`;
}

// Each of these filters describes mutable operations in the current Lead scope.
// It cannot select a protected original record through work done after transfer.
function filtersCurrentOperations(q: LeadFilter): boolean {
  return Boolean(q.fieldId || q.followup || q.conversationState || q.controller || q.attention || q.humanQueue || q.assignedFrom || q.assignedTo || q.unassigned);
}

export function reportingPayments(tx: postgres.TransactionSql, actor: Principal, q: LeadFilter, cohort: 'reporting_scope' | 'scoped') {
  const mode = q.paymentMode ?? 'LIVE';
  const current = currentFinancialPayments(tx, actor, q, cohort);
  if (actor.role !== 'SUPER_ADMIN' || filtersCurrentOperations(q)) return current;

  const scope = financialCohortScope(q);
  return tx`${current}
    UNION ALL
    SELECT p.id,p.state,p.confirmed_at,p.created_at,p.provider,p.mode,p.organization_id,p.lead_id,
      p.amount,p.currency,p.branch_id,p.campaign_id,true,e.enrolled_at
    FROM protected_financial_payment_fact p
    JOIN lead subject ON (subject.id,subject.organization_id)=(p.lead_id,p.organization_id)
    LEFT JOIN enrollment e ON e.payment_id=p.id AND e.lead_id=p.lead_id AND p.state='CONFIRMED'
    CROSS JOIN LATERAL (
      SELECT subject.id,subject.organization_id,subject.contact_id,subject.lifecycle,subject.source_kind,
        subject.created_at,subject.needs_attention_reason,p.branch_id,p.campaign_id,p.agent_id AS assigned_agent_id
    ) l
    LEFT JOIN contact c ON c.id=l.contact_id
    WHERE (${mode}='ALL' OR p.mode=${mode}) AND ${leadPredicate(tx,actor,scope,{value:null,emptyScope:false})}
    AND ${paymentRecordFilter(tx,q)}`;
}

export function pendingPaymentLead(tx: postgres.TransactionSql, actor: Principal, mode: FinancialMode) {
  return tx`EXISTS (
    SELECT 1 FROM payment_link_intent i JOIN payment_dispatch d ON d.intent_id=i.id
    LEFT JOIN payment_checkout_ack a ON a.intent_id=i.id LEFT JOIN payment_record p ON p.intent_id=i.id
    WHERE (i.lead_id,i.branch_id,i.campaign_id)=(l.id,l.branch_id,l.campaign_id)
      AND i.organization_id=${actor.organizationId} AND i.mode=${mode}
      AND NOT EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.intent_id=i.id)
      AND (p.state='PENDING' OR p.id IS NULL AND d.state='ACCEPTED' AND a.expires_at>statement_timestamp())
  ) OR EXISTS (
    SELECT 1 FROM bank_transfer_request r LEFT JOIN payment_record p ON p.bank_request_id=r.id
    WHERE (r.lead_id,r.branch_id)=(l.id,l.branch_id) AND r.organization_id=${actor.organizationId} AND r.mode=${mode}
      AND NOT EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.bank_request_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM bank_transfer_non_settlement n WHERE n.request_id=r.id)
      AND (p.id IS NULL OR p.state='PENDING')
  )`;
}
