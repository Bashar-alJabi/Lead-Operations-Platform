-- A signed form notification that cannot be used yet is kept here instead of refusing the notifications next to it.
-- Identifiers only: the notification carries no form answers.
CREATE TABLE source_webhook_exception (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 connection_id uuid NOT NULL REFERENCES integration_connection(id),
 connection_version integer NOT NULL CHECK(connection_version>0),
 item_hash text NOT NULL CHECK(item_hash ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK(reason IN ('SOURCE_PAGE_UNKNOWN','SOURCE_ITEM_INVALID','SOURCE_IDENTITY_CONFLICT','SOURCE_FIELD_UNSUPPORTED')),
 external_page_id text CHECK(external_page_id ~ '^[0-9]{1,30}$'),
 external_form_id text CHECK(external_form_id ~ '^[0-9]{1,30}$'),
 external_lead_id text CHECK(external_lead_id ~ '^[0-9]{1,30}$'),
 source_created_at timestamptz,
 raw_notification jsonb NOT NULL CHECK(jsonb_typeof(raw_notification)='object'),
 envelope_hash bytea NOT NULL CHECK(octet_length(envelope_hash)=32),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 resolved_at timestamptz,
 resolution text CHECK(resolution IN ('PAGE_DISCOVERED','DISMISSED')),
 resolved_by uuid REFERENCES user_account(id),
 review_note text CHECK(length(btrim(review_note)) BETWEEN 3 AND 500),
 UNIQUE(connection_id,item_hash),
 CHECK((resolved_at IS NULL)=(resolution IS NULL)),
 CHECK((resolution IS NOT DISTINCT FROM 'DISMISSED')=(resolved_by IS NOT NULL AND review_note IS NOT NULL)),
 CHECK(reason<>'SOURCE_PAGE_UNKNOWN' OR (external_page_id IS NOT NULL AND external_form_id IS NOT NULL
  AND external_lead_id IS NOT NULL AND source_created_at IS NOT NULL))
);
CREATE INDEX source_webhook_exception_open_idx ON source_webhook_exception(connection_id,received_at DESC,id DESC)
 WHERE resolved_at IS NULL AND reason<>'SOURCE_FIELD_UNSUPPORTED';
CREATE INDEX source_webhook_exception_page_idx ON source_webhook_exception(connection_id,external_page_id)
 WHERE resolved_at IS NULL AND reason='SOURCE_PAGE_UNKNOWN';

CREATE FUNCTION preserve_source_webhook_exception() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'SOURCE_WEBHOOK_EXCEPTION_RETAINED'; END IF;
 IF OLD.resolved_at IS NOT NULL OR (NEW.id,NEW.connection_id,NEW.connection_version,NEW.item_hash,NEW.reason,NEW.external_page_id,
   NEW.external_form_id,NEW.external_lead_id,NEW.source_created_at,NEW.raw_notification,NEW.envelope_hash,NEW.received_at)
  IS DISTINCT FROM (OLD.id,OLD.connection_id,OLD.connection_version,OLD.item_hash,OLD.reason,OLD.external_page_id,
   OLD.external_form_id,OLD.external_lead_id,OLD.source_created_at,OLD.raw_notification,OLD.envelope_hash,OLD.received_at)
  THEN RAISE EXCEPTION 'SOURCE_WEBHOOK_EXCEPTION_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER source_webhook_exception_guard BEFORE UPDATE OR DELETE ON source_webhook_exception
 FOR EACH ROW EXECUTE FUNCTION preserve_source_webhook_exception();

-- One connection alert while notifications wait for review. Other subscribed fields carry no form answer and never alert.
CREATE FUNCTION capture_source_exception_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO operational_notification_source(event_type,organization_id,branch_id,connection_id,condition)
  SELECT 'INTEGRATION_ALERT',c.organization_id,c.branch_id,c.id,
   CASE WHEN c.status IN ('ERROR','WARNING','DISCONNECTED','AUTH_EXPIRED') THEN c.status WHEN TG_OP='INSERT' THEN 'WARNING' END
  FROM (SELECT connection_id,count(*) AS items FROM changed WHERE reason<>'SOURCE_FIELD_UNSUPPORTED'
   AND (resolved_at IS NULL)=(TG_OP='INSERT') GROUP BY connection_id) x JOIN integration_connection c ON c.id=x.connection_id
  WHERE (SELECT count(*) FROM source_webhook_exception e WHERE e.connection_id=x.connection_id AND e.resolved_at IS NULL
   AND e.reason<>'SOURCE_FIELD_UNSUPPORTED')=CASE TG_OP WHEN 'INSERT' THEN x.items ELSE 0 END;
 RETURN NULL;
END $$;
CREATE TRIGGER capture_source_exception_notification AFTER INSERT ON source_webhook_exception
 REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION capture_source_exception_notification();
CREATE TRIGGER capture_source_exception_resolution AFTER UPDATE ON source_webhook_exception
 REFERENCING NEW TABLE AS changed FOR EACH STATEMENT EXECUTE FUNCTION capture_source_exception_notification();
