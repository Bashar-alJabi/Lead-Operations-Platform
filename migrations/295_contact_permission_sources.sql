-- Permission to answer an enquiry and permission to send marketing are different facts, each with its own evidence.
-- Nothing recorded before this migration says anything about marketing, so that scope starts as not known.
ALTER TABLE messaging_consent
 ADD COLUMN marketing_status text NOT NULL DEFAULT 'UNKNOWN' CHECK(marketing_status IN ('GRANTED','REVOKED','UNKNOWN')),
 ADD COLUMN marketing_evidence text,
 ADD COLUMN marketing_source text,
 ADD COLUMN evidence_branch_id uuid REFERENCES branch(id),
 ADD COLUMN marketing_branch_id uuid REFERENCES branch(id),
 ADD CONSTRAINT messaging_marketing_evidence CHECK(marketing_status<>'GRANTED' OR length(trim(marketing_evidence))>0);

-- A customer message that asks to stop. A clear one is recorded at once as the customer's own refusal. An unclear one stops
-- automated contact and waits for a person. The event is the identity, so a message without a conversation counts too.
CREATE TABLE messaging_stop_request (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 contact_id uuid NOT NULL REFERENCES contact(id),
 event_id uuid NOT NULL UNIQUE REFERENCES integration_event(id),
 conversation_id uuid REFERENCES conversation(id),
 message_id uuid REFERENCES conversation_message(id),
 certainty text NOT NULL CHECK(certainty IN ('CLEAR','POSSIBLE')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 decision text CHECK(decision IN ('STOP_ALL','STOP_MARKETING','NOT_A_REQUEST')),
 decided_by uuid REFERENCES user_account(id),
 decided_at timestamptz,
 note text CHECK(length(trim(note)) BETWEEN 3 AND 500),
 CHECK((conversation_id IS NULL)=(message_id IS NULL)),
 CHECK((decision IS NULL)=(decided_at IS NULL) AND (decision IS NOT NULL OR decided_by IS NULL)),
 CHECK(certainty='POSSIBLE' AND conversation_id IS NOT NULL OR certainty='CLEAR' AND decision IS NOT NULL),
 CHECK(decision IS DISTINCT FROM 'NOT_A_REQUEST' OR decided_by IS NOT NULL AND note IS NOT NULL)
);
CREATE UNIQUE INDEX messaging_stop_request_open ON messaging_stop_request(conversation_id) WHERE decision IS NULL;
CREATE INDEX messaging_stop_request_contact ON messaging_stop_request(contact_id) WHERE decision IS NULL;

ALTER TABLE messaging_consent_history
 ADD COLUMN marketing_status text NOT NULL DEFAULT 'UNKNOWN' CHECK(marketing_status IN ('GRANTED','REVOKED','UNKNOWN')),
 ADD COLUMN marketing_evidence text,
 ADD COLUMN marketing_source text,
 ADD COLUMN evidence_branch_id uuid REFERENCES branch(id),
 ADD COLUMN marketing_branch_id uuid REFERENCES branch(id),
 ADD COLUMN origin text NOT NULL DEFAULT 'STAFF' CHECK(origin IN ('STAFF','FORM','IMPORT','CUSTOMER_MESSAGE')),
 ADD COLUMN submission_id uuid REFERENCES source_submission(id),
 ADD COLUMN stop_request_id uuid REFERENCES messaging_stop_request(id),
 ALTER COLUMN changed_by DROP NOT NULL,
 ADD CONSTRAINT messaging_consent_writer CHECK(CASE origin WHEN 'STAFF' THEN changed_by IS NOT NULL
  WHEN 'CUSTOMER_MESSAGE' THEN stop_request_id IS NOT NULL ELSE submission_id IS NOT NULL END);
-- The audit entry of each version names the branch that recorded it. Without one the branch stays unknown and protected.
UPDATE messaging_consent mc SET evidence_branch_id=a.branch_id FROM audit_log a
 WHERE a.action='MESSAGING_CONSENT_UPDATED' AND a.target_type='CONTACT' AND a.target_id=mc.contact_id::text
  AND a.detail->>'channel'=mc.channel AND a.detail->>'version'=mc.version::text;

-- One row for each permission answer that arrived with a form, an import or a manual entry: who said what, where and when.
CREATE TABLE messaging_permission_capture (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 submission_id uuid NOT NULL REFERENCES source_submission(id),
 scope text NOT NULL CHECK(scope IN ('REPLY','MARKETING')),
 contact_id uuid NOT NULL REFERENCES contact(id),
 lead_id uuid NOT NULL REFERENCES lead(id),
 branch_id uuid NOT NULL REFERENCES branch(id),
 answer text NOT NULL CHECK(answer IN ('GRANTED','REVOKED')),
 origin text NOT NULL CHECK(origin IN ('STAFF','FORM','IMPORT')),
 source text NOT NULL CHECK(length(trim(source)) BETWEEN 3 AND 100),
 evidence text NOT NULL CHECK(length(trim(evidence)) BETWEEN 1 AND 2000),
 given_at timestamptz NOT NULL,
 recorded_by uuid REFERENCES user_account(id),
 -- A permission never replaces a refusal by itself, and a manager's entry never widens a contact other branches share.
 outcome text NOT NULL CHECK(outcome IN ('APPLIED','ALREADY_RECORDED','HELD_BY_REFUSAL','HELD_FOR_ADMINISTRATOR')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(submission_id,scope),
 CHECK(CASE origin WHEN 'STAFF' THEN recorded_by IS NOT NULL WHEN 'FORM' THEN recorded_by IS NULL ELSE true END),
 CHECK(answer='GRANTED' OR outcome IN ('APPLIED','ALREADY_RECORDED'))
);
CREATE INDEX messaging_permission_capture_contact ON messaging_permission_capture(contact_id,id DESC);

-- The provider's own marketing switch for one customer on one connection. It covers marketing only.
CREATE TABLE messaging_marketing_stop (
 connection_id uuid NOT NULL REFERENCES integration_connection(id),
 participant_ref text NOT NULL CHECK(participant_ref ~ '^\+[1-9][0-9]{7,14}$'),
 stopped boolean NOT NULL,
 signal text NOT NULL CHECK(signal IN ('CUSTOMER_PREFERENCE','PROVIDER_REJECTION')),
 signalled_at timestamptz NOT NULL,
 event_id uuid REFERENCES integration_event(id),
 message_id uuid REFERENCES conversation_message(id),
 PRIMARY KEY(connection_id,participant_ref),
 CHECK(num_nonnulls(event_id,message_id)=1 AND (signal='CUSTOMER_PREFERENCE')=(event_id IS NOT NULL)),
 CHECK(stopped OR signal='CUSTOMER_PREFERENCE')
);

CREATE FUNCTION guard_permission_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' OR TG_TABLE_NAME<>'messaging_stop_request' THEN RAISE EXCEPTION 'PERMISSION_EVIDENCE_IMMUTABLE'; END IF;
 IF OLD.decision IS NOT NULL OR (NEW.id,NEW.contact_id,NEW.event_id,NEW.conversation_id,NEW.message_id,NEW.certainty,NEW.created_at)
  IS DISTINCT FROM (OLD.id,OLD.contact_id,OLD.event_id,OLD.conversation_id,OLD.message_id,OLD.certainty,OLD.created_at)
  THEN RAISE EXCEPTION 'PERMISSION_EVIDENCE_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER messaging_permission_capture_guard BEFORE UPDATE OR DELETE ON messaging_permission_capture
 FOR EACH ROW EXECUTE FUNCTION guard_permission_evidence();
CREATE TRIGGER messaging_stop_request_guard BEFORE UPDATE OR DELETE ON messaging_stop_request
 FOR EACH ROW EXECUTE FUNCTION guard_permission_evidence();

-- An undecided stop request returns as the reason for attention when another reason is resolved.
CREATE OR REPLACE FUNCTION preserve_open_delivery_attention() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM message_delivery_failure WHERE conversation_id=NEW.id AND review_id IS NULL AND recovered_at IS NULL)
 THEN NEW.needs_attention_reason='DELIVERY_FAILED';
 ELSIF EXISTS(SELECT 1 FROM messaging_stop_request WHERE conversation_id=NEW.id AND decision IS NULL)
 THEN NEW.needs_attention_reason='CUSTOMER_STOP_REQUEST'; END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION conversation_attention_code(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN value IS NULL THEN NULL
  WHEN value IN ('SEND_OUTCOME_UNKNOWN','DELIVERY_FAILED','PARTICIPANT_CHANGED','CONNECTION_SENDER_MISMATCH','AMBIGUOUS_ACTIVE_CONVERSATIONS','NO_HUMAN_CONTROLLER','CUSTOMER_STOP_REQUEST') THEN value
  WHEN value LIKE 'PINNED\_%' ESCAPE '\' THEN 'PINNED_SENDER_REVIEW_REQUIRED'
  WHEN value LIKE 'TEMPLATE\_%' ESCAPE '\' THEN 'TEMPLATE_REVIEW_REQUIRED'
  ELSE 'REVIEW_REQUIRED' END
$$;

CREATE INDEX integration_event_preference_pending ON integration_event(processing_available_at,received_at,id)
 WHERE event_kind='CONTACT_PREFERENCE' AND state IN ('RECEIVED','NEEDS_ATTENTION');

-- An import may carry permission columns. The person who maps one states where the customers' answers come from.
CREATE OR REPLACE FUNCTION lead_import_mapping_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE j lead_import_file;s lead_import_sheet;e jsonb;kind text;column_index integer;mapped_field_id uuid;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'IMPORT_MAPPING_IMMUTABLE';END IF;
 SELECT * INTO j FROM lead_import_file WHERE id=NEW.file_id FOR UPDATE;
 IF j.id IS NULL OR j.state<>'REVIEW' OR j.expires_at<=clock_timestamp() OR j.purged_at IS NOT NULL OR NOT lead_import_authority(j)
  OR NOT google_import_source_current(j) OR NEW.configuration_hash IS DISTINCT FROM lead_import_mapping_config(j)
  OR NEW.created_at<transaction_timestamp() OR NEW.created_at>clock_timestamp()
  OR NEW.version<>COALESCE((SELECT max(version)+1 FROM lead_import_mapping_revision WHERE file_id=j.id AND sheet_index=NEW.sheet_index),1)
  OR NOT EXISTS(SELECT 1 FROM user_session us WHERE us.id=NEW.session_id AND us.user_id=j.actor_id AND us.revoked_at IS NULL AND us.expires_at>clock_timestamp())
  OR NOT EXISTS(SELECT 1 FROM audit_log a WHERE a.organization_id=j.organization_id AND a.branch_id=j.branch_id
   AND a.target_type='LEAD_IMPORT_FILE' AND a.target_id=j.id::text AND a.action='IMPORT_MAPPING_SAVED' AND a.actor_user_id=j.actor_id
   AND ai_row_inserted_here(a.xmin) AND a.detail->>'version'=NEW.version::text AND a.detail->>'sheet'=NEW.sheet_index::text
   AND a.detail->>'sessionId'=NEW.session_id::text AND a.detail->>'requestId'=NEW.request_key::text AND a.detail->>'configurationHash'=NEW.configuration_hash)
  THEN RAISE EXCEPTION 'IMPORT_MAPPING_CURRENT_PROOF';END IF;
 SELECT * INTO s FROM lead_import_sheet WHERE file_id=j.id AND sheet_index=NEW.sheet_index;
 IF s.file_id IS NULL THEN RAISE EXCEPTION 'IMPORT_MAPPING_SHEET';END IF;
 IF (SELECT count(DISTINCT x->>'column') FROM jsonb_array_elements(NEW.entries) x)<>jsonb_array_length(NEW.entries)
  OR (SELECT count(DISTINCT CASE WHEN x->>'kind'='LEAD_FIELD' THEN 'FIELD:'||(x->>'fieldId') ELSE x->>'kind' END)
      FROM jsonb_array_elements(NEW.entries) x)<>jsonb_array_length(NEW.entries) THEN RAISE EXCEPTION 'IMPORT_MAPPING_DUPLICATE';END IF;
 FOR e IN SELECT * FROM jsonb_array_elements(NEW.entries) LOOP
  IF jsonb_typeof(e)<>'object' OR jsonb_typeof(e->'column')<>'number' OR (e->>'column')!~'^[0-9]+$'
   OR jsonb_typeof(e->'kind')<>'string' OR e->>'kind' NOT IN ('CONTACT_NAME','CONTACT_PHONE','CONTACT_EMAIL','LEAD_FIELD','REPLY_PERMISSION','MARKETING_PERMISSION')
   OR NOT(e ? 'column' AND e ? 'kind') OR (e-ARRAY['column','kind','fieldId','evidence'])<>'{}'::jsonb
   OR (e->>'kind' IN ('REPLY_PERMISSION','MARKETING_PERMISSION'))<>(e ? 'evidence')
   OR e ? 'evidence' AND (jsonb_typeof(e->'evidence')<>'string' OR length(trim(e->>'evidence')) NOT BETWEEN 10 AND 500)
   THEN RAISE EXCEPTION 'IMPORT_MAPPING_ENTRY';END IF;
  column_index=(e->>'column')::integer;kind=e->>'kind';
  IF column_index<0 OR column_index>=jsonb_array_length(s.headers) THEN RAISE EXCEPTION 'IMPORT_MAPPING_COLUMN';END IF;
  IF kind='LEAD_FIELD' THEN
   IF jsonb_typeof(e->'fieldId') IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'IMPORT_MAPPING_FIELD';END IF;mapped_field_id=(e->>'fieldId')::uuid;
   IF NOT EXISTS(SELECT 1 FROM field_definition fd JOIN campaign_field cf ON cf.field_id=fd.id
    WHERE cf.campaign_id=j.campaign_id AND fd.id=mapped_field_id AND fd.organization_id=j.organization_id
     AND (fd.branch_id IS NULL OR fd.branch_id=j.branch_id) AND (fd.campaign_id IS NULL OR fd.campaign_id=j.campaign_id)
     AND fd.active AND cf.active AND fd.value_mode IN ('SOURCE','MANUAL') AND fd.field_type<>'CALCULATED'
     AND (j.actor_role='SUPER_ADMIN' OR cf.visible_to_manager AND (fd.value_mode='SOURCE' OR cf.editable_by_manager)))
    THEN RAISE EXCEPTION 'IMPORT_MAPPING_FIELD';END IF;
  ELSIF e ? 'fieldId' THEN RAISE EXCEPTION 'IMPORT_MAPPING_FIELD';END IF;
 END LOOP;RETURN NEW;
END $$;
