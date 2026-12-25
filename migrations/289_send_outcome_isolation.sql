-- An uncertain send pauses its own sender. The connection pauses only after repeated uncertainty, then recovers by itself.
ALTER TABLE messaging_sender ADD COLUMN unknown_outcome_streak integer NOT NULL DEFAULT 0 CHECK(unknown_outcome_streak>=0);
ALTER TABLE integration_connection ADD COLUMN unknown_outcome_streak integer NOT NULL DEFAULT 0 CHECK(unknown_outcome_streak>=0);

-- The opaque reference is returned in signed delivery callbacks and identifies the exact attempt without a resend.
ALTER TABLE outbound_send_attempt
 ADD COLUMN callback_id uuid NOT NULL DEFAULT gen_random_uuid(),
 ADD COLUMN provider_error_code integer,
 ADD COLUMN reconciled_event_id uuid UNIQUE REFERENCES integration_event(id),
 ADD CONSTRAINT outbound_send_attempt_reconciled CHECK(reconciled_event_id IS NULL OR (state='UNKNOWN' AND provider_message_id IS NOT NULL));
CREATE UNIQUE INDEX outbound_send_attempt_callback_idx ON outbound_send_attempt(callback_id);

-- Connections that one uncertain send had stopped return to service. Untested or unauthorized connections stay blocked.
UPDATE integration_connection SET status='CONNECTED',updated_at=now()
 WHERE kind='MESSAGING' AND status='WARNING' AND capabilities->'outboundAccepted'='true'::jsonb
  AND last_error_code IN ('PROVIDER_SEND_OUTCOME_UNKNOWN','PROVIDER_RESPONSE_AMBIGUOUS','SEND_OUTCOME_UNKNOWN');

-- Repeated uncertainty is still an operational alert for managers, once per episode.
CREATE FUNCTION capture_messaging_pause_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO operational_notification_source(event_type,organization_id,branch_id,connection_id,condition)
 VALUES('INTEGRATION_ALERT',NEW.organization_id,NEW.branch_id,NEW.id,CASE WHEN NEW.unknown_outcome_streak>=3 THEN 'WARNING' END);
 RETURN NULL;
END $$;
CREATE TRIGGER capture_messaging_pause_notification AFTER UPDATE OF unknown_outcome_streak ON integration_connection
 FOR EACH ROW WHEN(NEW.status='CONNECTED' AND OLD.status='CONNECTED' AND (NEW.unknown_outcome_streak>=3)<>(OLD.unknown_outcome_streak>=3))
 EXECUTE FUNCTION capture_messaging_pause_notification();
