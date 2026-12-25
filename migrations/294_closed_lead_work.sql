-- Closing a Lead ends the work that belongs to it. Nothing is deleted, and tasks owned by somebody other than the Lead's
-- agent stay open because they are independent of the sale. Archiving keeps its approved rule: every open task ends.
CREATE FUNCTION closed_lead_follow_ups(lid uuid) RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
 SELECT f.id FROM follow_up f JOIN lead l ON l.id=f.lead_id
 WHERE l.id=lid AND f.status='OPEN' AND (f.owner_user_id IS NULL OR f.owner_user_id=l.assigned_agent_id)
$$;
CREATE FUNCTION end_closed_lead_follow_ups(lid uuid,actor uuid) RETURNS void LANGUAGE sql AS $$
 WITH cancelled AS (
  UPDATE follow_up f SET status='CANCELLED',version=f.version+1,cancelled_at=clock_timestamp(),updated_at=clock_timestamp()
  FROM lead l WHERE l.id=lid AND l.lifecycle='CLOSED' AND f.lead_id=l.id AND f.id IN (SELECT closed_lead_follow_ups(lid))
  RETURNING f.id,l.organization_id,l.branch_id,l.version
 ), history AS (
  INSERT INTO follow_up_history(follow_up_id,actor_user_id,event_type,detail)
  SELECT id,actor,'CANCELLED',jsonb_build_object('reason','LEAD_CLOSED','leadVersion',version) FROM cancelled
 ), activity AS (
  INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail)
  SELECT lid,actor,'FOLLOW_UP_CANCELLED',jsonb_build_object('followUpId',id,'reason','LEAD_CLOSED') FROM cancelled
 )
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
 SELECT organization_id,branch_id,actor,'FOLLOW_UP_CANCELLED','FOLLOW_UP',id,
  jsonb_build_object('reason','LEAD_CLOSED','leadId',lid,'leadVersion',version) FROM cancelled
$$;
-- A notice already waiting in an outbox is withdrawn for work that a closure ended, as it is for an archive.
CREATE OR REPLACE FUNCTION archived_follow_up_notice(eid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM notification_event e JOIN follow_up_history h ON h.follow_up_id=e.follow_up_id
  WHERE e.id=eid AND h.event_type='CANCELLED' AND h.detail->>'reason' IN ('LEAD_ARCHIVED','LEAD_CLOSED')
 )
$$;

-- The caller holds the Lead lock. An unconfirmed send or a failed delivery keeps its review for the day the conversation
-- returns. An external contact without a recorded outcome refuses a person's closure; an automation leaves it to them.
CREATE FUNCTION end_lead_conversations(lid uuid,actor uuid,why text,automated boolean) RETURNS void LANGUAGE sql AS $$
 WITH subject AS MATERIALIZED (
  SELECT cv.id,cv.controller_type,cv.controller_user_id FROM conversation cv
  WHERE cv.lead_id=lid AND cv.archived_transfer_version IS NULL AND cv.state<>'CLOSED'
   AND NOT (automated AND EXISTS(SELECT 1 FROM external_contact_attempt a WHERE a.lead_id=lid AND a.completed_at IS NULL))
  ORDER BY cv.id FOR UPDATE
 ), ended AS (
  UPDATE conversation cv SET state='CLOSED',controller_type='NONE',controller_user_id=NULL,version=cv.version+1,
   closed_at=CASE WHEN l.closed_at>=transaction_timestamp() THEN l.closed_at ELSE clock_timestamp() END,
   needs_attention_reason=CASE WHEN cv.needs_attention_reason IN ('SEND_OUTCOME_UNKNOWN','DELIVERY_FAILED') THEN cv.needs_attention_reason END
  FROM subject JOIN lead l ON l.id=lid WHERE cv.id=subject.id RETURNING cv.id,cv.version,subject.controller_type,subject.controller_user_id
 ), handoff AS (
  INSERT INTO conversation_handoff(conversation_id,from_controller,from_user_id,to_controller,reason,requested_by)
  SELECT id,controller_type,controller_user_id,'NONE',why,actor FROM ended
 ), activity AS (
  INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail)
  SELECT lid,actor,'CONVERSATION_CLOSED',jsonb_build_object('conversationId',id,'reason',why,'version',version) FROM ended
 )
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
 SELECT l.organization_id,l.branch_id,actor,'CONVERSATION_CLOSED','CONVERSATION',ended.id,
  jsonb_build_object('conversationId',ended.id,'reason',why,'version',ended.version) FROM ended JOIN lead l ON l.id=lid
$$;

-- Reopening by a person gives the thread that the closure ended back to staff, never to the assistant. A conversation that
-- staff had closed themselves stays closed. The closing time is kept, so a message from before it is still not sent.
CREATE FUNCTION resume_lead_conversation(lid uuid,actor uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE subject lead; thread conversation; holder uuid;
BEGIN
 SELECT * INTO STRICT subject FROM lead WHERE id=lid;
 IF EXISTS(SELECT 1 FROM conversation WHERE lead_id=lid AND archived_transfer_version IS NULL AND state<>'CLOSED') THEN RETURN; END IF;
 SELECT cv.* INTO thread FROM conversation cv WHERE cv.lead_id=lid AND cv.archived_transfer_version IS NULL
  AND (SELECT h.reason FROM conversation_handoff h WHERE h.conversation_id=cv.id ORDER BY h.id DESC LIMIT 1) IN ('LEAD_CLOSED','LEAD_ARCHIVED')
  ORDER BY cv.last_message_at DESC NULLS LAST,cv.started_at DESC,cv.id DESC LIMIT 1 FOR UPDATE;
 IF thread.id IS NULL THEN RETURN; END IF;
 SELECT u.id INTO holder FROM user_account u WHERE u.id=subject.assigned_agent_id AND u.active AND u.role='AGENT'
  AND u.organization_id=subject.organization_id AND u.branch_id=subject.branch_id;
 IF holder IS NOT NULL AND NOT lock_active_work_owner(holder) THEN holder=NULL; END IF;
 UPDATE conversation SET state=CASE WHEN holder IS NULL THEN 'WAITING_FOR_HUMAN' ELSE 'HUMAN_ACTIVE' END,
  controller_type=CASE WHEN holder IS NULL THEN 'NONE' ELSE 'HUMAN' END,controller_user_id=holder,version=version+1,
  needs_attention_reason=CASE WHEN holder IS NULL THEN COALESCE(needs_attention_reason,'NO_HUMAN_CONTROLLER') ELSE needs_attention_reason END
  WHERE id=thread.id;
 INSERT INTO conversation_handoff(conversation_id,from_controller,to_controller,to_user_id,reason,requested_by)
  VALUES(thread.id,'NONE',CASE WHEN holder IS NULL THEN 'NONE' ELSE 'HUMAN' END,holder,'LEAD_REOPENED',actor);
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
  VALUES(subject.organization_id,subject.branch_id,actor,'CONVERSATION_REOPENED_WITH_LEAD','CONVERSATION',thread.id,
   jsonb_build_object('leadId',lid,'controllerUserId',holder));
END $$;

CREATE OR REPLACE FUNCTION apply_lead_lifecycle(
 lid uuid,target text,uid uuid,sid uuid,action_run uuid
) RETURNS text LANGUAGE plpgsql AS $$
DECLARE subject lead; change_detail jsonb;
BEGIN
 SELECT * INTO subject FROM lead WHERE id=lid FOR UPDATE;
 IF subject.id IS NULL THEN RAISE EXCEPTION 'LEAD_NOT_FOUND'; END IF;
 IF target IS NULL OR target NOT IN ('OPEN','CLOSED','ARCHIVED') THEN RAISE EXCEPTION 'LEAD_LIFECYCLE_INVALID'; END IF;
 PERFORM id FROM campaign WHERE id=subject.campaign_id AND organization_id=subject.organization_id
  AND branch_id=subject.branch_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEAD_NOT_FOUND'; END IF;
 IF action_run IS NULL THEN
  IF NOT EXISTS(SELECT 1 FROM user_account u WHERE u.id=uid AND u.active AND u.organization_id=subject.organization_id
   AND (u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=subject.branch_id) FOR SHARE)
  THEN RAISE EXCEPTION 'LEAD_NOT_FOUND'; END IF;
  IF NOT EXISTS(SELECT 1 FROM user_session s WHERE s.id=sid AND s.user_id=uid AND s.revoked_at IS NULL
   AND s.expires_at>clock_timestamp() FOR SHARE)
  THEN RAISE EXCEPTION 'LEAD_LIFECYCLE_ACCESS_REVOKED'; END IF;
 ELSE
  IF pg_trigger_depth()<1 OR target<>'CLOSED' OR uid IS NOT NULL OR sid IS NOT NULL OR NOT EXISTS(
   SELECT 1 FROM automation_execution e JOIN automation_source s ON s.id=e.source_id
    JOIN automation_rule r ON r.id=e.rule_id AND r.version=e.rule_version
   WHERE e.id=action_run AND e.state='SUCCEEDED' AND e.operation='EXECUTE' AND ai_row_inserted_here(e.xmin)
    AND (s.lead_id,s.organization_id,s.branch_id,s.campaign_id)=(lid,subject.organization_id,subject.branch_id,subject.campaign_id)
    AND r.action_type='CLOSE_LEAD'
  ) OR automation_execution_reason(action_run) IS NOT NULL
  THEN RAISE EXCEPTION 'AUTOMATION_LIFECYCLE_EFFECT_REQUIRED'; END IF;
 END IF;

 IF subject.lifecycle=target THEN RETURN subject.lifecycle; END IF;
 IF target='CLOSED' AND action_run IS NULL AND lead_missing_closure_fields(lid,subject.campaign_id)
 THEN RAISE EXCEPTION 'FIELD_REQUIRED'; END IF;
 UPDATE lead SET lifecycle=target,closed_at=CASE WHEN target='OPEN' THEN NULL ELSE clock_timestamp() END,
  version=version+1,updated_at=now() WHERE id=lid;
 change_detail=jsonb_build_object('from',subject.lifecycle,'to',target,'source',
  CASE WHEN action_run IS NULL THEN 'MANUAL' ELSE 'AUTOMATION' END);
 IF action_run IS NOT NULL THEN change_detail=change_detail || jsonb_build_object('executionId',action_run); END IF;
 INSERT INTO lead_activity(lead_id,actor_user_id,event_type,detail) VALUES(lid,uid,'LIFECYCLE_CHANGED',change_detail);
 INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
  VALUES(subject.organization_id,subject.branch_id,uid,'LEAD_LIFECYCLE_CHANGED','LEAD',lid,change_detail);
 IF target='OPEN' THEN PERFORM resume_lead_conversation(lid,uid);
 ELSE
  IF target='CLOSED' THEN PERFORM end_closed_lead_follow_ups(lid,uid); END IF;
  PERFORM end_lead_conversations(lid,uid,CASE target WHEN 'CLOSED' THEN 'LEAD_CLOSED' ELSE 'LEAD_ARCHIVED' END,action_run IS NOT NULL);
 END IF;
 RETURN target;
END $$;

-- A campaign that takes no new requests still serves the customers it has: an existing Lead may return, a new one may not start.
CREATE OR REPLACE FUNCTION verified_returning_lead(eid uuid,cvid uuid,expected_action text)
RETURNS TABLE(lead_id uuid,organization_id uuid,branch_id uuid,campaign_id uuid,lead_version integer,
  conversation_version integer,policy_version integer,lead_closed_at timestamptz)
LANGUAGE sql VOLATILE AS $$
 SELECT l.id,l.organization_id,l.branch_id,l.campaign_id,l.version,cv.version,p.version,l.closed_at
 FROM integration_event e JOIN messaging_inbound_authentication a ON a.event_id=e.id
 JOIN conversation cv ON cv.id=cvid AND (cv.connection_id,cv.sender_id,cv.participant_ref)=(e.connection_id,e.sender_id,e.participant_ref)
 JOIN lead l ON l.id=cv.lead_id
 JOIN contact ct ON ct.id=l.contact_id AND ct.organization_id=l.organization_id AND ct.phone_normalized=e.participant_ref
 JOIN branch b ON b.id=l.branch_id AND b.organization_id=l.organization_id AND b.active
 JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
 JOIN ai_behavior_policy p ON p.scope='CAMPAIGN' AND (p.resource_id,p.branch_id)=(ca.id,b.id)
 JOIN integration_connection ic ON ic.id=e.connection_id AND ic.organization_id=l.organization_id AND ic.kind='MESSAGING'
 JOIN messaging_sender s ON (s.id,s.connection_id,s.organization_id)=(cv.sender_id,ic.id,l.organization_id)
 WHERE e.id=eid AND e.event_kind='INBOUND_MESSAGE' AND e.state IN ('RECEIVED','NEEDS_ATTENTION','PROCESSED')
  AND l.lifecycle='CLOSED' AND l.closed_at IS NOT NULL AND cv.channel='WHATSAPP'
  AND (ca.status='ACTIVE' OR ca.status='INACTIVE' AND expected_action='REOPEN_EXISTING') AND ca.messaging_config->>'enabled'='true'
  AND expected_action IN ('REOPEN_EXISTING','CREATE_NEW') AND p.definition->'returningContact'->>'closedLead'=expected_action
  AND a.payload_sha256=encode(sha256(convert_to(e.payload::text,'UTF8')),'hex')
  AND e.received_at>GREATEST(l.closed_at,cv.closed_at) AND a.verified_at>GREATEST(l.closed_at,cv.closed_at)
  AND CASE WHEN e.payload->'message'->>'timestamp' ~ '^[0-9]{10,11}$'
    THEN to_timestamp((e.payload->'message'->>'timestamp')::double precision)>=date_trunc('second',GREATEST(l.closed_at,cv.closed_at))
     AND to_timestamp((e.payload->'message'->>'timestamp')::double precision)<=e.received_at+interval '2 minutes'
    ELSE false END
  AND ic.status='CONNECTED' AND s.active AND s.operator_enabled AND s.health IN ('HEALTHY','DEGRADED')
  AND s.capabilities->>'text'='true'
  AND (ic.branch_id=l.branch_id OR ic.branch_id IS NULL AND EXISTS(
    SELECT 1 FROM sender_branch_binding sb WHERE sb.sender_id=s.id AND sb.branch_id=l.branch_id))
  AND (EXISTS(SELECT 1 FROM conversation_message prior WHERE prior.conversation_id=cv.id
    AND (prior.connection_id,prior.sender_id)=(cv.connection_id,cv.sender_id)
    AND prior.provider_message_id=e.payload->'message'->'context'->>'id') OR NOT EXISTS(
    SELECT 1 FROM conversation alternative JOIN lead owner ON owner.id=alternative.lead_id
    WHERE alternative.id<>cv.id AND alternative.channel=cv.channel AND owner.organization_id=l.organization_id
      AND (ic.branch_id IS NULL OR owner.branch_id=ic.branch_id)
      AND (alternative.connection_id,alternative.sender_id,alternative.participant_ref)=(cv.connection_id,cv.sender_id,cv.participant_ref)))
  AND NOT EXISTS(SELECT 1 FROM conversation other WHERE other.lead_id=l.id AND other.channel=cv.channel
    AND other.id<>cv.id AND other.state<>'CLOSED')
 FOR UPDATE OF l,cv FOR SHARE OF b,ca,p,ct,ic,s
$$;
CREATE OR REPLACE FUNCTION returning_unthreaded_policy_reason(eid uuid,lid uuid,expected_action text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE inbound integration_event; approved record; candidates uuid[];
BEGIN
 SELECT * INTO inbound FROM integration_event WHERE id=eid FOR UPDATE;
 IF expected_action IS NULL OR expected_action NOT IN ('REOPEN_EXISTING','CREATE_NEW') OR NOT FOUND OR inbound.event_kind<>'INBOUND_MESSAGE' OR inbound.state NOT IN ('RECEIVED','NEEDS_ATTENTION')
   OR inbound.payload->'message'->>'type'='button' OR inbound.payload->'message'->'context' IS NOT NULL
 THEN RETURN 'CLOSED_LEAD_REQUIRES_REVIEW'; END IF;
 IF NOT EXISTS(SELECT 1 FROM messaging_inbound_authentication a WHERE a.event_id=eid
   AND a.payload_sha256=encode(sha256(convert_to(inbound.payload::text,'UTF8')),'hex'))
 THEN RETURN 'RETURNING_INBOUND_AUTHENTICATION_REQUIRED'; END IF;

 -- Recheck after taking the same identity lock as Contact, source intake and inbound resolution.
 PERFORM pg_advisory_xact_lock(hashtextextended(ic.organization_id::text||':phone:'||inbound.participant_ref,0))
  FROM integration_connection ic WHERE ic.id=inbound.connection_id;
 IF expected_action='CREATE_NEW' THEN
   PERFORM b.id FROM lead l JOIN branch b ON b.id=l.branch_id JOIN campaign c ON c.id=l.campaign_id
    WHERE l.id=lid FOR NO KEY UPDATE OF b,c;
 ELSE
   PERFORM b.id FROM lead l JOIN branch b ON b.id=l.branch_id JOIN campaign c ON c.id=l.campaign_id
    WHERE l.id=lid FOR SHARE OF b,c;
 END IF;
 SELECT l.id,l.closed_at,l.lifecycle,l.branch_id,b.active,ca.status,ca.messaging_config,p.definition,ic.branch_id AS connection_branch,ic.organization_id
 INTO approved FROM lead l JOIN contact ct ON ct.id=l.contact_id AND ct.phone_normalized=inbound.participant_ref AND ct.organization_id=l.organization_id
 JOIN branch b ON (b.id,b.organization_id)=(l.branch_id,l.organization_id)
 JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,b.id,l.organization_id)
 JOIN ai_behavior_policy p ON (p.scope,p.resource_id,p.branch_id)=('CAMPAIGN',ca.id,b.id)
 JOIN integration_connection ic ON ic.id=inbound.connection_id AND ic.organization_id=l.organization_id AND ic.kind='MESSAGING' AND ic.status='CONNECTED'
 JOIN messaging_sender s ON (s.id,s.connection_id,s.organization_id)=(inbound.sender_id,ic.id,ic.organization_id)
 WHERE l.id=lid AND s.active AND s.operator_enabled AND s.health IN ('HEALTHY','DEGRADED') AND s.capabilities->>'text'='true'
 FOR UPDATE OF l FOR SHARE OF ct,p,ic,s;
 IF NOT FOUND OR approved.lifecycle<>'CLOSED' OR approved.closed_at IS NULL OR NOT approved.active OR NOT (approved.status='ACTIVE' OR approved.status='INACTIVE' AND expected_action='REOPEN_EXISTING')
   OR approved.messaging_config->>'enabled' IS DISTINCT FROM 'true'
   OR approved.definition->'returningContact'->>'closedLead' IS DISTINCT FROM expected_action
 THEN RETURN 'CLOSED_LEAD_REQUIRES_REVIEW'; END IF;
 IF approved.connection_branch IS NULL THEN
   PERFORM 1 FROM sender_branch_binding WHERE sender_id=inbound.sender_id AND branch_id=approved.branch_id FOR SHARE;
   IF NOT FOUND THEN RETURN 'CLOSED_LEAD_REQUIRES_REVIEW'; END IF;
 END IF;
 SELECT ARRAY(SELECT c.lead_id FROM returning_unthreaded_candidates(eid) c) INTO candidates;
 IF candidates IS DISTINCT FROM ARRAY[lid] THEN RETURN 'MULTIPLE_RETURNING_LEADS'; END IF;
 IF EXISTS(SELECT 1 FROM operational_conversation cv JOIN lead l ON l.id=cv.lead_id
   WHERE (cv.connection_id,cv.sender_id,cv.participant_ref)=(inbound.connection_id,inbound.sender_id,inbound.participant_ref)
     AND cv.channel='WHATSAPP' AND l.organization_id=approved.organization_id
     AND (approved.connection_branch IS NULL OR l.branch_id=approved.connection_branch))
 THEN RETURN 'MULTIPLE_RETURNING_CONVERSATIONS'; END IF;
 IF EXISTS(SELECT 1 FROM conversation_message m WHERE m.connection_id=inbound.connection_id
    AND m.provider_message_id=inbound.payload->'message'->>'id') THEN RETURN 'RETURNING_INBOUND_ALREADY_ATTACHED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM messaging_inbound_authentication a WHERE a.event_id=eid AND a.verified_at>approved.closed_at)
   OR inbound.received_at<=approved.closed_at OR NOT COALESCE(CASE WHEN inbound.payload->'message'->>'timestamp' ~ '^[0-9]{10,11}$'
     THEN to_timestamp((inbound.payload->'message'->>'timestamp')::double precision)>=date_trunc('second',approved.closed_at)
       AND to_timestamp((inbound.payload->'message'->>'timestamp')::double precision)<=inbound.received_at+interval '2 minutes' END,false)
 THEN RETURN 'RETURNING_INBOUND_STALE'; END IF;
 RETURN NULL;
END $$;

-- End the conversations of Leads closed or archived before this version, so a returning customer is not matched to them.
-- Tasks left open by those closures are not touched: nobody was shown that closing would end them.
SELECT end_lead_conversations(l.id,NULL,CASE l.lifecycle WHEN 'CLOSED' THEN 'LEAD_CLOSED' ELSE 'LEAD_ARCHIVED' END,true) FROM lead l
 WHERE l.lifecycle<>'OPEN' AND EXISTS(SELECT 1 FROM conversation cv WHERE cv.lead_id=l.id AND cv.archived_transfer_version IS NULL AND cv.state<>'CLOSED');
