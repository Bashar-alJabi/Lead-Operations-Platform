-- Every signed provider item is kept on its own: unknown or malformed items wait for review instead of refusing the batch.
-- A phone may be missing for customers identified by a business-scoped provider ID.
CREATE TABLE messaging_participant_identity (
 connection_id uuid NOT NULL REFERENCES integration_connection(id),
 provider_user_id text NOT NULL CHECK(provider_user_id ~ '^[A-Za-z0-9._-]{3,160}$'),
 participant_ref text NOT NULL CHECK(participant_ref ~ '^\+[1-9][0-9]{7,14}$'),
 method text NOT NULL CHECK(method IN ('SIGNED_EVENT','STAFF_CONFIRMED')),
 source_event_id uuid NOT NULL REFERENCES integration_event(id),
 confirmed_by uuid REFERENCES user_account(id),
 conflicted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(connection_id,provider_user_id),
 CHECK((method='STAFF_CONFIRMED')=(confirmed_by IS NOT NULL))
);

-- A link is evidence. It is never repointed: a contradiction only stops automatic use.
CREATE FUNCTION guard_messaging_participant_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE source_event integration_event;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'MESSAGING_PARTICIPANT_IDENTITY_RETAINED'; END IF;
 IF TG_OP='UPDATE' THEN
  IF (NEW.connection_id,NEW.provider_user_id,NEW.participant_ref,NEW.method,NEW.source_event_id,NEW.confirmed_by,NEW.created_at)
    IS DISTINCT FROM (OLD.connection_id,OLD.provider_user_id,OLD.participant_ref,OLD.method,OLD.source_event_id,OLD.confirmed_by,OLD.created_at)
   OR OLD.conflicted_at IS NOT NULL THEN RAISE EXCEPTION 'MESSAGING_PARTICIPANT_IDENTITY_IMMUTABLE'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO source_event FROM integration_event WHERE id=NEW.source_event_id;
 IF source_event.connection_id IS DISTINCT FROM NEW.connection_id OR source_event.event_kind<>'INBOUND_MESSAGE'
  OR source_event.payload->'message'->>'from_user_id' IS DISTINCT FROM NEW.provider_user_id
  OR (NEW.method='SIGNED_EVENT' AND source_event.participant_ref IS DISTINCT FROM NEW.participant_ref)
  OR (NEW.method='STAFF_CONFIRMED' AND source_event.participant_ref IS NOT NULL)
  THEN RAISE EXCEPTION 'MESSAGING_PARTICIPANT_IDENTITY_SOURCE'; END IF;
 NEW.created_at=clock_timestamp();NEW.conflicted_at=NULL;
 RETURN NEW;
END $$;
CREATE TRIGGER messaging_participant_identity_guard BEFORE INSERT OR UPDATE OR DELETE ON messaging_participant_identity
 FOR EACH ROW EXECUTE FUNCTION guard_messaging_participant_identity();

CREATE OR REPLACE FUNCTION preserve_messaging_event_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.event_kind NOT IN ('INBOUND_MESSAGE','DELIVERY_STATUS','CONTACT_PREFERENCE','UNRECOGNIZED') THEN RETURN NEW; END IF;
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'MESSAGING_EVENT_HISTORY_RETAINED'; END IF;
  IF (NEW.id,NEW.connection_id,NEW.provider_event_id,NEW.event_kind,NEW.provider_thread_ref,NEW.payload,NEW.received_at)
    IS DISTINCT FROM (OLD.id,OLD.connection_id,OLD.provider_event_id,OLD.event_kind,OLD.provider_thread_ref,OLD.payload,OLD.received_at)
    THEN RAISE EXCEPTION 'MESSAGING_EVENT_IDENTITY_IMMUTABLE'; END IF;
  -- A missing phone is completed only from an uncontradicted identity link of the same connection.
  IF NEW.participant_ref IS DISTINCT FROM OLD.participant_ref AND (OLD.participant_ref IS NOT NULL OR NOT EXISTS
    (SELECT 1 FROM messaging_participant_identity i WHERE i.connection_id=OLD.connection_id AND i.conflicted_at IS NULL
      AND i.participant_ref=NEW.participant_ref AND i.provider_user_id=CASE OLD.event_kind
        WHEN 'INBOUND_MESSAGE' THEN OLD.payload->'message'->>'from_user_id'
        WHEN 'CONTACT_PREFERENCE' THEN OLD.payload->>'providerUserId' END))
    THEN RAISE EXCEPTION 'MESSAGING_EVENT_IDENTITY_IMMUTABLE'; END IF;
  IF NEW.sender_id IS DISTINCT FROM OLD.sender_id AND (OLD.sender_id IS NOT NULL OR NEW.sender_id IS NULL OR NOT EXISTS
    (SELECT 1 FROM messaging_sender s WHERE s.id=NEW.sender_id AND s.connection_id=OLD.connection_id
      AND s.external_sender_id=OLD.payload->>'senderExternalId'))
    THEN RAISE EXCEPTION 'MESSAGING_EVENT_SENDER_INVALID'; END IF;
  IF OLD.state IN ('PROCESSED','IGNORED') AND
    (NEW.state,NEW.failure_code,NEW.lead_id,NEW.conversation_id,NEW.resolved_by,NEW.resolved_at,NEW.review_note)
    IS DISTINCT FROM (OLD.state,OLD.failure_code,OLD.lead_id,OLD.conversation_id,OLD.resolved_by,OLD.resolved_at,OLD.review_note)
    THEN RAISE EXCEPTION 'MESSAGING_EVENT_RESOLUTION_IMMUTABLE'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER messaging_event_identity_guard ON integration_event;
CREATE TRIGGER messaging_event_identity_guard BEFORE UPDATE OR DELETE ON integration_event
  FOR EACH ROW WHEN (OLD.event_kind IN ('INBOUND_MESSAGE','DELIVERY_STATUS','CONTACT_PREFERENCE','UNRECOGNIZED'))
  EXECUTE FUNCTION preserve_messaging_event_identity();

CREATE INDEX integration_event_unlinked_participant_idx ON integration_event(connection_id,(payload->'message'->>'from_user_id'))
 WHERE event_kind='INBOUND_MESSAGE' AND participant_ref IS NULL AND state='NEEDS_ATTENTION';
CREATE INDEX integration_event_unrecognized_idx ON integration_event(connection_id,received_at DESC,id DESC)
 WHERE event_kind='UNRECOGNIZED' AND state='NEEDS_ATTENTION';

-- Tell managers once while unreadable items wait. Later items join the same review list without another notice.
CREATE FUNCTION capture_unrecognized_event_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO operational_notification_source(event_type,organization_id,branch_id,connection_id,inbound_event_id,condition)
  SELECT 'INBOUND_REVIEW_REQUIRED',c.organization_id,c.branch_id,c.id,NEW.id,'UNRESOLVED' FROM integration_connection c
  WHERE c.id=NEW.connection_id AND c.kind='MESSAGING' AND NOT EXISTS(SELECT 1 FROM operational_notification_source s
   JOIN integration_event e ON e.id=s.inbound_event_id WHERE s.connection_id=c.id AND e.event_kind='UNRECOGNIZED' AND e.state='NEEDS_ATTENTION')
  ON CONFLICT(inbound_event_id) DO NOTHING;
 RETURN NULL;
END $$;
CREATE TRIGGER capture_unrecognized_event_notification AFTER INSERT ON integration_event
 FOR EACH ROW WHEN(NEW.event_kind='UNRECOGNIZED' AND NEW.state='NEEDS_ATTENTION')
 EXECUTE FUNCTION capture_unrecognized_event_notification();
