ALTER TABLE ai_local_action_queue DROP CONSTRAINT ai_local_action_queue_state_check,
 DROP CONSTRAINT ai_local_action_queue_operation_check,
 DROP CONSTRAINT ai_local_action_queue_error_code_check,
 DROP CONSTRAINT ai_local_action_queue_check;
ALTER TABLE ai_local_action_queue ADD CHECK(state IN ('WAITING','DEAD_LETTER','COMPLETED','BLOCKED')),
 ADD CHECK(operation IN ('ADMIT','COMPLETE','FAILURE','HUMAN_RETRY','BLOCK')),
 ADD CHECK(error_code IS NULL OR error_code IN ('AI_LOCAL_ACTION_FAILED','AI_RUNTIME_APPROVAL_REVOKED')),
 ADD CHECK(state='WAITING' AND failure_count<5 AND isfinite(available_at)
  OR state='DEAD_LETTER' AND failure_count=5 AND available_at='infinity'
  OR state IN ('COMPLETED','BLOCKED') AND available_at='infinity');

CREATE OR REPLACE FUNCTION guard_ai_local_action_queue() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p record;jstate text;receipt_id uuid;receipt_xid xid;u record;ctx jsonb;BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_QUEUE_HISTORY_RETAINED';END IF;
 SELECT * INTO p FROM ai_customer_proposal WHERE id=NEW.proposal_id;
 IF NEW.kind='QUALIFICATION' THEN
   SELECT state INTO jstate FROM ai_customer_action_job WHERE proposal_id=NEW.proposal_id;
   SELECT a.id,a.xmin INTO receipt_id,receipt_xid FROM ai_customer_action a WHERE proposal_id=NEW.proposal_id;
 ELSIF NEW.kind='SEND' THEN
   SELECT state INTO jstate FROM ai_customer_send_job WHERE proposal_id=NEW.proposal_id;
   SELECT a.id,a.xmin INTO receipt_id,receipt_xid FROM ai_customer_send_action a WHERE proposal_id=NEW.proposal_id;
 ELSE
   SELECT state INTO jstate FROM ai_customer_handoff_job WHERE proposal_id=NEW.proposal_id;
   SELECT a.id,a.xmin INTO receipt_id,receipt_xid FROM ai_customer_handoff_action a WHERE proposal_id=NEW.proposal_id;
 END IF;
 IF p IS NULL OR jstate IS NULL THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_JOB_SOURCE_REQUIRED';END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.operation<>'ADMIT' OR NEW.version<>1 OR jstate<>'QUEUED' OR receipt_id IS NOT NULL
     OR NEW.organization_id IS NOT NULL AND NEW.organization_id<>p.organization_id OR NEW.branch_id IS NOT NULL AND NEW.branch_id<>p.branch_id
     OR NEW.campaign_id IS NOT NULL AND NEW.campaign_id<>p.campaign_id OR NEW.lead_id IS NOT NULL AND NEW.lead_id<>p.lead_id
     OR NEW.conversation_id IS NOT NULL AND NEW.conversation_id<>p.conversation_id THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_ADMISSION_REQUIRED';END IF;
   NEW.organization_id=p.organization_id;NEW.branch_id=p.branch_id;NEW.campaign_id=p.campaign_id;NEW.lead_id=p.lead_id;NEW.conversation_id=p.conversation_id;
 ELSE
   IF (NEW.id,NEW.proposal_id,NEW.kind,NEW.organization_id,NEW.branch_id,NEW.campaign_id,NEW.lead_id,NEW.conversation_id)
     IS DISTINCT FROM (OLD.id,OLD.proposal_id,OLD.kind,OLD.organization_id,OLD.branch_id,OLD.campaign_id,OLD.lead_id,OLD.conversation_id)
     OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_QUEUE_VERSION_REQUIRED';END IF;
   IF OLD.state IN ('COMPLETED','BLOCKED') OR NEW.operation='ADMIT' THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_QUEUE_TERMINAL';END IF;
 END IF;
 NEW.updated_at=ai_local_action_now();
 IF NEW.operation='ADMIT' THEN
   NEW.state='WAITING';NEW.failure_count=0;NEW.available_at=NEW.updated_at;NEW.error_code=NULL;
 ELSIF NEW.operation='COMPLETE' THEN
   IF jstate<>'DONE' OR receipt_id IS NULL OR NOT ai_row_inserted_here(receipt_xid) THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_FRESH_RECEIPT_REQUIRED';END IF;
   NEW.state='COMPLETED';NEW.failure_count=OLD.failure_count;NEW.available_at='infinity';NEW.error_code=NULL;
 ELSIF NEW.operation='BLOCK' THEN
   IF jstate<>'QUEUED' OR receipt_id IS NOT NULL OR OLD.state<>'WAITING' OR OLD.available_at>NEW.updated_at
     THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_DUE_JOB_REQUIRED';END IF;
   NEW.state='BLOCKED';NEW.failure_count=OLD.failure_count;NEW.available_at='infinity';NEW.error_code='AI_RUNTIME_APPROVAL_REVOKED';
 ELSIF NEW.operation='FAILURE' THEN
   IF jstate<>'QUEUED' OR receipt_id IS NOT NULL OR OLD.state<>'WAITING' OR OLD.failure_count>=5 OR OLD.available_at>NEW.updated_at THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_DUE_JOB_REQUIRED';END IF;
   NEW.failure_count=OLD.failure_count+1;NEW.state=CASE WHEN NEW.failure_count=5 THEN 'DEAD_LETTER' ELSE 'WAITING' END;
   NEW.available_at=CASE WHEN NEW.failure_count=5 THEN 'infinity'::timestamptz ELSE NEW.updated_at+make_interval(secs=>power(2,NEW.failure_count)::integer) END;
   NEW.error_code='AI_LOCAL_ACTION_FAILED';
 ELSE
   -- Queue -> Branch -> real current User/Session -> Domain dependency locks, matching the worker.
   PERFORM 1 FROM branch WHERE id=p.branch_id AND organization_id=p.organization_id FOR UPDATE;
   IF NOT FOUND OR NOT notification_session(NEW.actor_id,NEW.session_id) THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_CURRENT_RECOVERY_REQUIRED';END IF;
   SELECT * INTO u FROM user_account WHERE id=NEW.actor_id;
   IF jstate<>'QUEUED' OR receipt_id IS NOT NULL OR OLD.failure_count=0 OR u.organization_id<>p.organization_id
     OR NOT(u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=p.branch_id)
     OR NEW.reason IS NULL OR length(trim(NEW.reason)) NOT BETWEEN 3 AND 500 OR NEW.reason ~ '[\x00-\x1f\x7f]'
     THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_CURRENT_RECOVERY_REQUIRED';END IF;
   ctx=CASE NEW.kind WHEN 'QUALIFICATION' THEN ai_customer_action_context(p.id) WHEN 'SEND' THEN ai_customer_send_admission_context(p.id) ELSE ai_customer_handoff_context(p.id) END;
   IF ctx IS NULL THEN RAISE EXCEPTION 'AI_LOCAL_ACTION_CURRENT_RECOVERY_REQUIRED';END IF;
   NEW.state='WAITING';NEW.failure_count=0;NEW.error_code=NULL;NEW.available_at=NEW.updated_at;NEW.reason=trim(NEW.reason);
 END IF;
 IF NEW.operation<>'HUMAN_RETRY' THEN NEW.actor_id=NULL;NEW.session_id=NULL;NEW.reason=NULL;END IF;
 RETURN NEW;
END $$;
