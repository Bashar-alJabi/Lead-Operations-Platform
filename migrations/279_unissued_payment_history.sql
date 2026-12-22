-- BLOCKED is immutable. No attempt can start without a RUNNING dispatch and a durable claim.
-- Fail closed on any evidence of admission, contact, capture, or financial processing.
CREATE FUNCTION payment_never_dispatched(request uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path = pg_catalog, public AS $$
 SELECT EXISTS(SELECT 1 FROM payment_dispatch d WHERE d.intent_id=request
   AND d.state='BLOCKED' AND d.error_code IS NOT NULL AND d.first_dispatch_ms IS NULL AND d.policy IS NULL
   AND d.lease_token IS NULL AND d.lease_until IS NULL)
 AND NOT EXISTS(SELECT 1 FROM payment_dispatch_attempt WHERE intent_id=request)
 AND NOT EXISTS(SELECT 1 FROM payment_write_admission WHERE intent_id=request)
 AND NOT EXISTS(SELECT 1 FROM payment_checkout_ack WHERE intent_id=request)
 AND NOT EXISTS(SELECT 1 FROM payment_capture_authorization WHERE intent_id=request)
 AND NOT EXISTS(SELECT 1 FROM payment_capture_job WHERE intent_id=request)
 AND NOT EXISTS(SELECT 1 FROM payment_confirmation WHERE intent_id=request)
 AND NOT EXISTS(SELECT 1 FROM payment_independent_read_confirmation WHERE intent_id=request)
 AND NOT EXISTS(SELECT 1 FROM payment_record WHERE intent_id=request)
$$;

CREATE TABLE lead_transfer_unissued_history (
 intent_id uuid PRIMARY KEY REFERENCES payment_link_intent(id),
 lead_id uuid NOT NULL,
 source_version integer NOT NULL,
 FOREIGN KEY(lead_id,source_version) REFERENCES lead_branch_transfer(lead_id,source_version)
);
CREATE INDEX lead_transfer_unissued_origin ON lead_transfer_unissued_history(lead_id,source_version);

CREATE FUNCTION guard_unissued_history() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_IMMUTABLE'; END IF;
 IF NOT payment_never_dispatched(NEW.intent_id) OR NOT EXISTS(
  SELECT 1 FROM lead_branch_transfer t JOIN payment_link_intent i ON i.id=NEW.intent_id
  WHERE (t.lead_id,t.source_version)=(NEW.lead_id,NEW.source_version)
   AND ai_row_inserted_here(t.xmin)
   AND (i.lead_id,i.organization_id,i.branch_id)=(t.lead_id,t.organization_id,t.source_branch_id)
 ) THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_PROOF_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER lead_transfer_unissued_guard BEFORE INSERT OR UPDATE OR DELETE ON lead_transfer_unissued_history
 FOR EACH ROW EXECUTE FUNCTION guard_unissued_history();

CREATE FUNCTION archive_unissued_history() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO lead_transfer_unissued_history(intent_id,lead_id,source_version)
 SELECT i.id,NEW.lead_id,NEW.source_version FROM payment_link_intent i
 WHERE (i.lead_id,i.branch_id)=(NEW.lead_id,NEW.source_branch_id)
  AND NOT EXISTS(SELECT 1 FROM lead_transfer_unissued_history h WHERE h.intent_id=i.id)
  AND payment_never_dispatched(i.id);
 RETURN NULL;
END $$;
CREATE TRIGGER lead_branch_transfer_00_unissued AFTER INSERT ON lead_branch_transfer
 FOR EACH ROW EXECUTE FUNCTION archive_unissued_history();

CREATE OR REPLACE VIEW transferred_financial_history AS
 SELECT h.lead_id,h.source_version,h.payment_id,p.intent_id,p.bank_request_id,
  t.source_branch_id,t.source_campaign_id
 FROM lead_transfer_payment_history h JOIN payment_record p ON p.id=h.payment_id
 JOIN lead_branch_transfer t USING(lead_id,source_version)
 UNION ALL
 SELECT h.lead_id,h.source_version,NULL::uuid,h.intent_id,NULL::uuid,t.source_branch_id,t.source_campaign_id
 FROM lead_transfer_unissued_history h JOIN lead_branch_transfer t USING(lead_id,source_version);

CREATE OR REPLACE FUNCTION validate_lead_branch_transfer() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE subject lead;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_IMMUTABLE'; END IF;
 SELECT * INTO subject FROM lead WHERE id=NEW.lead_id AND organization_id=NEW.organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEAD_NOT_FOUND'; END IF;
 IF subject.version<>NEW.source_version THEN RAISE EXCEPTION 'LEAD_VERSION_CONFLICT'; END IF;

 PERFORM id FROM branch WHERE id IN(subject.branch_id,NEW.destination_branch_id)
  AND organization_id=subject.organization_id ORDER BY id FOR UPDATE;
 SELECT * INTO subject FROM lead WHERE id=NEW.lead_id FOR UPDATE;
 IF subject.version<>NEW.source_version THEN RAISE EXCEPTION 'LEAD_VERSION_CONFLICT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM user_account u JOIN user_session s ON s.user_id=u.id
  WHERE u.id=NEW.actor_id AND u.organization_id=subject.organization_id AND u.role='SUPER_ADMIN' AND u.active
    AND s.id=NEW.session_id AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF u,s)
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_ACCESS_REVOKED'; END IF;

 IF NOT EXISTS(SELECT 1 FROM campaign c JOIN branch b ON b.id=c.branch_id
  WHERE c.id=NEW.destination_campaign_id AND c.branch_id=NEW.destination_branch_id AND c.organization_id=subject.organization_id
   AND c.status='ACTIVE' AND b.active AND b.id<>subject.branch_id FOR SHARE OF c)
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_DESTINATION_INVALID'; END IF;
 IF NEW.destination_agent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM user_account u
  WHERE u.id=NEW.destination_agent_id AND u.organization_id=subject.organization_id
   AND u.branch_id=NEW.destination_branch_id AND u.role='AGENT' AND u.active FOR SHARE OF u)
 THEN RAISE EXCEPTION 'AGENT_NOT_ELIGIBLE'; END IF;

 IF EXISTS(SELECT 1 FROM operational_conversation c JOIN conversation_message m ON m.conversation_id=c.id
  JOIN outbound_delivery_job d ON d.message_id=m.id JOIN background_job j ON j.id=d.job_id
  WHERE c.lead_id=subject.id AND j.status IN ('QUEUED','RUNNING'))
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_CONVERSATION_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM payment_link_intent i
  LEFT JOIN payment_record p ON p.intent_id=i.id
  LEFT JOIN payment_dispatch d ON d.intent_id=i.id
  LEFT JOIN payment_capture_job c ON c.intent_id=i.id
  WHERE i.lead_id=subject.id AND NOT EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.intent_id=i.id)
   AND NOT (d.state='BLOCKED' AND payment_never_dispatched(i.id))
   AND (p.state IS NULL OR p.state NOT IN ('CONFIRMED','EXPIRED')
    OR d.state IN ('QUEUED','RUNNING','RETRY') OR c.state IN ('QUEUED','RUNNING','RETRY')))
  OR EXISTS(SELECT 1 FROM bank_transfer_request b LEFT JOIN payment_record p ON p.bank_request_id=b.id
   LEFT JOIN bank_transfer_non_settlement n ON n.request_id=b.id
   WHERE b.lead_id=subject.id AND p.state IS DISTINCT FROM 'CONFIRMED' AND n.request_id IS NULL)
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_PAYMENT_REVIEW'; END IF;
 IF automation_review_pending(subject.id,subject.branch_id,subject.campaign_id)
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_HUMAN_REVIEW_PENDING'; END IF;

 NEW.source_branch_id=subject.branch_id;
 NEW.source_campaign_id=subject.campaign_id;
 NEW.source_agent_id=subject.assigned_agent_id;
 NEW.reason=btrim(NEW.reason);
 NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;

-- A signed approval is informational only. Require a unique issuance acknowledgement
-- on the original endpoint, merchant, environment and connection.
CREATE INDEX payment_approval_resource_idx ON payment_webhook_event(connection_id,mode,object_id,webhook_id)
 WHERE event_type='CHECKOUT.ORDER.APPROVED';
CREATE INDEX payment_paypal_order_idx ON payment_checkout_ack(mode,session_id) WHERE provider='PAYPAL';
CREATE VIEW paypal_approval_context AS
 SELECT e.id AS event_id,i.id AS intent_id,i.lead_id,i.organization_id,i.branch_id,
   CASE WHEN p.state='CONFIRMED' THEN 'CONFIRMED'
        WHEN p.state IN ('FAILED','EXPIRED') OR cj.state IN ('NEEDS_ATTENTION','FAILED') THEN 'REVIEW'
        WHEN cj.state IN ('QUEUED','RUNNING','RETRY','ACCEPTED') OR p.state='PENDING' THEN 'PROCESSING'
        ELSE 'REQUEST_CAPTURE' END AS current_action
 FROM payment_webhook_event e
 JOIN payment_checkout_ack a ON a.provider='PAYPAL' AND a.mode=e.mode AND a.session_id=e.object_id
 JOIN payment_link_intent i ON i.id=a.intent_id AND i.connection_id=e.connection_id AND i.webhook_id=e.webhook_id
   AND i.provider=a.provider AND i.account_ref=a.account_ref AND i.mode=a.mode
 JOIN payment_dispatch d ON d.intent_id=i.id AND d.state='ACCEPTED'
 LEFT JOIN payment_capture_job cj ON cj.intent_id=i.id
 LEFT JOIN payment_record p ON p.intent_id=i.id
 WHERE e.event_type='CHECKOUT.ORDER.APPROVED'
   AND NOT EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.intent_id=i.id)
   AND NOT EXISTS(SELECT 1 FROM payment_checkout_ack k JOIN payment_link_intent x ON x.id=k.intent_id
    WHERE k.provider='PAYPAL' AND k.mode=e.mode AND k.session_id=e.object_id
     AND x.connection_id=e.connection_id AND k.intent_id<>i.id);
