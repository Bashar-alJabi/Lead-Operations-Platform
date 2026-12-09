-- Extend the append-only review records to evidence that predates the request.
ALTER TABLE bank_transfer_manual_conflict DROP CONSTRAINT bank_transfer_manual_conflict_request_id_fkey;
ALTER TABLE bank_transfer_manual_conflict ADD FOREIGN KEY(request_id) REFERENCES bank_transfer_request(id);
ALTER TABLE bank_transfer_manual_conflict ADD COLUMN review_code text NOT NULL DEFAULT 'BANK_NON_SETTLEMENT_CONFLICT'
 CHECK(review_code IN ('BANK_NON_SETTLEMENT_CONFLICT','BANK_SETTLEMENT_PREDATES_REQUEST'));

ALTER TABLE bank_financial_review DROP CONSTRAINT bank_financial_review_request_id_fkey;
ALTER TABLE bank_financial_review ADD FOREIGN KEY(request_id) REFERENCES bank_transfer_request(id);

CREATE FUNCTION fence_bank_confirmation_chronology() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM bank_transfer_request r WHERE r.id=NEW.request_id AND NEW.settled_at<r.created_at)
 THEN RAISE EXCEPTION 'BANK_SETTLEMENT_PREDATES_REQUEST'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_confirmation_01_chronology BEFORE INSERT ON bank_transfer_confirmation
 FOR EACH ROW EXECUTE FUNCTION fence_bank_confirmation_chronology();

CREATE OR REPLACE FUNCTION record_bank_manual_conflict() RETURNS trigger LANGUAGE plpgsql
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
   AND NOT transferred_bank_reference(r.account_id,r.mode,r.reference)))
  AND s.id=NEW.session_id AND s.revoked_at IS NULL FOR SHARE OF u,s
 ) SELECT EXISTS(SELECT 1 FROM current_actor WHERE expires_at>clock_timestamp()) INTO allowed;
 IF NOT allowed THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_ACCESS_DENIED'; END IF;
 IF NEW.settled_at>clock_timestamp()+interval '1 minute'
  OR (NEW.review_code='BANK_SETTLEMENT_PREDATES_REQUEST' AND NEW.settled_at>=r.created_at)
  OR (NEW.review_code='BANK_NON_SETTLEMENT_CONFLICT' AND (NEW.settled_at<r.created_at
    OR NOT EXISTS(SELECT 1 FROM bank_transfer_non_settlement WHERE request_id=r.id)))
 THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_EVIDENCE_INVALID'; END IF;
 NEW.created_at=clock_timestamp();
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
 VALUES(r.organization_id,r.branch_id,NEW.actor_id,'BANK_SETTLEMENT_CONFLICT_REQUIRES_REVIEW','BANK_TRANSFER',r.id,
  jsonb_build_object('source','AUTHORIZED_MANUAL','transactionId',NEW.transaction_id,'reviewCode',NEW.review_code));
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_bank_financial_review() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'BANK_REVIEW_HISTORY_IMMUTABLE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bank_transfer_manual_conflict WHERE request_id=NEW.request_id)
  AND NOT EXISTS(SELECT 1 FROM bank_transfer_request r JOIN bank_settlement_event e
    ON (e.account_id,e.mode,e.reference)=(r.account_id,r.mode,r.reference)
   JOIN bank_settlement_job j ON j.event_id=e.id AND j.state='NEEDS_ATTENTION'
   WHERE r.id=NEW.request_id AND (
     j.error_code='BANK_NON_SETTLEMENT_CONFLICT' AND EXISTS(SELECT 1 FROM bank_transfer_non_settlement WHERE request_id=r.id)
     OR j.error_code='BANK_SETTLEMENT_PREDATES_REQUEST' AND e.settled_at<r.created_at
      AND (e.account_identifier,e.amount,e.currency)=(r.account_identifier,r.amount,r.currency)))
 THEN RAISE EXCEPTION 'BANK_REVIEW_PROOF_REQUIRED'; END IF;
 NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION capture_bank_financial_review() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO bank_financial_review(request_id)
 SELECT r.id FROM bank_transfer_request r
 JOIN bank_settlement_event e ON (e.account_id,e.mode,e.reference)=(r.account_id,r.mode,r.reference)
 WHERE e.id=NEW.event_id ON CONFLICT(request_id) DO NOTHING;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER bank_signed_financial_review AFTER UPDATE ON bank_settlement_job
 FOR EACH ROW WHEN(NEW.state='NEEDS_ATTENTION' AND NEW.error_code IN ('BANK_NON_SETTLEMENT_CONFLICT','BANK_SETTLEMENT_PREDATES_REQUEST')
 AND OLD.error_code IS DISTINCT FROM NEW.error_code) EXECUTE FUNCTION capture_bank_financial_review();

CREATE OR REPLACE FUNCTION operational_notification_financial_scope(source uuid, can_read_archive boolean) RETURNS boolean
 LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT can_read_archive OR NOT EXISTS(SELECT 1 FROM operational_notification_source s
  JOIN bank_transfer_request r ON r.id=s.bank_request_id
  WHERE s.id=source AND transferred_bank_reference(r.account_id,r.mode,r.reference))
$$;
