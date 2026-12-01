CREATE INDEX conversation_human_work_idx ON conversation(controller_user_id,lead_id)
 WHERE archived_transfer_version IS NULL AND state='HUMAN_ACTIVE';

CREATE FUNCTION staff_active_work(staff_id uuid) RETURNS TABLE(lead_id uuid,owned boolean,followups integer,conversations integer)
LANGUAGE sql STABLE AS $$
 SELECT work.lead_id,bool_or(work.owned),sum(work.followups)::int,sum(work.conversations)::int FROM (
  SELECT l.id AS lead_id,true AS owned,0 AS followups,0 AS conversations
   FROM lead l WHERE l.assigned_agent_id=staff_id AND l.lifecycle='OPEN'
  UNION ALL
  SELECT f.lead_id,false,1,0 FROM follow_up f WHERE f.owner_user_id=staff_id AND f.status='OPEN'
  UNION ALL
  SELECT c.lead_id,false,0,1 FROM conversation c
   WHERE c.controller_user_id=staff_id AND c.archived_transfer_version IS NULL AND c.state='HUMAN_ACTIVE'
 ) work GROUP BY work.lead_id
$$;

-- Use a row lock conflicting with account disable. Re-evaluate active after waiting.
CREATE FUNCTION lock_active_work_owner(staff_id uuid) RETURNS boolean LANGUAGE sql VOLATILE AS $$
 SELECT EXISTS(SELECT 1 FROM user_account u WHERE u.id=staff_id AND u.active FOR SHARE)
$$;

CREATE FUNCTION guard_open_lead_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.lifecycle<>'OPEN' OR NEW.assigned_agent_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND NEW.assigned_agent_id IS NOT DISTINCT FROM OLD.assigned_agent_id AND OLD.lifecycle='OPEN'
 THEN RETURN NEW; END IF;
 IF lock_active_work_owner(NEW.assigned_agent_id) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.lifecycle<>'OPEN' AND OLD.assigned_agent_id=NEW.assigned_agent_id THEN
  NEW.assigned_agent_id=NULL;
  NEW.needs_attention_reason=COALESCE(NEW.needs_attention_reason,'UNASSIGNED_BY_MANAGER');
  RETURN NEW;
 END IF;
 RAISE EXCEPTION 'AGENT_NOT_ELIGIBLE';
END $$;
CREATE TRIGGER open_lead_owner_guard BEFORE INSERT OR UPDATE OF assigned_agent_id,lifecycle ON lead
 FOR EACH ROW EXECUTE FUNCTION guard_open_lead_owner();

CREATE FUNCTION record_inactive_owner_on_reopening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO assignment_history(lead_id,old_branch_id,old_agent_id,new_branch_id,method,reason)
 VALUES(NEW.id,OLD.branch_id,OLD.assigned_agent_id,NEW.branch_id,'SYSTEM','REOPENED_WITH_DISABLED_OWNER');
 INSERT INTO lead_activity(lead_id,event_type,detail) VALUES(NEW.id,'LEAD_REASSIGNED',
  jsonb_build_object('from',OLD.assigned_agent_id,'to',NULL,'reason','REOPENED_WITH_DISABLED_OWNER'));
 INSERT INTO audit_log(organization_id,branch_id,action,target_type,target_id,detail)
 VALUES(NEW.organization_id,NEW.branch_id,'LEAD_REASSIGNED','LEAD',NEW.id,
  jsonb_build_object('from',OLD.assigned_agent_id,'to',NULL,'reason','REOPENED_WITH_DISABLED_OWNER'));
 RETURN NEW;
END $$;
CREATE TRIGGER reopened_lead_owner_history AFTER UPDATE OF lifecycle ON lead FOR EACH ROW
 WHEN(OLD.lifecycle<>'OPEN' AND NEW.lifecycle='OPEN' AND OLD.assigned_agent_id IS NOT NULL AND NEW.assigned_agent_id IS NULL)
 EXECUTE FUNCTION record_inactive_owner_on_reopening();

CREATE FUNCTION guard_active_followup_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status<>'OPEN' OR NEW.owner_user_id IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.status='OPEN' AND NEW.owner_user_id=OLD.owner_user_id THEN RETURN NEW; END IF;
 IF NOT lock_active_work_owner(NEW.owner_user_id) THEN RAISE EXCEPTION 'FOLLOW_UP_OWNER_NOT_ELIGIBLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER open_followup_owner_guard BEFORE INSERT OR UPDATE OF owner_user_id,status ON follow_up
 FOR EACH ROW EXECUTE FUNCTION guard_active_followup_owner();

CREATE FUNCTION guard_active_conversation_controller() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state<>'HUMAN_ACTIVE' OR NEW.controller_user_id IS NULL OR NEW.archived_transfer_version IS NOT NULL
 THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND OLD.state='HUMAN_ACTIVE' AND NEW.controller_user_id=OLD.controller_user_id
  AND OLD.archived_transfer_version IS NULL THEN RETURN NEW; END IF;
 IF NOT lock_active_work_owner(NEW.controller_user_id) THEN RAISE EXCEPTION 'CONVERSATION_CONTROLLER_INACTIVE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER human_conversation_owner_guard BEFORE INSERT OR UPDATE OF controller_user_id,state,archived_transfer_version ON conversation
 FOR EACH ROW EXECUTE FUNCTION guard_active_conversation_controller();

-- Reassignment must retain unrelated attention, including an outstanding provider outcome.
CREATE OR REPLACE FUNCTION apply_scoped_lead_assignment(
 lid uuid, expected_version integer, target uuid, uid uuid, sid uuid, assignment_reason text, action_run uuid
) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE current_lead lead; next_version integer;
BEGIN
 SELECT * INTO current_lead FROM lead WHERE id=lid FOR UPDATE;
 IF current_lead.id IS NULL THEN RAISE EXCEPTION 'LEAD_NOT_FOUND'; END IF;
 IF action_run IS NULL THEN
 IF NOT EXISTS(
  SELECT 1 FROM user_account u JOIN user_session s ON s.user_id=u.id
   WHERE u.id=uid AND u.organization_id=current_lead.organization_id AND u.active
    AND (u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=current_lead.branch_id)
    AND s.id=sid AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
   FOR SHARE OF u,s
 ) THEN RAISE EXCEPTION 'LEAD_ASSIGNMENT_ACCESS_REVOKED'; END IF;
 ELSE
  IF uid IS NOT NULL OR sid IS NOT NULL OR pg_trigger_depth()<1 OR NOT EXISTS(
   SELECT 1 FROM automation_execution x JOIN automation_source s ON s.id=x.source_id
    JOIN automation_rule r ON r.id=x.rule_id AND r.version=x.rule_version
   WHERE x.id=action_run AND x.state='SUCCEEDED' AND x.operation='EXECUTE' AND ai_row_inserted_here(x.xmin)
    AND (s.lead_id,s.organization_id,s.branch_id,s.campaign_id)=
      (current_lead.id,current_lead.organization_id,current_lead.branch_id,current_lead.campaign_id)
    AND r.action_type='ASSIGN_LEAD' AND r.action_agent_id=target
  ) OR automation_execution_reason(action_run) IS NOT NULL
  THEN RAISE EXCEPTION 'AUTOMATION_ASSIGNMENT_EFFECT_REQUIRED'; END IF;
 END IF;
 IF current_lead.version IS DISTINCT FROM expected_version THEN RAISE EXCEPTION 'LEAD_VERSION_CONFLICT'; END IF;
 IF length(assignment_reason)>500 THEN RAISE EXCEPTION 'LEAD_ASSIGNMENT_REASON_INVALID'; END IF;
 IF target IS NOT DISTINCT FROM current_lead.assigned_agent_id THEN RETURN current_lead.version; END IF;
 IF target IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM user_account u WHERE u.id=target AND u.organization_id=current_lead.organization_id
   AND u.branch_id=current_lead.branch_id AND u.role='AGENT' AND u.active FOR SHARE
 ) THEN RAISE EXCEPTION 'AGENT_NOT_ELIGIBLE'; END IF;

 UPDATE lead SET assigned_agent_id=target,version=version+1,
  needs_attention_reason=CASE WHEN target IS NULL THEN COALESCE(needs_attention_reason,'UNASSIGNED_BY_MANAGER')
   WHEN needs_attention_reason IN ('NO_ELIGIBLE_AGENT','UNASSIGNED_BY_MANAGER','PERFORMANCE_POLICY_REQUIRED',
    'INSUFFICIENT_HUMAN_SAMPLE_FALLBACK') THEN NULL ELSE needs_attention_reason END,
  updated_at=now() WHERE id=lid RETURNING version INTO next_version;
 INSERT INTO assignment_history(lead_id,old_branch_id,old_agent_id,new_branch_id,new_agent_id,actor_user_id,method,reason,automation_execution_id)
  VALUES(lid,current_lead.branch_id,current_lead.assigned_agent_id,current_lead.branch_id,target,uid,CASE WHEN action_run IS NULL THEN 'MANUAL' ELSE 'AUTOMATION' END,assignment_reason,action_run);

 WITH moved AS (
  UPDATE follow_up SET owner_user_id=target,version=version+1,updated_at=now()
   WHERE lead_id=lid AND status='OPEN' AND owner_user_id=current_lead.assigned_agent_id RETURNING id
 )
 INSERT INTO follow_up_history(follow_up_id,actor_user_id,event_type,detail)
  SELECT id,uid,'OWNER_CHANGED_BY_REASSIGNMENT',jsonb_build_object('from',current_lead.assigned_agent_id,'to',target)
  FROM moved;

 WITH moved AS (
  UPDATE conversation SET controller_user_id=target,
   controller_type=CASE WHEN target IS NULL THEN 'NONE' ELSE 'HUMAN' END,
   state=CASE WHEN target IS NULL THEN 'WAITING_FOR_HUMAN' ELSE 'HUMAN_ACTIVE' END,
   version=version+1,needs_attention_reason=CASE WHEN target IS NULL THEN COALESCE(needs_attention_reason,'LEAD_UNASSIGNED') WHEN needs_attention_reason NOT IN ('LEAD_UNASSIGNED','NO_HUMAN_CONTROLLER') THEN needs_attention_reason END
   WHERE lead_id=lid AND controller_type='HUMAN' AND controller_user_id=current_lead.assigned_agent_id
    AND state='HUMAN_ACTIVE' RETURNING id
 )
 INSERT INTO conversation_handoff(conversation_id,from_controller,from_user_id,to_controller,to_user_id,reason,requested_by)
  SELECT id,'HUMAN',current_lead.assigned_agent_id,CASE WHEN target IS NULL THEN 'NONE' ELSE 'HUMAN' END,
   target,'LEAD_REASSIGNED',uid FROM moved;

 INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail) VALUES(lid,uid,'LEAD_REASSIGNED',
  jsonb_build_object('from',current_lead.assigned_agent_id,'to',target,'reason',assignment_reason));
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
  VALUES(current_lead.organization_id,current_lead.branch_id,uid,'LEAD_REASSIGNED','LEAD',lid,
   jsonb_build_object('from',current_lead.assigned_agent_id,'to',target));
 RETURN next_version;
END $$;
