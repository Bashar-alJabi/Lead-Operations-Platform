-- The encryption key of the server can be replaced. Every sealed record says which version sealed it.
-- Published rules only accepted version 1. Existing rows all satisfy the new rules.

-- Recognises each key without storing it, so a wrong key is refused when the server starts.
CREATE TABLE credential_key (
 version integer PRIMARY KEY CHECK(version>0),
 fingerprint bytea NOT NULL UNIQUE CHECK(octet_length(fingerprint)=32),
 first_used_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- One line each time a credential in use was sealed again with a newer key. Nothing of the credential is kept here.
CREATE TABLE credential_reseal (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 source text NOT NULL CHECK(source IN ('connection_secret','source_resource_secret','user_authenticator')),
 record_id uuid NOT NULL,from_version integer NOT NULL CHECK(from_version>0),to_version integer NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),recorded_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
 CHECK(to_version>from_version),UNIQUE(source,record_id,to_version)
);
CREATE FUNCTION guard_credential_key_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'CREDENTIAL_KEY_HISTORY_IMMUTABLE'; END IF;RETURN NEW;
END $$;
CREATE TRIGGER credential_key_guard BEFORE UPDATE OR DELETE ON credential_key FOR EACH ROW EXECUTE FUNCTION guard_credential_key_history();
CREATE TRIGGER credential_reseal_guard BEFORE UPDATE OR DELETE ON credential_reseal FOR EACH ROW EXECUTE FUNCTION guard_credential_key_history();
CREATE FUNCTION credential_resealed(record_source text,record uuid,old_version integer,new_version integer) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT new_version>old_version AND EXISTS(SELECT 1 FROM credential_reseal r WHERE r.source=record_source AND r.record_id=record
  AND r.from_version=old_version AND r.to_version=new_version AND r.recorded_xid=pg_current_xact_id())
$$;

ALTER TABLE google_picker_settings DROP CONSTRAINT google_picker_settings_key_version_check;
ALTER TABLE google_picker_settings ADD CONSTRAINT google_picker_settings_key_version_check CHECK(key_version>0);
ALTER TABLE payment_checkout_ack DROP CONSTRAINT payment_checkout_ack_key_version_check;
ALTER TABLE payment_checkout_ack ADD CONSTRAINT payment_checkout_ack_key_version_check CHECK(key_version>0);
ALTER TABLE payment_independent_checkout_snapshot DROP CONSTRAINT payment_independent_checkout_snapshot_key_version_check;
ALTER TABLE payment_independent_checkout_snapshot ADD CONSTRAINT payment_independent_checkout_snapshot_key_version_check CHECK(key_version>0);
ALTER TABLE payment_independent_read_credential DROP CONSTRAINT payment_independent_read_credential_key_version_check;
ALTER TABLE payment_independent_read_credential ADD CONSTRAINT payment_independent_read_credential_key_version_check CHECK(key_version>0);
ALTER TABLE payment_link_intent DROP CONSTRAINT payment_link_intent_key_version_check;
ALTER TABLE payment_link_intent ADD CONSTRAINT payment_link_intent_key_version_check CHECK(key_version>0);
ALTER TABLE payment_receipt_credential DROP CONSTRAINT payment_receipt_credential_key_version_check;
ALTER TABLE payment_receipt_credential ADD CONSTRAINT payment_receipt_credential_key_version_check CHECK(key_version>0);
ALTER TABLE payment_webhook_event DROP CONSTRAINT payment_webhook_event_key_version_check;
ALTER TABLE payment_webhook_event ADD CONSTRAINT payment_webhook_event_key_version_check CHECK(key_version>0);
ALTER TABLE payment_webhook DROP CONSTRAINT payment_webhook_secret_shape_check;
ALTER TABLE payment_webhook ADD CONSTRAINT payment_webhook_secret_shape_check CHECK(
 (ciphertext IS NULL AND nonce IS NULL AND auth_tag IS NULL AND key_version IS NULL) OR
 (external_endpoint_id IS NOT NULL AND ciphertext IS NOT NULL AND nonce IS NOT NULL AND auth_tag IS NOT NULL AND key_version IS NOT NULL
  AND key_version>0 AND octet_length(nonce)=12 AND octet_length(auth_tag)=16));
ALTER TABLE messaging_template_sample DROP CONSTRAINT messaging_template_sample_check1;
ALTER TABLE messaging_template_sample ADD CONSTRAINT messaging_template_sample_check1 CHECK(
 (state='READY' AND handle_ciphertext IS NOT NULL AND handle_nonce IS NOT NULL AND handle_auth_tag IS NOT NULL
  AND handle_key_version IS NOT NULL AND handle_key_version>0) OR
 (state<>'READY' AND handle_ciphertext IS NULL AND handle_nonce IS NULL AND handle_auth_tag IS NULL AND handle_key_version IS NULL));

-- Unchanged rules, except that a newer key version is accepted and sealing the same credential again is not a new credential.
CREATE OR REPLACE FUNCTION require_google_secret_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid;
BEGIN
 IF TG_OP='UPDATE' AND NEW.connection_id=OLD.connection_id AND credential_resealed('connection_secret',NEW.connection_id,OLD.key_version,NEW.key_version) THEN RETURN NULL; END IF;
 cid=CASE WHEN TG_OP='DELETE' THEN OLD.connection_id ELSE NEW.connection_id END;
 IF EXISTS(SELECT 1 FROM integration_connection WHERE id=cid AND kind='GOOGLE') THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'GOOGLE_HISTORY_RETAINED'; END IF;
  IF octet_length(NEW.ciphertext)<1 OR octet_length(NEW.nonce)<>12 OR octet_length(NEW.auth_tag)<>16 OR NEW.key_version<1 OR NOT EXISTS(
   SELECT 1 FROM google_connection_revision r JOIN integration_connection c ON c.id=r.connection_id AND c.version=r.version
   WHERE r.connection_id=cid AND r.secret_changed AND r.recorded_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'GOOGLE_CREDENTIAL_REVISION_REQUIRED'; END IF;
 END IF;RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION require_email_secret_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cid uuid;BEGIN
 IF TG_OP='UPDATE' AND NEW.connection_id=OLD.connection_id AND credential_resealed('connection_secret',NEW.connection_id,OLD.key_version,NEW.key_version) THEN RETURN NULL; END IF;
 cid=CASE WHEN TG_OP='DELETE' THEN OLD.connection_id ELSE NEW.connection_id END;
 IF EXISTS(SELECT 1 FROM operational_email_connection WHERE connection_id=cid) THEN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'EMAIL_HISTORY_RETAINED';END IF;
  IF octet_length(NEW.ciphertext)<1 OR octet_length(NEW.nonce)<>12 OR octet_length(NEW.auth_tag)<>16 OR NEW.key_version<1 OR NOT EXISTS(SELECT 1 FROM email_connection_revision r JOIN integration_connection c ON c.id=r.connection_id AND c.version=r.version WHERE r.connection_id=cid AND r.secret_changed AND r.recorded_xid=pg_current_xact_id()) THEN RAISE EXCEPTION 'EMAIL_CREDENTIAL_REVISION_REQUIRED';END IF;
 END IF;RETURN NEW;END $$;

CREATE OR REPLACE FUNCTION guard_generic_source_setup_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c integration_connection; previous generic_source_setup_revision;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'GENERIC_SOURCE_SETUP_IMMUTABLE'; END IF;
 SELECT * INTO c FROM integration_connection WHERE id=NEW.connection_id AND kind='GENERIC_SOURCE'
  AND provider='SIGNED_WEBHOOK' AND version=NEW.version AND ai_row_inserted_here(xmin);
 IF NOT FOUND THEN RAISE EXCEPTION 'GENERIC_SOURCE_SETUP_PROOF_REQUIRED'; END IF;
 SELECT * INTO previous FROM generic_source_setup_revision WHERE connection_id=c.id ORDER BY version DESC LIMIT 1;
 IF NEW.version<>COALESCE(previous.version+1,1) OR (NEW.operation='CREATE')<>(NEW.version=1)
  OR (NEW.operation='DISABLE')<>(c.status='DISABLED') OR (NEW.operation<>'DISABLE' AND c.status<>'NOT_CONFIGURED')
  OR (NEW.operation='DISABLE' AND previous.operation='DISABLE')
  OR NOT EXISTS(
   SELECT 1 FROM user_account u JOIN user_session s ON s.user_id=u.id JOIN branch b ON b.id=c.branch_id
   WHERE u.id=NEW.actor_id AND u.active AND u.organization_id=c.organization_id AND b.organization_id=c.organization_id
    AND (u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=c.branch_id)
    AND (b.active OR NEW.operation='DISABLE')
    AND s.id=NEW.session_id AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF u,s,b
  )
  OR NEW.operation<>'DISABLE' AND NOT EXISTS(
   SELECT 1 FROM connection_secret s WHERE s.connection_id=c.id AND ai_row_inserted_here(s.xmin)
    AND s.key_version>0 AND octet_length(s.nonce)=12 AND octet_length(s.auth_tag)=16 AND octet_length(s.ciphertext)=64
  )
 THEN RAISE EXCEPTION 'GENERIC_SOURCE_SETUP_PROOF_REQUIRED'; END IF;
 NEW.changed_at=statement_timestamp();
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION check_generic_source_secret_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c integration_connection; cid uuid;
BEGIN
 IF TG_OP='UPDATE' AND NEW.connection_id=OLD.connection_id AND credential_resealed('connection_secret',NEW.connection_id,OLD.key_version,NEW.key_version) THEN RETURN NULL; END IF;
 IF TG_OP='UPDATE' AND NEW.connection_id<>OLD.connection_id AND EXISTS(
  SELECT 1 FROM integration_connection WHERE id=OLD.connection_id AND kind='GENERIC_SOURCE' AND provider='SIGNED_WEBHOOK'
 ) THEN RAISE EXCEPTION 'GENERIC_SOURCE_SECRET_ROTATION_REQUIRED'; END IF;
 cid=CASE WHEN TG_OP='DELETE' THEN OLD.connection_id ELSE NEW.connection_id END;
 SELECT * INTO c FROM integration_connection WHERE id=cid AND kind='GENERIC_SOURCE' AND provider='SIGNED_WEBHOOK';
 IF FOUND AND (TG_OP='DELETE' OR NOT EXISTS(
  SELECT 1 FROM generic_source_setup_revision r WHERE r.connection_id=c.id AND r.version=c.version
   AND r.operation IN ('CREATE','ROTATE') AND ai_row_inserted_here(r.xmin)
 )) THEN RAISE EXCEPTION 'GENERIC_SOURCE_SECRET_ROTATION_REQUIRED'; END IF;
 RETURN NULL;
END $$;
