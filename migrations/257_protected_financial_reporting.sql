-- Keep the existing operational projection free of archived facts. This
-- separate projection is consumed only by Super Admin financial reporting.
CREATE VIEW protected_financial_payment_fact AS
 SELECT p.id,p.state,p.confirmed_at,p.created_at,p.provider,p.mode,t.organization_id,h.lead_id,
  COALESCE(i.amount,b.amount)::numeric AS amount,COALESCE(i.currency,b.currency) AS currency,
  t.source_branch_id AS branch_id,t.source_campaign_id AS campaign_id,t.source_agent_id AS agent_id
 FROM lead_transfer_payment_history h JOIN lead_branch_transfer t USING(lead_id,source_version)
 JOIN payment_record p ON p.id=h.payment_id
 LEFT JOIN payment_link_intent i ON i.id=p.intent_id
 LEFT JOIN bank_transfer_request b ON b.id=p.bank_request_id
 WHERE COALESCE(i.organization_id,b.organization_id)=t.organization_id AND COALESCE(i.lead_id,b.lead_id)=h.lead_id;
