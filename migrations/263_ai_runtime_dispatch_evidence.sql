CREATE TABLE ai_runtime_dispatch_evidence (
 attempt_id bigint PRIMARY KEY REFERENCES outbound_send_attempt(id),
 campaign_id uuid NOT NULL,
 capability text NOT NULL DEFAULT 'CUSTOMER_DISPATCH' CHECK(capability='CUSTOMER_DISPATCH'),
 approval_version integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(campaign_id,capability,approval_version) REFERENCES ai_runtime_approval_history(campaign_id,capability,version)
);
CREATE INDEX ai_runtime_dispatch_budget_idx ON ai_runtime_dispatch_evidence(campaign_id,created_at DESC);

CREATE FUNCTION guard_ai_runtime_dispatch_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'AI_RUNTIME_DISPATCH_EVIDENCE_IMMUTABLE'; END IF;
 IF NOT EXISTS(
  SELECT 1 FROM outbound_send_attempt x JOIN conversation_message m ON m.id=x.message_id
   JOIN operational_conversation cv ON cv.id=m.conversation_id JOIN lead l ON l.id=cv.lead_id
   JOIN ai_runtime_approval a ON a.campaign_id=l.campaign_id AND a.capability='CUSTOMER_DISPATCH'
  WHERE x.id=NEW.attempt_id AND x.state='PREPARED' AND ai_row_inserted_here(x.xmin)
   AND m.author_type='AI' AND m.direction='OUTBOUND' AND m.delivery_state='QUEUED'
   AND l.campaign_id=NEW.campaign_id AND a.version=NEW.approval_version AND a.enabled
   AND a.updated_at<=m.created_at AND a.expires_at>clock_timestamp()
 ) THEN RAISE EXCEPTION 'AI_RUNTIME_DISPATCH_APPROVAL_REQUIRED'; END IF;
 NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER ai_runtime_dispatch_evidence_guard BEFORE INSERT OR UPDATE OR DELETE ON ai_runtime_dispatch_evidence
 FOR EACH ROW EXECUTE FUNCTION guard_ai_runtime_dispatch_evidence();
