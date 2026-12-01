import type postgres from 'postgres';
import { leadPredicate, type LeadFilter } from './lead-query.js';
import type { Principal } from './security.js';

// Each of these filters describes mutable operations in the current Lead scope.
// It cannot select a protected original record through work done after transfer.
function filtersCurrentOperations(q: LeadFilter): boolean {
  return Boolean(q.fieldId || q.followup || q.conversationState || q.controller || q.attention);
}

export function reportingPayments(tx: postgres.TransactionSql, actor: Principal, q: LeadFilter, cohort: 'selected' | 'scoped') {
  const mode = q.paymentMode ?? 'LIVE';
  const current = tx`SELECT p.*, l.branch_id, l.campaign_id, false AS archived
    FROM analytics_payment_fact p JOIN ${tx(cohort)} l ON l.id=p.lead_id
    WHERE p.organization_id=${actor.organizationId} AND (${mode}='ALL' OR p.mode=${mode})`;
  if (actor.role !== 'SUPER_ADMIN' || filtersCurrentOperations(q)) return current;

  const { payment, enrollment, ...scope } = q;
  return tx`${current}
    UNION ALL
    SELECT p.id,p.state,p.confirmed_at,p.created_at,p.provider,p.mode,p.organization_id,p.lead_id,
      p.amount,p.currency,p.branch_id,p.campaign_id,true
    FROM protected_financial_payment_fact p
    JOIN lead subject ON (subject.id,subject.organization_id)=(p.lead_id,p.organization_id)
    CROSS JOIN LATERAL (
      SELECT subject.id,subject.organization_id,subject.contact_id,subject.lifecycle,subject.source_kind,
        subject.created_at,subject.needs_attention_reason,p.branch_id,p.campaign_id,p.agent_id AS assigned_agent_id
    ) l
    LEFT JOIN contact c ON c.id=l.contact_id
    WHERE (${mode}='ALL' OR p.mode=${mode}) AND ${leadPredicate(tx,actor,scope,{value:null,emptyScope:false})}
    AND (${!payment} OR ${payment==='CONFIRMED'}=EXISTS (
      SELECT 1 FROM protected_financial_payment_fact f
      WHERE (f.lead_id,f.branch_id,f.campaign_id)=(p.lead_id,p.branch_id,p.campaign_id)
        AND f.state='CONFIRMED' AND (${mode}='ALL' OR f.mode=${mode})
    ))
    AND (${!enrollment} OR ${enrollment==='ENROLLED'}=EXISTS (
      SELECT 1 FROM protected_financial_payment_fact f JOIN enrollment e ON e.payment_id=f.id AND e.lead_id=f.lead_id
      WHERE (f.lead_id,f.branch_id,f.campaign_id)=(p.lead_id,p.branch_id,p.campaign_id)
        AND f.state='CONFIRMED' AND (${mode}='ALL' OR f.mode=${mode})
    ))`;
}
