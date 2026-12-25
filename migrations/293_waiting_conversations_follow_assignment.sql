-- Assigning a Lead also hands over its conversations that nobody holds: the owner was removed, left, or never took them.
-- An assistant handoff keeps its own acceptance step, and an unconfirmed send keeps its review.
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

 WITH subject AS MATERIALIZED (
  SELECT id,controller_type,controller_user_id FROM conversation WHERE lead_id=lid AND (
   controller_type='HUMAN' AND controller_user_id=current_lead.assigned_agent_id AND state='HUMAN_ACTIVE'
   OR target IS NOT NULL AND controller_type='NONE' AND state='WAITING_FOR_HUMAN' AND archived_transfer_version IS NULL
    AND ai_handoff_action_id IS NULL AND needs_attention_reason IS DISTINCT FROM 'AI_HUMAN_HANDOFF_REQUESTED'
  ) ORDER BY id FOR UPDATE
 ), moved AS (
  UPDATE conversation cv SET controller_user_id=target,
   controller_type=CASE WHEN target IS NULL THEN 'NONE' ELSE 'HUMAN' END,
   state=CASE WHEN target IS NULL THEN 'WAITING_FOR_HUMAN' ELSE 'HUMAN_ACTIVE' END,
   version=cv.version+1,needs_attention_reason=CASE WHEN target IS NULL THEN COALESCE(cv.needs_attention_reason,'LEAD_UNASSIGNED') WHEN cv.needs_attention_reason='SEND_OUTCOME_UNKNOWN' THEN cv.needs_attention_reason END
   FROM subject WHERE cv.id=subject.id RETURNING cv.id,subject.controller_type,subject.controller_user_id
 )
 INSERT INTO conversation_handoff(conversation_id,from_controller,from_user_id,to_controller,to_user_id,reason,requested_by)
  SELECT id,controller_type,controller_user_id,CASE WHEN target IS NULL THEN 'NONE' ELSE 'HUMAN' END,
   target,'LEAD_REASSIGNED',uid FROM moved;

 INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail) VALUES(lid,uid,'LEAD_REASSIGNED',
  jsonb_build_object('from',current_lead.assigned_agent_id,'to',target,'reason',assignment_reason));
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
  VALUES(current_lead.organization_id,current_lead.branch_id,uid,'LEAD_REASSIGNED','LEAD',lid,
   jsonb_build_object('from',current_lead.assigned_agent_id,'to',target));
 RETURN next_version;
END $$;
