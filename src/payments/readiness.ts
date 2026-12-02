import type postgres from 'postgres';
import type { Database } from '../db.js';
import { preparationIssues } from './link-intent.js';
// Used inside bounded Method queries; readiness is derived from current endpoint proof, never stale auth-probe flags.
export function paymentMethodReadinessSql(sql:Database|postgres.TransactionSql) {
  return sql`c.version AS connection_version,EXISTS(SELECT 1 FROM payment_webhook w WHERE w.connection_id=c.id
    AND w.connection_version=c.version AND w.mode=c.config->>'mode' AND w.state='CONFIGURED' AND w.last_signed_at IS NOT NULL
      AND (SELECT p.state FROM payment_webhook_probe p WHERE p.webhook_id=w.id ORDER BY p.probe_number DESC LIMIT 1)='VERIFIED') AS webhook_ready,
    EXISTS(SELECT 1 FROM payment_notification_endpoint n WHERE n.connection_id=c.id AND n.connection_version=c.version AND n.state='ENABLED'
      AND n.mode=c.config->>'mode' AND n.account_ref=c.capabilities->'authentication'->>'accountRef') AS notification_ready`;
}

export async function campaignPaymentReady(sql:Database|postgres.TransactionSql,campaign:postgres.Row) {
  if(campaign.payment_workflow==='NONE')return true;
  const methods=await sql`SELECT m.active,m.currencies,c.provider,c.status AS connection_status,c.capabilities,c.config,
   b.active AS branch_active,${paymentMethodReadinessSql(sql)}
   FROM payment_method m JOIN branch b ON b.id=m.branch_id
   JOIN integration_connection c ON c.id=m.connection_id AND c.kind='PAYMENT' AND c.organization_id=m.organization_id
   WHERE m.organization_id=${campaign.organization_id} AND m.branch_id=${campaign.branch_id} AND m.active
    AND (m.campaign_mode='ALL' OR m.campaign_ids ? ${campaign.id}::text)
    AND (c.branch_id IS NULL OR c.branch_id=m.branch_id) AND c.config->>'mode'=${campaign.payment_workflow}
    AND c.provider IN ('STRIPE','PAYPAL','ALMA','BANK_TRANSFER')`;
  return methods.some(method=>preparationIssues(method).length===0);
}
