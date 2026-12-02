CREATE TABLE bank_transfer_non_settlement (
 request_id uuid PRIMARY KEY REFERENCES bank_transfer_request(id),
 state text NOT NULL DEFAULT 'NOT_SETTLED_FINAL' CHECK(state='NOT_SETTLED_FINAL'),
 request_reference text NOT NULL,
 evidence_source text NOT NULL CHECK(evidence_source IN ('BANK_PORTAL','BANK_ISSUED_DOCUMENT')),
 evidence_reference text NOT NULL CHECK(length(btrim(evidence_reference)) BETWEEN 3 AND 200 AND evidence_reference !~ '[[:cntrl:]]'),
 evidence_at timestamptz NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 10 AND 500 AND reason !~ '[[:cntrl:]]'),
 bank_verified boolean NOT NULL CHECK(bank_verified),
 settlement_unavailable boolean NOT NULL CHECK(settlement_unavailable),
 actor_id uuid NOT NULL REFERENCES user_account(id),
 session_id uuid NOT NULL REFERENCES user_session(id),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX bank_settlement_event_reference_idx ON bank_settlement_event(account_id,mode,reference);

-- Confirmation, authenticated event intake and non-settlement serialize on the same request.
-- Match branch transfer's lock order. Re-read state after acquiring the advisory lock.
CREATE FUNCTION lock_bank_request_settlement(rid uuid) RETURNS void LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE r bank_transfer_request;
BEGIN
 SELECT * INTO r FROM bank_transfer_request WHERE id=rid;
 IF NOT FOUND THEN RAISE EXCEPTION 'BANK_REQUEST_NOT_FOUND'; END IF;
 PERFORM id FROM branch WHERE id=r.branch_id FOR SHARE;
 PERFORM id FROM lead WHERE id=r.lead_id FOR SHARE;
 PERFORM pg_advisory_xact_lock(hashtextextended('bank-confirmation:'||rid,0));
END $$;

CREATE FUNCTION guard_bank_non_settlement() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE r bank_transfer_request; allowed boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_IMMUTABLE'; END IF;
 PERFORM lock_bank_request_settlement(NEW.request_id);
 SELECT * INTO r FROM bank_transfer_request WHERE id=NEW.request_id;
 IF NOT EXISTS(SELECT 1 FROM lead WHERE id=r.lead_id AND (organization_id,branch_id)=(r.organization_id,r.branch_id))
  OR EXISTS(SELECT 1 FROM bank_transfer_confirmation WHERE request_id=r.id)
 THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_UNAVAILABLE'; END IF;

 WITH current_actor AS MATERIALIZED (
  SELECT s.expires_at FROM user_account u JOIN user_session s ON s.user_id=u.id
  WHERE u.id=NEW.actor_id AND u.active AND u.organization_id=r.organization_id
  AND (u.role='SUPER_ADMIN' OR (u.role='MANAGER' AND u.branch_id=r.branch_id))
  AND s.id=NEW.session_id AND s.revoked_at IS NULL FOR SHARE OF u,s
 ) SELECT EXISTS(SELECT 1 FROM current_actor WHERE expires_at>clock_timestamp()) INTO allowed;
 IF NOT allowed THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_ACCESS_DENIED'; END IF;
 IF NEW.request_reference<>r.reference OR NEW.evidence_at<r.created_at OR NEW.evidence_at>clock_timestamp()
 THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_EVIDENCE_INVALID'; END IF;
 IF EXISTS(SELECT 1 FROM bank_settlement_event e WHERE (e.account_id,e.mode,e.reference,e.amount,e.currency)
   =(r.account_id,r.mode,r.reference,r.amount,r.currency))
 THEN RAISE EXCEPTION 'BANK_SETTLEMENT_EVIDENCE_EXISTS'; END IF;
 NEW.verified_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER bank_non_settlement_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_transfer_non_settlement
 FOR EACH ROW EXECUTE FUNCTION guard_bank_non_settlement();

CREATE FUNCTION record_bank_non_settlement() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
 SELECT r.organization_id,r.branch_id,NEW.actor_id,'BANK_TRANSFER_NOT_SETTLED','BANK_TRANSFER',r.id,
  jsonb_build_object('source',NEW.evidence_source,'reference',NEW.evidence_reference,'reason',NEW.reason,'evidenceAt',NEW.evidence_at)
 FROM bank_transfer_request r WHERE r.id=NEW.request_id;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_non_settlement_audit AFTER INSERT ON bank_transfer_non_settlement
 FOR EACH ROW EXECUTE FUNCTION record_bank_non_settlement();

CREATE FUNCTION fence_bank_confirmation_from_non_settlement() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 PERFORM lock_bank_request_settlement(NEW.request_id);
 IF EXISTS(SELECT 1 FROM bank_transfer_non_settlement WHERE request_id=NEW.request_id)
 THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_CONFLICT'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_confirmation_00_non_settlement BEFORE INSERT ON bank_transfer_confirmation
 FOR EACH ROW EXECUTE FUNCTION fence_bank_confirmation_from_non_settlement();

CREATE FUNCTION fence_bank_settlement_event_insert() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE rid uuid;
BEGIN
 SELECT id INTO rid FROM bank_transfer_request WHERE reference=NEW.reference
  AND (account_id,mode)=(NEW.account_id,NEW.mode);
 IF rid IS NOT NULL THEN PERFORM lock_bank_request_settlement(rid); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_event_settlement_fence BEFORE INSERT ON bank_settlement_event
 FOR EACH ROW EXECUTE FUNCTION fence_bank_settlement_event_insert();

CREATE VIEW transferred_bank_non_settlement AS
 SELECT n.request_id,r.lead_id,r.branch_id
 FROM bank_transfer_non_settlement n JOIN bank_transfer_request r ON r.id=n.request_id
 WHERE EXISTS(SELECT 1 FROM lead_branch_transfer t WHERE t.lead_id=r.lead_id
  AND t.source_branch_id=r.branch_id AND t.created_at>=n.verified_at);

CREATE TABLE bank_transfer_manual_conflict (
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL REFERENCES bank_transfer_non_settlement(request_id),
 transaction_id text NOT NULL CHECK(length(btrim(transaction_id)) BETWEEN 1 AND 200 AND transaction_id !~ '[[:cntrl:]]'),
 settled_at timestamptz NOT NULL,
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500 AND reason !~ '[[:cntrl:]]'),
 bank_verified boolean NOT NULL CHECK(bank_verified),
 actor_id uuid NOT NULL REFERENCES user_account(id),
 session_id uuid NOT NULL REFERENCES user_session(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(request_id,transaction_id)
);

CREATE FUNCTION record_bank_manual_conflict() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE r bank_transfer_request; allowed boolean;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_IMMUTABLE'; END IF;
 PERFORM lock_bank_request_settlement(NEW.request_id);
 SELECT * INTO r FROM bank_transfer_request WHERE id=NEW.request_id;
 WITH current_actor AS MATERIALIZED (
  SELECT s.expires_at FROM user_account u JOIN user_session s ON s.user_id=u.id
  WHERE u.id=NEW.actor_id AND u.active AND u.organization_id=r.organization_id
  AND (u.role='SUPER_ADMIN' OR (u.role='MANAGER' AND u.branch_id=r.branch_id
   AND NOT EXISTS(SELECT 1 FROM transferred_bank_non_settlement n WHERE n.request_id=r.id)))
  AND s.id=NEW.session_id AND s.revoked_at IS NULL FOR SHARE OF u,s
 ) SELECT EXISTS(SELECT 1 FROM current_actor WHERE expires_at>clock_timestamp()) INTO allowed;
 IF NOT allowed THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_ACCESS_DENIED'; END IF;
 IF NEW.settled_at<r.created_at OR NEW.settled_at>clock_timestamp()+interval '1 minute'
 THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_EVIDENCE_INVALID'; END IF;
 NEW.created_at=clock_timestamp();
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
 VALUES(r.organization_id,r.branch_id,NEW.actor_id,'BANK_SETTLEMENT_CONFLICT_REQUIRES_REVIEW','BANK_TRANSFER',r.id,
  jsonb_build_object('source','AUTHORIZED_MANUAL','transactionId',NEW.transaction_id));
 RETURN NEW;
END $$;
CREATE TRIGGER bank_manual_conflict_record BEFORE INSERT OR UPDATE OR DELETE ON bank_transfer_manual_conflict
 FOR EACH ROW EXECUTE FUNCTION record_bank_manual_conflict();

CREATE OR REPLACE FUNCTION transferred_bank_reference(account uuid,bank_mode text,bank_reference text)
 RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT EXISTS(SELECT 1 FROM bank_transfer_request b
  WHERE (b.account_id,b.mode,b.reference)=(account,bank_mode,bank_reference)
  AND (EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.bank_request_id=b.id)
   OR EXISTS(SELECT 1 FROM transferred_bank_non_settlement n WHERE n.request_id=b.id)))
$$;

CREATE OR REPLACE FUNCTION transferred_audit_protected(kind text,target text,detail jsonb)
 RETURNS boolean LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT transferred_activity_protected(detail) OR CASE kind
  WHEN 'CONVERSATION' THEN EXISTS(SELECT 1 FROM conversation c
    WHERE c.id=transfer_detail_uuid(target) AND c.archived_transfer_version IS NOT NULL)
  WHEN 'MESSAGE' THEN EXISTS(SELECT 1 FROM conversation_message m JOIN conversation c ON c.id=m.conversation_id
    WHERE m.id=transfer_detail_uuid(target) AND c.archived_transfer_version IS NOT NULL)
  WHEN 'ATTACHMENT' THEN EXISTS(SELECT 1 FROM message_attachment a LEFT JOIN conversation_message m ON m.attachment_id=a.id
    LEFT JOIN integration_event e ON e.id=a.integration_event_id
    JOIN conversation c ON c.id=COALESCE(m.conversation_id,a.upload_conversation_id,e.conversation_id)
    WHERE a.id=transfer_detail_uuid(target) AND c.archived_transfer_version IS NOT NULL)
  WHEN 'PAYMENT_LINK' THEN EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.intent_id=transfer_detail_uuid(target))
  WHEN 'BANK_TRANSFER' THEN EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.bank_request_id=transfer_detail_uuid(target))
    OR EXISTS(SELECT 1 FROM transferred_bank_non_settlement n WHERE n.request_id=transfer_detail_uuid(target))
  ELSE false END
$$;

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
  WHERE i.lead_id=subject.id AND NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=p.id)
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
