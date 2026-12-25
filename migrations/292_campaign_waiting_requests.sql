-- A valid source request that arrives while its campaign is stopped is kept, never turned into a lead, and announced once.
-- One definition decides which setup is current. Receiving accepts a stopped campaign; creating a lead still needs an active one.
CREATE FUNCTION generic_source_receipt_context(connection uuid)
 RETURNS TABLE(organization_id uuid,branch_id uuid,campaign_id uuid,connection_version integer,
   resource_id uuid,schema_version integer,binding_id uuid,binding_version integer,mapping_version integer,questions jsonb,campaign_status text)
 LANGUAGE sql AS $$
 SELECT c.organization_id,c.branch_id,k.id,c.version,r.id,r.version,b.id,b.version,m.version,r.questions,k.status
 FROM integration_connection c JOIN branch a ON a.id=c.branch_id AND a.organization_id=c.organization_id AND a.active
 JOIN source_campaign_binding b ON b.connection_id=c.id AND b.active AND b.connection_version=c.version
 JOIN source_resource r ON r.id=b.resource_id AND r.connection_id=c.id AND r.resource_kind='WEBHOOK_SCHEMA'
  AND r.active AND r.connection_version=c.version
 JOIN campaign k ON (k.id,k.branch_id,k.organization_id)=(b.campaign_id,c.branch_id,c.organization_id)
  AND k.source_kind='GENERIC_SOURCE' AND k.status IN ('ACTIVE','INACTIVE')
 JOIN LATERAL (SELECT revision.* FROM source_mapping_revision revision WHERE revision.binding_id=b.id AND revision.status='PUBLISHED'
  ORDER BY revision.version DESC LIMIT 1) m ON m.connection_version=c.version AND m.binding_version=b.version
  AND m.resource_version=r.version AND m.questions=r.questions
 WHERE c.id=connection AND c.kind='GENERIC_SOURCE' AND c.provider='SIGNED_WEBHOOK' AND c.status='CONNECTED'
$$;

CREATE OR REPLACE FUNCTION generic_source_intake_context(connection uuid)
 RETURNS TABLE(organization_id uuid,branch_id uuid,campaign_id uuid,connection_version integer,
   resource_id uuid,schema_version integer,binding_id uuid,binding_version integer,mapping_version integer,questions jsonb)
 LANGUAGE sql AS $$
 SELECT x.organization_id,x.branch_id,x.campaign_id,x.connection_version,x.resource_id,x.schema_version,x.binding_id,
  x.binding_version,x.mapping_version,x.questions
 FROM generic_source_receipt_context(connection) x WHERE x.campaign_status='ACTIVE'
$$;

CREATE OR REPLACE FUNCTION guard_generic_intake_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s source_submission; ctx record;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'GENERIC_SOURCE_INTAKE_RECEIPT_IMMUTABLE'; END IF;
 SELECT * INTO s FROM source_submission WHERE id=NEW.submission_id AND source_kind='GENERIC_SOURCE'
  AND state='RECEIVED' AND lead_id IS NULL AND ai_row_inserted_here(xmin);
 IF NOT FOUND OR s.source_timestamp IS DISTINCT FROM NEW.signed_at OR
  NEW.signed_at NOT BETWEEN clock_timestamp()-interval '5 minutes' AND clock_timestamp()+interval '5 minutes'
 THEN RAISE EXCEPTION 'GENERIC_SOURCE_INTAKE_RECEIPT_REQUIRED'; END IF;
 PERFORM 1 FROM integration_connection c WHERE c.id=NEW.connection_id FOR UPDATE;
 PERFORM 1 FROM branch WHERE id=s.branch_id FOR SHARE;
 PERFORM 1 FROM campaign WHERE id=s.campaign_id FOR SHARE;
 SELECT * INTO ctx FROM generic_source_receipt_context(NEW.connection_id);
 IF NOT FOUND OR (ctx.organization_id,ctx.branch_id,ctx.campaign_id,NEW.connection_id)
    IS DISTINCT FROM (s.organization_id,s.branch_id,s.campaign_id,s.connection_id)
  OR (NEW.connection_version,NEW.resource_id,NEW.schema_version,NEW.binding_id,NEW.binding_version,NEW.mapping_version)
    IS DISTINCT FROM (ctx.connection_version,ctx.resource_id,ctx.schema_version,ctx.binding_id,ctx.binding_version,ctx.mapping_version)
  OR s.external_event_id IS NULL OR s.external_event_id !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  OR s.raw_payload->>'eventId' IS DISTINCT FROM s.external_event_id
  OR (s.raw_payload - ARRAY['eventId','fields'])<>'{}'::jsonb
  OR jsonb_typeof(s.raw_payload->'fields') IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'GENERIC_SOURCE_INTAKE_CONTEXT_CHANGED'; END IF;
 IF jsonb_array_length(s.raw_payload->'fields') NOT BETWEEN 1 AND 100
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(s.raw_payload->'fields') f
   WHERE (f - ARRAY['key','values'])<>'{}'::jsonb OR jsonb_typeof(f->'values') IS DISTINCT FROM 'array'
     OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(ctx.questions) q WHERE q->>'key'=f->>'key'))
  OR jsonb_array_length(s.raw_payload->'fields')<>(SELECT count(DISTINCT f->>'key') FROM jsonb_array_elements(s.raw_payload->'fields') f)
 THEN RAISE EXCEPTION 'GENERIC_SOURCE_INTAKE_FIELDS_INVALID'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(s.raw_payload->'fields') f
     WHERE jsonb_array_length(f->'values') NOT BETWEEN 1 AND 50)
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(s.raw_payload->'fields') f CROSS JOIN LATERAL jsonb_array_elements(f->'values') v
     WHERE jsonb_typeof(v)<>'string' OR length(v#>>'{}')>4096)
 THEN RAISE EXCEPTION 'GENERIC_SOURCE_INTAKE_FIELDS_INVALID'; END IF;
 NEW.received_at=statement_timestamp();
 RETURN NEW;
END $$;

CREATE INDEX source_processing_campaign_waiting ON source_processing(campaign_id)
 WHERE state='NEEDS_ATTENTION' AND error_code='SOURCE_CAMPAIGN_INACTIVE';

-- One notice for each stop of a campaign, however many requests arrive during it.
ALTER TABLE operational_notification_source ADD COLUMN campaign_id uuid REFERENCES campaign(id), ADD COLUMN suspended_at timestamptz,
 ADD CONSTRAINT operational_notification_campaign_stop UNIQUE(campaign_id,suspended_at);
ALTER TABLE operational_notification_source DROP CONSTRAINT operational_notification_condition_scope;
ALTER TABLE operational_notification_source ADD CONSTRAINT operational_notification_condition_scope CHECK (
 (campaign_id IS NOT NULL AND suspended_at IS NOT NULL AND event_type='INTEGRATION_ALERT'
   AND condition IS NOT DISTINCT FROM 'CAMPAIGN_REQUESTS_WAITING' AND branch_id IS NOT NULL AND connection_id IS NULL
   AND bank_request_id IS NULL AND inbound_event_id IS NULL AND lead_attention_source_id IS NULL AND source_version IS NULL)
 OR (campaign_id IS NULL AND suspended_at IS NULL AND (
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
     AND condition IS NOT DISTINCT FROM 'LEAD_NOTIFICATION_FAILED'))))
);

CREATE OR REPLACE FUNCTION operational_notification_scope(source uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path = pg_catalog, public AS $$
 SELECT EXISTS (
  SELECT 1 FROM operational_notification_source s LEFT JOIN integration_connection c ON c.id=s.connection_id
  LEFT JOIN campaign k ON k.id=s.campaign_id
  WHERE s.id=source AND
   ((s.connection_id IS NOT NULL AND c.organization_id=s.organization_id AND c.branch_id IS NOT DISTINCT FROM s.branch_id)
    OR (s.campaign_id IS NOT NULL AND k.organization_id=s.organization_id AND k.branch_id=s.branch_id)
    OR (s.event_type='SYSTEM_ALERT' AND lead_attention_scope(s.lead_attention_source_id)))
 )
$$;

CREATE OR REPLACE FUNCTION operational_notification_current(source uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path = pg_catalog, public AS $$
 SELECT COALESCE((
  SELECT CASE s.event_type
   WHEN 'INBOUND_REVIEW_REQUIRED' THEN e.state='NEEDS_ATTENTION' AND e.failure_code IS DISTINCT FROM 'INBOUND_PROCESSING_NOT_READY'
   WHEN 'INTEGRATION_ALERT' THEN CASE WHEN s.campaign_id IS NOT NULL THEN EXISTS(SELECT 1 FROM source_processing p
      WHERE p.campaign_id=s.campaign_id AND p.state='NEEDS_ATTENTION' AND p.error_code='SOURCE_CAMPAIGN_INACTIVE')
    ELSE s.bank_request_id IS NOT NULL OR (s.condition IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM operational_notification_source newer WHERE newer.connection_id=s.connection_id
      AND newer.event_type='INTEGRATION_ALERT' AND newer.bank_request_id IS NULL AND newer.ordinal>s.ordinal)) END
   WHEN 'SYSTEM_ALERT' THEN q.state='DEAD_LETTER' AND q.version=s.source_version END
  FROM operational_notification_source s LEFT JOIN integration_event e ON e.id=s.inbound_event_id
  LEFT JOIN lead_attention_queue q ON q.source_id=s.lead_attention_source_id WHERE s.id=source
 ),false)
$$;

CREATE FUNCTION capture_waiting_campaign_request() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 INSERT INTO operational_notification_source(event_type,condition,organization_id,branch_id,campaign_id,suspended_at)
 SELECT 'INTEGRATION_ALERT','CAMPAIGN_REQUESTS_WAITING',k.organization_id,k.branch_id,k.id,COALESCE(k.last_deactivated_at,k.created_at)
 FROM campaign k WHERE k.id=NEW.campaign_id AND k.status<>'ACTIVE'
 ON CONFLICT ON CONSTRAINT operational_notification_campaign_stop DO NOTHING;
 RETURN NEW;
END $$;
CREATE TRIGGER source_processing_campaign_waiting_notice AFTER UPDATE ON source_processing
 FOR EACH ROW WHEN(NEW.state='NEEDS_ATTENTION' AND NEW.error_code='SOURCE_CAMPAIGN_INACTIVE') EXECUTE FUNCTION capture_waiting_campaign_request();
