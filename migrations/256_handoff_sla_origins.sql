-- Keep one reception, timer, and notification contract for the three trusted handoff origins.
ALTER TABLE ai_handoff_reception_event
 ADD COLUMN source_kind text NOT NULL DEFAULT 'AI_PROPOSAL'
  CHECK(source_kind IN ('AI_PROPOSAL','AI_FOLLOWUP','AUTOMATION')),
 ADD COLUMN proposal_action_id uuid GENERATED ALWAYS AS
  (CASE WHEN source_kind='AI_PROPOSAL' THEN action_id END) STORED REFERENCES ai_customer_handoff_action(id),
 ADD COLUMN followup_schedule_id uuid GENERATED ALWAYS AS
  (CASE WHEN source_kind='AI_FOLLOWUP' THEN action_id END) STORED REFERENCES ai_followup_final_action(schedule_id),
 ADD COLUMN automation_execution_id uuid GENERATED ALWAYS AS
  (CASE WHEN source_kind='AUTOMATION' THEN action_id END) STORED REFERENCES automation_conversation_handoff(execution_id);

ALTER TABLE ai_handoff_reception_event DROP CONSTRAINT ai_handoff_reception_event_action_id_fkey;

CREATE INDEX ai_followup_schedule_handoff_lookup ON ai_followup_schedule(conversation_id,conversation_version,id);

CREATE VIEW ai_handoff_origin AS
 SELECT a.id AS action_id,'AI_PROPOSAL'::text AS source_kind,
  (a.context->'scope'->>'organizationId')::uuid AS organization_id,
  (a.context->'scope'->>'branchId')::uuid AS branch_id,a.campaign_id,a.lead_id,a.conversation_id,
  a.handoff_reason,a.created_at,NULL::integer AS conversation_version,a.xmin AS source_xid
 FROM ai_customer_handoff_action a WHERE a.state='APPLIED'
 UNION ALL
 SELECT f.schedule_id,'AI_FOLLOWUP',s.organization_id,s.branch_id,s.campaign_id,s.lead_id,s.conversation_id,
  'AI_FOLLOWUP_EXHAUSTED',f.updated_at,s.conversation_version+1,f.xmin
 FROM ai_followup_final_action f JOIN ai_followup_schedule s ON s.id=f.schedule_id WHERE f.state='HANDOFF'
 UNION ALL
 SELECT h.execution_id,'AUTOMATION',s.organization_id,s.branch_id,s.campaign_id,s.lead_id,h.conversation_id,
  'AUTOMATION_HANDOFF_REQUESTED',h.created_at,h.resulting_version,h.xmin
 FROM automation_conversation_handoff h JOIN automation_execution e ON e.id=h.execution_id
 JOIN automation_source s ON s.id=e.source_id WHERE e.state='SUCCEEDED';

CREATE VIEW ai_handoff_waiting_origin AS
 SELECT o.* FROM ai_handoff_origin o JOIN operational_conversation cv ON cv.id=o.conversation_id AND cv.lead_id=o.lead_id
 JOIN lead l ON (l.id,l.organization_id,l.branch_id,l.campaign_id)=(o.lead_id,o.organization_id,o.branch_id,o.campaign_id)
 WHERE cv.state='WAITING_FOR_HUMAN' AND cv.controller_type='NONE'
  AND CASE WHEN o.source_kind='AI_PROPOSAL' THEN cv.ai_handoff_action_id=o.action_id ELSE cv.version=o.conversation_version END;

CREATE VIEW current_ai_handoff_reception AS
 SELECT o.* FROM ai_handoff_waiting_origin o JOIN ai_handoff_reception_event r USING(action_id,source_kind);

CREATE FUNCTION ai_handoff_reception_for_source(aid uuid,kind text,at_time timestamptz) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE a record;b record;l record;c record;cfg_target uuid;target record;owner_record record;
 bd jsonb;cd jsonb;bv integer;cvv integer;receiver uuid;reason_code text;eligible boolean;available boolean;BEGIN
 SELECT * INTO a FROM ai_handoff_waiting_origin WHERE action_id=aid AND source_kind=kind;
 IF a IS NULL THEN RETURN NULL;END IF;
 SELECT * INTO l FROM lead WHERE id=a.lead_id;
 SELECT * INTO b FROM branch WHERE id=l.branch_id AND organization_id=l.organization_id;
 SELECT * INTO c FROM campaign WHERE id=l.campaign_id AND branch_id=b.id AND organization_id=b.organization_id;IF c IS NULL THEN RETURN NULL;END IF;
 SELECT definition,version INTO bd,bv FROM ai_operational_config WHERE scope='BRANCH' AND resource_id=b.id;
 SELECT definition,version INTO cd,cvv FROM ai_operational_config WHERE scope='CAMPAIGN' AND resource_id=c.id;
 cfg_target=COALESCE(cd->>'handoffTargetId',bd->>'handoffTargetId')::uuid;
 SELECT id,name,role,active,working_hours INTO owner_record FROM user_account WHERE id=l.assigned_agent_id AND branch_id=b.id AND organization_id=b.organization_id;
 SELECT id,name,role,active,working_hours INTO target FROM user_account WHERE id=COALESCE(cfg_target,l.assigned_agent_id) AND branch_id=b.id AND organization_id=b.organization_id;
 eligible=target IS NOT NULL AND target.active AND (target.role='MANAGER' OR target.role='AGENT' AND EXISTS(SELECT 1 FROM campaign_agent ca WHERE ca.campaign_id=c.id AND ca.agent_id=target.id AND ca.active));
 available=eligible AND operational_hours_open(b.business_hours,b.timezone,at_time) AND operational_hours_open(target.working_hours,b.timezone,at_time);
 IF NOT b.active THEN reason_code='BRANCH_DISABLED';
 ELSIF l.lifecycle<>'OPEN' THEN reason_code='LEAD_NOT_OPEN';
 ELSIF cfg_target IS NULL AND l.assigned_agent_id IS NULL THEN reason_code='UNASSIGNED_MANAGER_ATTENTION';
 ELSIF target IS NULL OR NOT target.active OR target.role NOT IN ('AGENT','MANAGER') THEN reason_code='TARGET_UNAVAILABLE';
 ELSIF NOT eligible THEN reason_code='AGENT_NOT_CAMPAIGN_ELIGIBLE';
 ELSIF target.role='AGENT' AND target.id IS DISTINCT FROM l.assigned_agent_id THEN reason_code='TARGET_REQUIRES_AUTHORIZED_ASSIGNMENT';
 ELSIF NOT available THEN reason_code='OUTSIDE_WORKING_HOURS';
 ELSE receiver=target.id;reason_code=CASE WHEN cfg_target IS NOT NULL THEN 'CONFIGURED_TARGET_READY' ELSE 'CURRENT_OWNER_READY' END;END IF;
 RETURN jsonb_build_object('actionId',a.action_id,'ownerId',l.assigned_agent_id,'ownerName',owner_record.name,'configuredTargetId',cfg_target,
  'targetSource',CASE WHEN cd->>'handoffTargetId' IS NOT NULL THEN 'CAMPAIGN' WHEN bd->>'handoffTargetId' IS NOT NULL THEN 'BRANCH' ELSE 'CURRENT_OWNER' END,
  'targetId',target.id,'targetName',target.name,'targetRole',target.role,'receiverId',receiver,'reason',reason_code,'managerAttentionRequired',receiver IS NULL,
  'timezone',b.timezone,'branchConfigVersion',COALESCE(bv,0),'campaignConfigVersion',COALESCE(cvv,0),
  'branchHoursVersion',COALESCE((SELECT version FROM operational_hours_policy WHERE scope='BRANCH' AND resource_id=b.id),0),
  'targetHoursVersion',COALESCE((SELECT version FROM operational_hours_policy WHERE scope='USER' AND resource_id=target.id),0));
END $$;

CREATE OR REPLACE FUNCTION ai_handoff_reception(aid uuid,at_time timestamptz) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT ai_handoff_reception_for_source(aid,COALESCE(
  (SELECT source_kind FROM ai_handoff_reception_event WHERE action_id=aid),'AI_PROPOSAL'),at_time)
$$;

CREATE OR REPLACE FUNCTION guard_ai_handoff_reception_event() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE a record;decision jsonb;BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'AI_HANDOFF_RECEPTION_HISTORY_IMMUTABLE';END IF;
 SELECT * INTO a FROM ai_handoff_waiting_origin WHERE action_id=NEW.action_id AND source_kind=NEW.source_kind;
 IF a IS NULL OR (a.source_kind='AI_PROPOSAL' AND NOT ai_row_inserted_here(a.source_xid))
 THEN RAISE EXCEPTION 'AI_HANDOFF_RECEPTION_FRESH_ACTION_REQUIRED';END IF;
 PERFORM 1 FROM branch WHERE id=a.branch_id FOR UPDATE;
 PERFORM 1 FROM lead WHERE id=a.lead_id AND (organization_id,branch_id,campaign_id)=(a.organization_id,a.branch_id,a.campaign_id) FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_HANDOFF_RECEPTION_CURRENT_WAITING_REQUIRED';END IF;

 PERFORM 1 FROM ai_operational_config WHERE branch_id=a.branch_id
  AND (scope='BRANCH' OR campaign_id=a.campaign_id) ORDER BY scope,resource_id FOR SHARE;
 PERFORM 1 FROM user_account WHERE id IN ((SELECT assigned_agent_id FROM lead WHERE id=a.lead_id),
  (SELECT COALESCE((SELECT definition->>'handoffTargetId' FROM ai_operational_config WHERE scope='CAMPAIGN' AND resource_id=a.campaign_id),
   (SELECT definition->>'handoffTargetId' FROM ai_operational_config WHERE scope='BRANCH' AND resource_id=a.branch_id))::uuid)) ORDER BY id FOR SHARE;
 PERFORM 1 FROM campaign_agent ca WHERE ca.campaign_id=a.campaign_id AND ca.agent_id IN
  (SELECT u.id FROM user_account u WHERE u.id=(SELECT assigned_agent_id FROM lead WHERE id=a.lead_id) OR u.id IN
   (SELECT (definition->>'handoffTargetId')::uuid FROM ai_operational_config WHERE branch_id=a.branch_id
    AND (scope='BRANCH' OR campaign_id=a.campaign_id))) ORDER BY ca.agent_id FOR SHARE;
 NEW.created_at=CASE WHEN a.source_kind='AI_PROPOSAL' THEN clock_timestamp() ELSE a.created_at END;decision=ai_handoff_reception_for_source(NEW.action_id,NEW.source_kind,NEW.created_at);
 IF decision IS NULL THEN RAISE EXCEPTION 'AI_HANDOFF_RECEPTION_CURRENT_WAITING_REQUIRED';END IF;NEW.snapshot=decision;RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_ai_handoff_sla_timer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;r record;b record;c record;l record;cv record;current_clock jsonb;slice jsonb;at_time timestamptz;current_reason text;BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'HANDOFF_SLA_HISTORY_PRESERVED';END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.state IN ('EXPIRED','CANCELLED') THEN RAISE EXCEPTION 'HANDOFF_SLA_TERMINAL';END IF;
  IF NEW.version<>OLD.version+1 OR (NEW.action_id,NEW.organization_id,NEW.branch_id,NEW.campaign_id,NEW.lead_id,NEW.conversation_id,NEW.started_at)
    IS DISTINCT FROM (OLD.action_id,OLD.organization_id,OLD.branch_id,OLD.campaign_id,OLD.lead_id,OLD.conversation_id,OLD.started_at) THEN RAISE EXCEPTION 'HANDOFF_SLA_IDENTITY_VERSION_REQUIRED';END IF;
 END IF;

 SELECT * INTO r FROM ai_handoff_reception_event WHERE action_id=NEW.action_id;
 SELECT * INTO a FROM ai_handoff_origin WHERE action_id=NEW.action_id AND source_kind=r.source_kind;
 IF a IS NULL OR r IS NULL THEN RAISE EXCEPTION 'HANDOFF_SLA_ACTUAL_SOURCE_REQUIRED';END IF;
 SELECT * INTO b FROM branch WHERE id=a.branch_id FOR UPDATE;
 SELECT * INTO c FROM campaign WHERE id=a.campaign_id FOR SHARE;
 SELECT * INTO l FROM lead WHERE id=a.lead_id FOR SHARE;
 SELECT * INTO cv FROM conversation WHERE id=a.conversation_id FOR SHARE;
 IF b IS NULL OR c IS NULL OR l IS NULL OR cv IS NULL OR b.organization_id<>a.organization_id
  OR (l.organization_id,l.branch_id,l.campaign_id) IS DISTINCT FROM (b.organization_id,b.id,a.campaign_id)
  OR (c.organization_id,c.branch_id) IS DISTINCT FROM (b.organization_id,b.id) OR cv.lead_id<>l.id THEN current_reason='SOURCE_SCOPE_CHANGED';
 ELSIF NOT EXISTS(SELECT 1 FROM ai_handoff_waiting_origin WHERE action_id=a.action_id AND source_kind=r.source_kind) THEN current_reason='WAITING_SOURCE_ENDED';
 END IF;
 at_time=ai_handoff_sla_now();
 IF TG_OP='INSERT' THEN
  IF current_reason IS NOT NULL THEN RAISE EXCEPTION 'HANDOFF_SLA_CURRENT_WAITING_REQUIRED';END IF;
  NEW.organization_id=b.organization_id;NEW.branch_id=b.id;NEW.campaign_id=c.id;NEW.lead_id=l.id;NEW.conversation_id=cv.id;NEW.version=1;NEW.revision=1;
  NEW.started_at=r.created_at;NEW.cursor_at=r.created_at;NEW.elapsed_microseconds=0;NEW.clock=ai_handoff_sla_clock(b.id,c.id);
 ELSE NEW.clock=OLD.clock;NEW.revision=OLD.revision;NEW.cursor_at=OLD.cursor_at;NEW.elapsed_microseconds=OLD.elapsed_microseconds;END IF;
 NEW.updated_at=at_time;NEW.next_run_at=at_time+interval '60 seconds';NEW.reason_code=current_reason;
 IF current_reason IS NOT NULL THEN NEW.state='CANCELLED';RETURN NEW;END IF;
 current_clock=ai_handoff_sla_clock(b.id,c.id);
 IF ai_handoff_sla_values(current_clock) IS DISTINCT FROM ai_handoff_sla_values(NEW.clock) THEN
  NEW.cursor_at=NEW.started_at;NEW.elapsed_microseconds=0;NEW.revision=NEW.revision+1;
 END IF;
 NEW.clock=current_clock;
 IF NOT b.active OR l.lifecycle<>'OPEN' THEN NEW.state='PAUSED';NEW.reason_code=CASE WHEN NOT b.active THEN 'BRANCH_DISABLED' ELSE 'LEAD_NOT_OPEN' END;RETURN NEW;END IF;
 IF current_clock->>'targetMinutes' IS NULL THEN NEW.state='UNCONFIGURED';NEW.reason_code='TARGET_UNCONFIGURED';RETURN NEW;END IF;
 NEW.state='WAITING';
 IF at_time<NEW.cursor_at THEN NEW.reason_code='CLOCK_BEHIND_CURSOR';RETURN NEW;END IF;
 IF TG_OP='UPDATE' THEN
  slice=ai_handoff_clock_slice(current_clock->>'mode',current_clock->>'timezone',current_clock->'calendar',NEW.cursor_at,at_time);
  NEW.cursor_at=(slice->>'processedUntil')::timestamptz;NEW.elapsed_microseconds=NEW.elapsed_microseconds+(slice->>'accountedMicroseconds')::bigint;
  IF NEW.elapsed_microseconds>=(current_clock->>'targetMinutes')::bigint*60000000 THEN NEW.state='EXPIRED';
  ELSIF NOT (slice->>'complete')::boolean THEN NEW.next_run_at=at_time;
  ELSIF current_clock->>'mode'='ELAPSED' THEN NEW.next_run_at=at_time+make_interval(secs=>LEAST(60,((current_clock->>'targetMinutes')::bigint*60000000-NEW.elapsed_microseconds)::numeric/1000000)::double precision);END IF;
 END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION guard_notification_event() RETURNS trigger LANGUAGE plpgsql AS $$ DECLARE a record;r record;t record;br record;BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'NOTIFICATION_EVENT_IMMUTABLE';END IF;
 SELECT re.*,re.xmin AS inserted_xid INTO r FROM ai_handoff_reception_event re WHERE action_id=NEW.source_id;
 SELECT * INTO a FROM ai_handoff_origin WHERE action_id=NEW.source_id AND source_kind=r.source_kind;
 IF NEW.event_type='AI_HANDOFF_REQUESTED' THEN
  IF r IS NULL OR a IS NULL OR NOT ai_row_inserted_here(r.inserted_xid) OR (a.source_kind='AI_PROPOSAL' AND NOT ai_row_inserted_here(a.source_xid))
   OR ai_handoff_reception(a.action_id,clock_timestamp()) IS NULL THEN RAISE EXCEPTION 'NOTIFICATION_FRESH_HANDOFF_REQUIRED';END IF;
  NEW.created_at=r.created_at;
 ELSIF NEW.event_type='AI_HANDOFF_SLA_EXCEEDED' THEN
  SELECT st.*,st.xmin AS inserted_xid INTO t FROM ai_handoff_sla_timer st WHERE action_id=NEW.source_id AND state='EXPIRED';
  SELECT sb.*,sb.xmin AS inserted_xid INTO br FROM ai_handoff_sla_breach sb WHERE action_id=NEW.source_id;
  IF a IS NULL OR r IS NULL OR t IS NULL OR br IS NULL OR NOT ai_row_inserted_here(t.inserted_xid) OR NOT ai_row_inserted_here(br.inserted_xid)
   OR br.timer_version<>t.version OR ai_handoff_reception(a.action_id,clock_timestamp()) IS NULL THEN RAISE EXCEPTION 'NOTIFICATION_FRESH_SLA_BREACH_REQUIRED';END IF;
  NEW.created_at=br.observed_at;
 ELSE RAISE EXCEPTION 'NOTIFICATION_EVENT_TYPE_REQUIRED';END IF;
 NEW.organization_id=a.organization_id;NEW.branch_id=a.branch_id;
 NEW.lead_id=a.lead_id;NEW.campaign_id=a.campaign_id;NEW.conversation_id=a.conversation_id;RETURN NEW;
END $$;

CREATE FUNCTION admit_nonproposal_handoff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='ai_followup_final_action' THEN
  IF NEW.state='HANDOFF' THEN
   INSERT INTO ai_handoff_reception_event(action_id,source_kind,snapshot)
    VALUES(NEW.schedule_id,'AI_FOLLOWUP','{}') ON CONFLICT(action_id) DO NOTHING;
  END IF;
 ELSE
  INSERT INTO ai_handoff_reception_event(action_id,source_kind,snapshot)
   VALUES(NEW.execution_id,'AUTOMATION','{}') ON CONFLICT(action_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_followup_final_reception AFTER INSERT OR UPDATE ON ai_followup_final_action
 FOR EACH ROW EXECUTE FUNCTION admit_nonproposal_handoff();
CREATE TRIGGER automation_conversation_handoff_reception AFTER INSERT ON automation_conversation_handoff
 FOR EACH ROW EXECUTE FUNCTION admit_nonproposal_handoff();

CREATE FUNCTION audit_nonproposal_handoff_reception() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO audit_log(organization_id,branch_id,action,target_type,target_id,detail)
 SELECT o.organization_id,o.branch_id,'AI_HANDOFF_RECEPTION_RESOLVED','CONVERSATION',o.conversation_id,
  jsonb_build_object('actionId',o.action_id,'source',o.source_kind,'receiverId',NEW.snapshot->'receiverId',
   'reason',NEW.snapshot->'reason','managerAttentionRequired',NEW.snapshot->'managerAttentionRequired')
 FROM ai_handoff_origin o WHERE o.action_id=NEW.action_id AND o.source_kind=NEW.source_kind;
 RETURN NEW;
END $$;
CREATE TRIGGER nonproposal_handoff_reception_audit AFTER INSERT ON ai_handoff_reception_event
 FOR EACH ROW WHEN(NEW.source_kind<>'AI_PROPOSAL') EXECUTE FUNCTION audit_nonproposal_handoff_reception();
