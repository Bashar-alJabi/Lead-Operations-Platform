-- What the bank really shows, when it differs from the request. It never confirms a payment.
ALTER TABLE bank_transfer_manual_conflict ADD COLUMN amount text CHECK(amount ~ '^[0-9]+(\.[0-9]+)?$'),
 ADD COLUMN currency text CHECK(currency ~ '^[A-Z]{3}$'),
 ADD CONSTRAINT bank_manual_conflict_money CHECK((amount IS NULL)=(currency IS NULL)),
 DROP CONSTRAINT bank_transfer_manual_conflict_review_code_check,
 ADD CONSTRAINT bank_transfer_manual_conflict_review_code_check CHECK(review_code IN ('BANK_NON_SETTLEMENT_CONFLICT','BANK_SETTLEMENT_PREDATES_REQUEST','BANK_CONFIRMATION_MISMATCH'));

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
 IF NEW.amount IS NULL OR NEW.settled_at>clock_timestamp()+interval '1 minute'
  OR (NEW.review_code='BANK_SETTLEMENT_PREDATES_REQUEST' AND NEW.settled_at>=r.created_at)
  OR (NEW.review_code='BANK_NON_SETTLEMENT_CONFLICT' AND (NEW.settled_at<r.created_at
    OR NOT EXISTS(SELECT 1 FROM bank_transfer_non_settlement WHERE request_id=r.id)))
  OR (NEW.review_code='BANK_CONFIRMATION_MISMATCH' AND (NEW.settled_at<r.created_at OR (NEW.amount,NEW.currency)=(r.amount,r.currency)))
 THEN RAISE EXCEPTION 'BANK_NON_SETTLEMENT_EVIDENCE_INVALID'; END IF;
 NEW.created_at=clock_timestamp();
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
 VALUES(r.organization_id,r.branch_id,NEW.actor_id,'BANK_SETTLEMENT_CONFLICT_REQUIRES_REVIEW','BANK_TRANSFER',r.id,
  jsonb_build_object('source','AUTHORIZED_MANUAL','transactionId',NEW.transaction_id,'reviewCode',NEW.review_code));
 RETURN NEW;
END $$;

-- A signed bank notice with another amount waits for the same financial review as one that came too early.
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
     OR j.error_code='BANK_CONFIRMATION_MISMATCH' AND (e.account_identifier,e.amount,e.currency)<>(r.account_identifier,r.amount,r.currency)
     OR j.error_code='BANK_SETTLEMENT_PREDATES_REQUEST' AND e.settled_at<r.created_at
      AND (e.account_identifier,e.amount,e.currency)=(r.account_identifier,r.amount,r.currency)))
 THEN RAISE EXCEPTION 'BANK_REVIEW_PROOF_REQUIRED'; END IF;
 NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER bank_signed_financial_review AFTER UPDATE ON bank_settlement_job
 FOR EACH ROW WHEN(NEW.state='NEEDS_ATTENTION' AND NEW.error_code IN ('BANK_NON_SETTLEMENT_CONFLICT','BANK_SETTLEMENT_PREDATES_REQUEST','BANK_CONFIRMATION_MISMATCH')
 AND OLD.error_code IS DISTINCT FROM NEW.error_code) EXECUTE FUNCTION capture_bank_financial_review();
INSERT INTO bank_financial_review(request_id)
 SELECT DISTINCT r.id FROM bank_transfer_request r
 JOIN bank_settlement_event e ON (e.account_id,e.mode,e.reference)=(r.account_id,r.mode,r.reference)
 JOIN bank_settlement_job j ON j.event_id=e.id AND j.state='NEEDS_ATTENTION' AND j.error_code='BANK_CONFIRMATION_MISMATCH'
 ON CONFLICT(request_id) DO NOTHING;

-- Somebody looked at this evidence and wrote down what they found. Nothing financial changes.
CREATE TABLE bank_evidence_review (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 event_id uuid REFERENCES bank_settlement_event(id),
 -- A notice that fails again after another attempt has to be looked at again.
 event_version integer CHECK(event_version>0),
 conflict_id uuid UNIQUE REFERENCES bank_transfer_manual_conflict(id),
 note text NOT NULL CHECK(length(btrim(note)) BETWEEN 3 AND 500 AND note !~ '[[:cntrl:]]'),
 actor_id uuid NOT NULL REFERENCES user_account(id),
 session_id uuid NOT NULL REFERENCES user_session(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(event_id,event_version),CHECK(num_nonnulls(event_id,conflict_id)=1 AND (event_id IS NULL)=(event_version IS NULL))
);
CREATE TRIGGER bank_evidence_review_immutable BEFORE UPDATE OR DELETE ON bank_evidence_review
 FOR EACH ROW EXECUTE FUNCTION guard_bank_history();

-- The oversight report follows the bank statement, so it reads confirmations by settlement date.
CREATE INDEX bank_confirmation_settled_idx ON bank_transfer_confirmation(settled_at DESC,id DESC);
CREATE INDEX bank_settlement_job_attention_idx ON bank_settlement_job(event_id) WHERE state='NEEDS_ATTENTION';
