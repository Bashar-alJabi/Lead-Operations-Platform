CREATE TABLE bank_financial_review (
 request_id uuid PRIMARY KEY REFERENCES bank_transfer_non_settlement(request_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION guard_bank_financial_review() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'BANK_REVIEW_HISTORY_IMMUTABLE'; END IF;
 IF NOT EXISTS(SELECT 1 FROM bank_transfer_manual_conflict WHERE request_id=NEW.request_id)
  AND NOT EXISTS(SELECT 1 FROM bank_transfer_request r JOIN bank_settlement_event e
    ON (e.account_id,e.mode,e.reference)=(r.account_id,r.mode,r.reference)
   JOIN bank_settlement_job j ON j.event_id=e.id AND j.state='NEEDS_ATTENTION' AND j.error_code='BANK_NON_SETTLEMENT_CONFLICT'
   WHERE r.id=NEW.request_id)
 THEN RAISE EXCEPTION 'BANK_REVIEW_PROOF_REQUIRED'; END IF;
 NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER bank_financial_review_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_financial_review
 FOR EACH ROW EXECUTE FUNCTION guard_bank_financial_review();

ALTER TABLE operational_notification_source ADD COLUMN bank_request_id uuid UNIQUE REFERENCES bank_financial_review(request_id);
ALTER TABLE operational_notification_source DROP CONSTRAINT operational_notification_source_condition_check;
ALTER TABLE operational_notification_source DROP CONSTRAINT operational_notification_source_check;
ALTER TABLE operational_notification_source ADD CONSTRAINT operational_notification_condition_scope CHECK (
 (bank_request_id IS NOT NULL AND event_type='INTEGRATION_ALERT' AND condition IS NOT DISTINCT FROM 'BANK_SETTLEMENT_CONFLICT'
   AND connection_id IS NOT NULL AND branch_id IS NOT NULL AND inbound_event_id IS NULL
   AND lead_attention_source_id IS NULL AND source_version IS NULL)
 OR (bank_request_id IS NULL AND (
   event_type='INBOUND_REVIEW_REQUIRED' AND connection_id IS NOT NULL AND inbound_event_id IS NOT NULL
     AND lead_attention_source_id IS NULL AND source_version IS NULL AND condition IS NOT DISTINCT FROM 'UNRESOLVED'
   OR event_type='INTEGRATION_ALERT' AND connection_id IS NOT NULL AND inbound_event_id IS NULL
     AND lead_attention_source_id IS NULL AND source_version IS NULL
     AND (condition IS NULL OR condition IN ('ERROR','WARNING','DISCONNECTED','AUTH_EXPIRED'))
   OR event_type='SYSTEM_ALERT' AND connection_id IS NULL AND inbound_event_id IS NULL
     AND lead_attention_source_id IS NOT NULL AND branch_id IS NOT NULL AND source_version IS NOT NULL
     AND condition IS NOT DISTINCT FROM 'LEAD_NOTIFICATION_FAILED'))
);

CREATE FUNCTION capture_bank_financial_review() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO bank_financial_review(request_id)
 SELECT r.id FROM bank_transfer_request r JOIN bank_transfer_non_settlement n ON n.request_id=r.id
 JOIN bank_settlement_event e ON (e.account_id,e.mode,e.reference)=(r.account_id,r.mode,r.reference)
 WHERE e.id=NEW.event_id ON CONFLICT(request_id) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_signed_financial_review AFTER UPDATE ON bank_settlement_job
 FOR EACH ROW WHEN(NEW.state='NEEDS_ATTENTION' AND NEW.error_code='BANK_NON_SETTLEMENT_CONFLICT'
 AND OLD.error_code IS DISTINCT FROM NEW.error_code) EXECUTE FUNCTION capture_bank_financial_review();

CREATE FUNCTION capture_bank_manual_financial_review() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO bank_financial_review(request_id) VALUES(NEW.request_id) ON CONFLICT(request_id) DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_manual_financial_review AFTER INSERT ON bank_transfer_manual_conflict
 FOR EACH ROW EXECUTE FUNCTION capture_bank_manual_financial_review();

CREATE FUNCTION enqueue_bank_financial_notification() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO operational_notification_source(event_type,condition,organization_id,branch_id,connection_id,bank_request_id)
 SELECT 'INTEGRATION_ALERT','BANK_SETTLEMENT_CONFLICT',r.organization_id,r.branch_id,r.account_id,r.id
 FROM bank_transfer_request r WHERE r.id=NEW.request_id;
 RETURN NEW;
END $$;
CREATE TRIGGER bank_financial_review_notification AFTER INSERT ON bank_financial_review
 FOR EACH ROW EXECUTE FUNCTION enqueue_bank_financial_notification();

INSERT INTO bank_financial_review(request_id)
 SELECT n.request_id FROM bank_transfer_non_settlement n JOIN bank_transfer_request r ON r.id=n.request_id
 WHERE EXISTS(SELECT 1 FROM bank_transfer_manual_conflict m WHERE m.request_id=r.id)
 OR EXISTS(SELECT 1 FROM bank_settlement_event e JOIN bank_settlement_job j ON j.event_id=e.id
   WHERE (e.account_id,e.mode,e.reference)=(r.account_id,r.mode,r.reference)
   AND j.state='NEEDS_ATTENTION' AND j.error_code='BANK_NON_SETTLEMENT_CONFLICT');

CREATE OR REPLACE FUNCTION operational_notification_current(source uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path = pg_catalog, public AS $$
 SELECT COALESCE((
  SELECT CASE s.event_type
   WHEN 'INBOUND_REVIEW_REQUIRED' THEN e.state='NEEDS_ATTENTION' AND e.failure_code IS DISTINCT FROM 'INBOUND_PROCESSING_NOT_READY'
   WHEN 'INTEGRATION_ALERT' THEN s.bank_request_id IS NOT NULL OR (s.condition IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM operational_notification_source newer WHERE newer.connection_id=s.connection_id
     AND newer.event_type='INTEGRATION_ALERT' AND newer.bank_request_id IS NULL AND newer.ordinal>s.ordinal))
   WHEN 'SYSTEM_ALERT' THEN q.state='DEAD_LETTER' AND q.version=s.source_version END
  FROM operational_notification_source s LEFT JOIN integration_event e ON e.id=s.inbound_event_id
  LEFT JOIN lead_attention_queue q ON q.source_id=s.lead_attention_source_id WHERE s.id=source
 ),false)
$$;

CREATE FUNCTION operational_notification_financial_scope(source uuid, can_read_archive boolean) RETURNS boolean
 LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT can_read_archive OR NOT EXISTS(SELECT 1 FROM operational_notification_source s
  JOIN transferred_bank_non_settlement a ON a.request_id=s.bank_request_id WHERE s.id=source)
$$;

CREATE OR REPLACE FUNCTION notification_access(eid uuid,uid uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path = pg_catalog, public AS $$
 SELECT EXISTS (
  SELECT 1 FROM notification_event e
  JOIN user_account u ON u.id=uid AND u.active AND u.organization_id=e.organization_id
  LEFT JOIN lead l ON l.id=e.lead_id AND (l.organization_id,l.branch_id,l.campaign_id)=(e.organization_id,e.branch_id,e.campaign_id)
  LEFT JOIN campaign c ON (c.id,c.branch_id,c.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
  LEFT JOIN operational_conversation cv ON cv.id=e.conversation_id AND cv.lead_id=l.id
  LEFT JOIN follow_up f ON f.id=e.follow_up_id AND f.lead_id=l.id
  WHERE e.id=eid AND NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=e.payment_id) AND
   ((e.operational_source_id IS NOT NULL AND operational_notification_scope(e.operational_source_id)
     AND operational_notification_financial_scope(e.operational_source_id,u.role='SUPER_ADMIN')
     AND (u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=e.branch_id))
    OR (e.operational_source_id IS NULL AND c.id IS NOT NULL AND (e.conversation_id IS NULL OR cv.id IS NOT NULL)
     AND (e.follow_up_id IS NULL OR f.id IS NOT NULL)
     AND (u.role='SUPER_ADMIN' OR u.branch_id=e.branch_id AND
      (u.role='MANAGER' OR u.role='AGENT' AND l.assigned_agent_id=u.id AND (e.follow_up_id IS NULL OR f.owner_user_id=u.id)))))
 )
$$;

CREATE FUNCTION mandatory_in_app_type(event_type text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
 SELECT event_type IN ('AI_HANDOFF_SLA_EXCEEDED','SYSTEM_ALERT')
$$;

CREATE FUNCTION mandatory_in_app_event(kind text,ops uuid,lead_src uuid,conversation_src uuid) RETURNS boolean
 LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT mandatory_in_app_type(kind) OR CASE kind
  WHEN 'INTEGRATION_ALERT' THEN EXISTS(SELECT 1 FROM operational_notification_source s WHERE s.id=ops
   AND s.condition IN ('ERROR','AUTH_EXPIRED','DISCONNECTED','BANK_SETTLEMENT_CONFLICT'))
  WHEN 'LEAD_NEEDS_ATTENTION' THEN EXISTS(SELECT 1 FROM lead_attention_transition s WHERE s.id=lead_src
   AND s.reason_code='NO_ELIGIBLE_AGENT')
  WHEN 'CONVERSATION_NEEDS_ATTENTION' THEN EXISTS(SELECT 1 FROM conversation_attention_transition s WHERE s.id=conversation_src
   AND s.reason_code IN ('SEND_OUTCOME_UNKNOWN','NO_HUMAN_CONTROLLER','AMBIGUOUS_ACTIVE_CONVERSATIONS'))
  ELSE false END
$$;

CREATE FUNCTION guard_mandatory_in_app_preference() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 IF NEW.channel='IN_APP' AND mandatory_in_app_type(NEW.event_type) AND NOT NEW.enabled
 THEN RAISE EXCEPTION 'NOTIFICATION_MANDATORY_IN_APP'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER notification_preference_mandatory BEFORE INSERT OR UPDATE ON notification_preference
 FOR EACH ROW EXECUTE FUNCTION guard_mandatory_in_app_preference();
