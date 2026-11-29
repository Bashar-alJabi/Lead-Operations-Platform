-- Share the signed, uniquely scoped first-contact proof between both changing policies.
CREATE FUNCTION returning_unthreaded_policy_reason(eid uuid,lid uuid,expected_action text) RETURNS text LANGUAGE plpgsql AS $$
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
 FOR UPDATE OF l FOR SHARE OF ct,p,s,ic;
 IF NOT FOUND OR approved.lifecycle<>'CLOSED' OR approved.closed_at IS NULL OR NOT approved.active OR approved.status<>'ACTIVE'
   OR approved.messaging_config->>'enabled' IS DISTINCT FROM 'true'
   OR approved.definition->'returningContact'->>'closedLead' IS DISTINCT FROM expected_action
 THEN RETURN 'CLOSED_LEAD_REQUIRES_REVIEW'; END IF;
 IF approved.connection_branch IS NULL THEN
   PERFORM 1 FROM sender_branch_binding WHERE sender_id=inbound.sender_id AND branch_id=approved.branch_id FOR SHARE;
   IF NOT FOUND THEN RETURN 'CLOSED_LEAD_REQUIRES_REVIEW'; END IF;
 END IF;
 SELECT ARRAY(SELECT c.lead_id FROM returning_unthreaded_candidates(eid) c) INTO candidates;
 IF candidates IS DISTINCT FROM ARRAY[lid] THEN RETURN 'MULTIPLE_RETURNING_LEADS'; END IF;
 IF EXISTS(SELECT 1 FROM conversation cv JOIN lead l ON l.id=cv.lead_id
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
CREATE OR REPLACE FUNCTION returning_first_thread_reason(eid uuid,lid uuid) RETURNS text LANGUAGE sql VOLATILE AS $$
 SELECT returning_unthreaded_policy_reason(eid,lid,'REOPEN_EXISTING')
$$;

ALTER TABLE messaging_returning_lead_intake ALTER COLUMN prior_conversation_id DROP NOT NULL;

CREATE FUNCTION returning_lead_intake_preflight(eid uuid,cvid uuid,lid uuid,
 OUT reason text,OUT prior_lead uuid,OUT closed_at timestamptz,OUT organization_id uuid,
 OUT branch_id uuid,OUT campaign_id uuid,OUT policy_version integer) LANGUAGE plpgsql AS $$
DECLARE context record; lead_contact uuid; ad_id text; linked_campaigns uuid[];
BEGIN
 IF cvid IS NULL THEN
   reason=returning_unthreaded_policy_reason(eid,lid,'CREATE_NEW');
   IF reason IS NOT NULL THEN RETURN; END IF;
   SELECT l.id,l.closed_at,l.organization_id,l.branch_id,l.campaign_id,p.version
     INTO prior_lead,closed_at,organization_id,branch_id,campaign_id,policy_version
     FROM lead l JOIN ai_behavior_policy p ON (p.scope,p.resource_id,p.branch_id)=('CAMPAIGN',l.campaign_id,l.branch_id)
     WHERE l.id=lid;
 ELSE
   SELECT * INTO context FROM verified_returning_lead(eid,cvid,'CREATE_NEW');
   IF NOT FOUND OR lid IS NOT NULL AND context.lead_id IS DISTINCT FROM lid THEN
     reason='CLOSED_LEAD_REQUIRES_REVIEW'; RETURN;
   END IF;
   prior_lead=context.lead_id; closed_at=context.lead_closed_at; organization_id=context.organization_id;
   branch_id=context.branch_id; campaign_id=context.campaign_id; policy_version=context.policy_version;
 END IF;
 SELECT e.payload->'message'->'referral'->>'source_id' INTO ad_id FROM integration_event e
  WHERE e.id=eid AND e.state IN ('RECEIVED','NEEDS_ATTENTION') AND e.payload->'message'->'referral'->>'source_type'='ad'
   AND e.payload->'message'->>'type'<>'button';
 IF NOT FOUND OR ad_id IS NULL OR ad_id !~ '^[1-9][0-9]{0,29}$' THEN reason='NEW_LEAD_TRUSTED_CONTEXT_REQUIRED'; RETURN; END IF;
 SELECT ARRAY(SELECT DISTINCT ref.campaign_id FROM messaging_meta_ad_context(returning_lead_intake_preflight.organization_id,ad_id) ref
  JOIN campaign ca ON ca.id=ref.campaign_id WHERE ca.organization_id=returning_lead_intake_preflight.organization_id LIMIT 2) INTO linked_campaigns;
 IF linked_campaigns IS DISTINCT FROM ARRAY[campaign_id] THEN reason='NEW_LEAD_TRUSTED_CONTEXT_REQUIRED'; RETURN; END IF;
 SELECT ct.id INTO lead_contact FROM lead l JOIN contact ct ON ct.id=l.contact_id
  WHERE l.id=prior_lead AND NULLIF(btrim(ct.name),'') IS NOT NULL;
 PERFORM cf.field_id FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
  WHERE cf.campaign_id=returning_lead_intake_preflight.campaign_id AND cf.required_stage='LEAD_CREATION'
  ORDER BY cf.field_id FOR SHARE OF cf,fd;
 IF lead_contact IS NULL OR EXISTS(SELECT 1 FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id
  WHERE cf.campaign_id=returning_lead_intake_preflight.campaign_id AND cf.required_stage='LEAD_CREATION' AND cf.active AND fd.active)
 THEN reason='NEW_LEAD_REQUIRED_DATA_MISSING'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM lead l WHERE (l.organization_id,l.branch_id,l.campaign_id,l.contact_id)=
   (returning_lead_intake_preflight.organization_id,returning_lead_intake_preflight.branch_id,returning_lead_intake_preflight.campaign_id,lead_contact)
   AND l.lifecycle='OPEN') OR EXISTS(SELECT 1 FROM messaging_returning_lead_intake ri
   WHERE (ri.prior_lead_id,ri.prior_lead_closed_at)=(prior_lead,closed_at))
 THEN reason='NEW_LEAD_ALREADY_HAS_SUCCESSOR'; RETURN; END IF;
 IF EXISTS(SELECT 1 FROM conversation_message m JOIN integration_event e ON e.id=eid AND e.connection_id=m.connection_id
  WHERE m.provider_message_id=e.payload->'message'->>'id') THEN reason='RETURNING_INBOUND_ALREADY_ATTACHED'; END IF;
END $$;

CREATE OR REPLACE FUNCTION returning_lead_intake_reason(eid uuid,cvid uuid) RETURNS text LANGUAGE sql VOLATILE AS $$
 SELECT p.reason FROM returning_lead_intake_preflight(eid,cvid,NULL) p
$$;

CREATE OR REPLACE FUNCTION guard_messaging_returning_lead_intake() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE context record; previous conversation; detail jsonb;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RETURNING_LEAD_INTAKE_IMMUTABLE'; END IF;
 SELECT * INTO STRICT context FROM returning_lead_intake_preflight(NEW.event_id,NEW.prior_conversation_id,NEW.prior_lead_id);
 IF context.reason IS NOT NULL THEN RAISE EXCEPTION 'RETURNING_LEAD_INTAKE_TRUSTED_CONTEXT_REQUIRED'; END IF;
 NEW.prior_lead_id=context.prior_lead; NEW.prior_lead_closed_at=context.closed_at;
 NEW.organization_id=context.organization_id; NEW.branch_id=context.branch_id; NEW.campaign_id=context.campaign_id;
 NEW.policy_version=context.policy_version; NEW.created_at=clock_timestamp();
 INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind)
  SELECT organization_id,branch_id,campaign_id,contact_id,'MESSAGING_INBOUND' FROM lead WHERE id=context.prior_lead RETURNING id INTO NEW.lead_id;
 IF NEW.prior_conversation_id IS NOT NULL THEN
   SELECT * INTO STRICT previous FROM conversation WHERE id=NEW.prior_conversation_id FOR UPDATE;
   IF previous.state<>'CLOSED' THEN
     UPDATE conversation SET state='CLOSED',controller_type='NONE',controller_user_id=NULL,version=version+1,closed_at=NEW.created_at
      WHERE id=previous.id;
     INSERT INTO conversation_handoff(conversation_id,from_controller,from_user_id,to_controller,reason,created_at)
      VALUES(previous.id,previous.controller_type,previous.controller_user_id,'NONE','RETURNING_CONTACT_NEW_LEAD',NEW.created_at);
   END IF;
 END IF;
 detail=jsonb_build_object('eventId',NEW.event_id,'priorLeadId',NEW.prior_lead_id,'policyVersion',NEW.policy_version);
 INSERT INTO lead_activity(lead_id,event_type,detail) VALUES(NEW.lead_id,'RETURNING_INBOUND_LEAD_CREATED',detail);
 INSERT INTO audit_log(organization_id,branch_id,action,target_type,target_id,detail)
  VALUES(NEW.organization_id,NEW.branch_id,'RETURNING_INBOUND_LEAD_CREATED','LEAD',NEW.lead_id,detail);
 RETURN NEW;
END $$;
