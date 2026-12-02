CREATE TABLE identity_email_attempt (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 job_id uuid NOT NULL REFERENCES background_job(id),
 state text NOT NULL DEFAULT 'CLAIMED'
  CHECK (state IN ('CLAIMED','DISPATCHING','ACCEPTED','FAILED','UNKNOWN','SUPPRESSED','ABANDONED')),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 lease_until timestamptz NOT NULL,
 connection_version integer CHECK (connection_version>0),
 completed_at timestamptz,
 error_code text,
 CHECK (lease_until>claimed_at),
 CHECK ((state IN ('CLAIMED','DISPATCHING'))=(completed_at IS NULL)),
 CHECK (state NOT IN ('DISPATCHING','ACCEPTED','UNKNOWN') OR connection_version IS NOT NULL),
 CHECK (state<>'ACCEPTED' OR error_code IS NULL)
);
CREATE UNIQUE INDEX identity_email_attempt_pending ON identity_email_attempt(job_id) WHERE completed_at IS NULL;
CREATE INDEX identity_email_attempt_history ON identity_email_attempt(job_id,claimed_at DESC,id);

CREATE FUNCTION guard_identity_email_attempt() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE job background_job;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'IDENTITY_EMAIL_ATTEMPT_IMMUTABLE'; END IF;
 SELECT * INTO job FROM background_job WHERE id=NEW.job_id FOR SHARE;
 IF NOT FOUND OR job.queue<>'identity_email' OR job.status<>'RUNNING' THEN RAISE EXCEPTION 'IDENTITY_EMAIL_CLAIM_REQUIRED'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'CLAIMED' OR NEW.lease_until IS DISTINCT FROM job.locked_until OR NEW.connection_version IS NOT NULL
   THEN RAISE EXCEPTION 'IDENTITY_EMAIL_CLAIM_REQUIRED'; END IF;
 ELSE
  IF (NEW.id,NEW.job_id,NEW.claimed_at,NEW.lease_until) IS DISTINCT FROM (OLD.id,OLD.job_id,OLD.claimed_at,OLD.lease_until)
   OR OLD.completed_at IS NOT NULL OR OLD.state='CLAIMED' AND NEW.state NOT IN ('DISPATCHING','FAILED','SUPPRESSED','ABANDONED')
   OR OLD.state='DISPATCHING' AND (NEW.state NOT IN ('ACCEPTED','FAILED','UNKNOWN') OR NEW.connection_version IS DISTINCT FROM OLD.connection_version)
   THEN RAISE EXCEPTION 'IDENTITY_EMAIL_ATTEMPT_IMMUTABLE'; END IF;
  IF NEW.state IN ('DISPATCHING','ACCEPTED','FAILED','SUPPRESSED')
    AND (job.locked_until<=clock_timestamp() OR OLD.lease_until<=clock_timestamp()) THEN RAISE EXCEPTION 'IDENTITY_EMAIL_LEASE_EXPIRED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER identity_email_attempt_guard BEFORE INSERT OR UPDATE OR DELETE ON identity_email_attempt
 FOR EACH ROW EXECUTE FUNCTION guard_identity_email_attempt();

-- Older workers could neither prove rejection nor prove that an expired claim never sent.
UPDATE background_job SET status='DEAD',locked_until=NULL,last_error_code='EMAIL_DELIVERY_UNKNOWN',updated_at=clock_timestamp()
 WHERE queue='identity_email' AND (status='RUNNING' OR status IN ('QUEUED','DEAD') AND last_error_code='EMAIL_DELIVERY_FAILED');

CREATE FUNCTION guard_identity_email_envelope() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
BEGIN
 IF (NEW.id,NEW.queue,NEW.kind,NEW.payload,NEW.idempotency_key,NEW.created_at)
  IS DISTINCT FROM (OLD.id,OLD.queue,OLD.kind,OLD.payload,OLD.idempotency_key,OLD.created_at)
  THEN RAISE EXCEPTION 'IDENTITY_EMAIL_ENVELOPE_IMMUTABLE'; END IF;
 IF OLD.last_error_code='EMAIL_DELIVERY_UNKNOWN' THEN RAISE EXCEPTION 'IDENTITY_EMAIL_NO_REPLAY'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER identity_email_envelope_guard BEFORE UPDATE ON background_job
 FOR EACH ROW WHEN (OLD.queue='identity_email') EXECUTE FUNCTION guard_identity_email_envelope();
