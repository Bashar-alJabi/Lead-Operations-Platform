CREATE TABLE notification_destination_challenge (
 user_id uuid NOT NULL REFERENCES user_account(id),
 channel text NOT NULL CHECK(channel IN ('EMAIL','WHATSAPP')),
 id uuid NOT NULL UNIQUE,
 session_id uuid NOT NULL REFERENCES user_session(id),
 address_digest bytea NOT NULL CHECK(octet_length(address_digest)=32),
 destination_version integer,
 digest bytea NOT NULL CHECK(octet_length(digest)=32),
 issued_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 window_started_at timestamptz NOT NULL,
 sent_count integer NOT NULL CHECK(sent_count BETWEEN 1 AND 5),
 attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 delivered boolean NOT NULL DEFAULT false,
 consumed boolean NOT NULL DEFAULT false,
 PRIMARY KEY(user_id,channel),
 CHECK((channel='WHATSAPP')=(destination_version IS NOT NULL))
);

CREATE TABLE notification_email_destination (
 user_id uuid PRIMARY KEY REFERENCES user_account(id),
 address text NOT NULL CHECK(length(address) BETWEEN 3 AND 254),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE staff_messaging_ownership (
 user_id uuid PRIMARY KEY REFERENCES staff_messaging_destination(user_id),
 version integer NOT NULL CHECK(version>0),
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION require_staff_messaging_ownership() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.operation='GRANT' AND NOT EXISTS(
   SELECT 1 FROM notification_destination_challenge v
   WHERE v.user_id=NEW.user_id AND v.channel='WHATSAPP' AND v.session_id=NEW.session_id
     AND v.destination_version=NEW.version-1 AND v.consumed AND v.delivered
     AND v.expires_at>statement_timestamp())
 THEN RAISE EXCEPTION 'STAFF_DESTINATION_VERIFICATION_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER staff_messaging_destination_ownership BEFORE INSERT OR UPDATE ON staff_messaging_destination
 FOR EACH ROW EXECUTE FUNCTION require_staff_messaging_ownership();

CREATE OR REPLACE FUNCTION staff_messaging_recipient(eid uuid,uid uuid,locale text)
 RETURNS TABLE(preference_version integer,destination_version integer) LANGUAGE sql STABLE AS $$
 SELECT p.version,d.version FROM notification_event e
 JOIN user_account u ON u.id=uid AND u.active AND u.role IN ('MANAGER','AGENT') AND u.branch_id=e.branch_id AND u.organization_id=e.organization_id
 JOIN staff_messaging_destination d ON d.user_id=u.id AND d.branch_id=u.branch_id AND d.organization_id=u.organization_id AND d.user_role=u.role
   AND d.phone IS NOT NULL AND d.consented_since<=e.created_at
 JOIN staff_messaging_ownership v ON v.user_id=d.user_id AND v.version=d.version AND v.verified_at<=e.created_at
 JOIN staff_messaging_preference p ON p.user_id=u.id AND p.event_type=e.event_type AND p.language=locale AND p.enabled AND p.enabled_since<=e.created_at
 WHERE e.id=eid AND notification_access(e.id,u.id)
$$;
