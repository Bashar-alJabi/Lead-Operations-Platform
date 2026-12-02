CREATE TABLE ai_runtime_approval (
 campaign_id uuid NOT NULL REFERENCES campaign(id),
 capability text NOT NULL CHECK(capability IN ('COPILOT','OPERATIONS','AUTOMATION','SIMULATION','CUSTOMER_INFERENCE','CUSTOMER_DISPATCH')),
 version integer NOT NULL DEFAULT 1 CHECK(version>0),
 enabled boolean NOT NULL,
 mode text NOT NULL CHECK(mode IN ('LIVE','SYNTHETIC')),
 context_hash text CHECK(context_hash ~ '^[a-f0-9]{64}$'),
 expires_at timestamptz,
 requests_per_hour integer CHECK(requests_per_hour BETWEEN 1 AND 10000),
 tokens_per_hour integer CHECK(tokens_per_hour BETWEEN 128 AND 10000000),
 concurrency integer CHECK(concurrency BETWEEN 1 AND 20),
 actor_id uuid NOT NULL REFERENCES user_account(id),
 session_id uuid NOT NULL REFERENCES user_session(id),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 500),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(campaign_id,capability),
 CHECK(enabled=(context_hash IS NOT NULL AND expires_at IS NOT NULL AND requests_per_hour IS NOT NULL
  AND tokens_per_hour IS NOT NULL AND concurrency IS NOT NULL))
);

CREATE TABLE ai_runtime_approval_history (
 campaign_id uuid NOT NULL REFERENCES campaign(id),
 capability text NOT NULL,
 version integer NOT NULL,
 snapshot jsonb NOT NULL,
 PRIMARY KEY(campaign_id,capability,version)
);

CREATE FUNCTION guard_ai_runtime_approval() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE organization_key uuid; branch_key uuid; is_branch_active boolean; campaign_state text;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'AI_RUNTIME_HISTORY_REQUIRED'; END IF;
 IF TG_OP='INSERT' AND NEW.version<>1 OR TG_OP='UPDATE'
  AND ((NEW.campaign_id,NEW.capability) IS DISTINCT FROM (OLD.campaign_id,OLD.capability) OR NEW.version<>OLD.version+1)
 THEN RAISE EXCEPTION 'AI_RUNTIME_VERSION_CONFLICT'; END IF;
 SELECT c.organization_id,b.id,b.active,c.status INTO organization_key,branch_key,is_branch_active,campaign_state
  FROM campaign c JOIN branch b ON b.id=c.branch_id AND b.organization_id=c.organization_id
  WHERE c.id=NEW.campaign_id FOR SHARE OF b,c;
 IF NOT EXISTS (SELECT 1 FROM user_account u JOIN user_session s ON s.user_id=u.id
  WHERE u.id=NEW.actor_id AND u.organization_id=organization_key AND u.active AND u.role='SUPER_ADMIN'
   AND s.id=NEW.session_id AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF u,s)
 THEN RAISE EXCEPTION 'AI_RUNTIME_ACCESS_REVOKED'; END IF;
 IF NEW.enabled AND (NOT is_branch_active OR NEW.expires_at<=clock_timestamp()
  OR NEW.capability IN ('CUSTOMER_INFERENCE','CUSTOMER_DISPATCH') AND campaign_state<>'ACTIVE')
 THEN RAISE EXCEPTION 'AI_RUNTIME_PREREQUISITES_REQUIRED'; END IF;
 IF NEW.mode='SYNTHETIC' AND current_database()<>'lead_operations_test' THEN RAISE EXCEPTION 'AI_RUNTIME_SYNTHETIC_DATABASE_REQUIRED'; END IF;
 NEW.updated_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER ai_runtime_approval_guard BEFORE INSERT OR UPDATE OR DELETE ON ai_runtime_approval
 FOR EACH ROW EXECUTE FUNCTION guard_ai_runtime_approval();

CREATE FUNCTION record_ai_runtime_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO ai_runtime_approval_history VALUES(NEW.campaign_id,NEW.capability,NEW.version,to_jsonb(NEW)-'session_id');
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
 SELECT c.organization_id,c.branch_id,NEW.actor_id,CASE WHEN NEW.enabled THEN 'AI_RUNTIME_APPROVED' ELSE 'AI_RUNTIME_REVOKED' END,
  'CAMPAIGN',c.id,jsonb_build_object('capability',NEW.capability,'mode',NEW.mode,'version',NEW.version,'reason',NEW.reason)
 FROM campaign c WHERE c.id=NEW.campaign_id;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_runtime_approval_record AFTER INSERT OR UPDATE ON ai_runtime_approval
 FOR EACH ROW EXECUTE FUNCTION record_ai_runtime_approval();

CREATE FUNCTION guard_ai_runtime_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' OR pg_trigger_depth()<2 THEN RAISE EXCEPTION 'AI_RUNTIME_HISTORY_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_runtime_history_guard BEFORE INSERT OR UPDATE OR DELETE ON ai_runtime_approval_history
 FOR EACH ROW EXECUTE FUNCTION guard_ai_runtime_history();

CREATE TABLE ai_runtime_inference_attempt (
 operation_id uuid PRIMARY KEY,
 campaign_id uuid NOT NULL,
 capability text NOT NULL CHECK(capability<>'CUSTOMER_DISPATCH'),
 approval_version integer NOT NULL,
 profile_id uuid NOT NULL REFERENCES ai_model_profile(id),
 output_tokens integer NOT NULL CHECK(output_tokens BETWEEN 128 AND 16384),
 state text NOT NULL DEFAULT 'PREPARED' CHECK(state IN ('PREPARED','COMPLETED','REJECTED','UNKNOWN')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 FOREIGN KEY(campaign_id,capability,approval_version) REFERENCES ai_runtime_approval_history(campaign_id,capability,version),
 CHECK((state='PREPARED')=(finished_at IS NULL))
);
CREATE INDEX ai_runtime_attempt_budget_idx ON ai_runtime_inference_attempt(campaign_id,capability,created_at DESC);

CREATE FUNCTION guard_ai_runtime_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'AI_RUNTIME_ATTEMPT_IMMUTABLE'; END IF;
 IF TG_OP='INSERT' THEN
  IF NEW.state<>'PREPARED' OR NOT EXISTS (SELECT 1 FROM ai_runtime_approval a WHERE a.campaign_id=NEW.campaign_id
   AND a.capability=NEW.capability AND a.version=NEW.approval_version AND a.enabled AND a.expires_at>clock_timestamp() FOR SHARE)
  THEN RAISE EXCEPTION 'AI_RUNTIME_APPROVAL_REQUIRED'; END IF;
  NEW.created_at=clock_timestamp();
  RETURN NEW;
 END IF;
 IF OLD.state<>'PREPARED' OR NEW.state='PREPARED' OR
  ROW(NEW.operation_id,NEW.campaign_id,NEW.capability,NEW.approval_version,NEW.profile_id,NEW.output_tokens,NEW.created_at)
   IS DISTINCT FROM ROW(OLD.operation_id,OLD.campaign_id,OLD.capability,OLD.approval_version,OLD.profile_id,OLD.output_tokens,OLD.created_at)
 THEN RAISE EXCEPTION 'AI_RUNTIME_ATTEMPT_IMMUTABLE'; END IF;
 NEW.finished_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER ai_runtime_attempt_guard BEFORE INSERT OR UPDATE OR DELETE ON ai_runtime_inference_attempt
 FOR EACH ROW EXECUTE FUNCTION guard_ai_runtime_attempt();
