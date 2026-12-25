-- One lock order for messaging rows: Connection, then Sender. These bodies are unchanged except for that order.
-- PostgreSQL locks joined rows in the order of the OF list.
CREATE OR REPLACE FUNCTION ai_customer_proposal_locked_context(eid uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s record;selected uuid;BEGIN
 SELECT l.id AS lid,l.branch_id AS bid,l.campaign_id AS cid,l.contact_id AS contact,cv.id AS cvid,cv.sender_id,cv.connection_id
 INTO s FROM integration_event e JOIN operational_conversation cv ON cv.id=e.conversation_id JOIN lead l ON l.id=cv.lead_id WHERE e.id=eid;
 IF NOT FOUND THEN RETURN NULL;END IF;
 -- Choose the first parent lock before acquiring SHARE, avoiding concurrent lock upgrades.
 IF NOT EXISTS(SELECT 1 FROM ai_operational_config WHERE scope='BRANCH' AND resource_id=s.bid) THEN
   PERFORM 1 FROM branch WHERE id=s.bid FOR UPDATE;
 ELSE PERFORM 1 FROM branch WHERE id=s.bid FOR SHARE;END IF;
 PERFORM 1 FROM campaign WHERE id=s.cid FOR SHARE;
 PERFORM 1 FROM lead WHERE id=s.lid AND branch_id=s.bid AND campaign_id=s.cid FOR SHARE;IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM 1 FROM operational_conversation WHERE id=s.cvid AND lead_id=s.lid AND sender_id=s.sender_id AND connection_id=s.connection_id FOR SHARE;IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM 1 FROM integration_connection WHERE id=s.connection_id FOR SHARE;
 PERFORM 1 FROM messaging_sender WHERE id=s.sender_id FOR SHARE;
 PERFORM 1 FROM sender_branch_binding WHERE sender_id=s.sender_id AND branch_id=s.bid FOR SHARE;
 PERFORM 1 FROM messaging_consent WHERE contact_id=s.contact AND channel='WHATSAPP' FOR SHARE;
 PERFORM 1 FROM ai_operational_config WHERE branch_id=s.bid AND (campaign_id IS NULL OR campaign_id=s.cid) ORDER BY scope FOR SHARE;
 PERFORM 1 FROM ai_behavior_policy WHERE branch_id=s.bid AND (campaign_id IS NULL OR campaign_id=s.cid) ORDER BY scope FOR SHARE;
 PERFORM 1 FROM ai_followup_policy WHERE campaign_id=s.cid FOR SHARE;
 PERFORM 1 FROM ai_qualification_config WHERE campaign_id=s.cid FOR SHARE;
 PERFORM 1 FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id WHERE cf.campaign_id=s.cid ORDER BY fd.id FOR SHARE OF cf,fd;
 PERFORM 1 FROM lead_field_value WHERE lead_id=s.lid ORDER BY field_id FOR SHARE;
 PERFORM 1 FROM lead_qualification_answer WHERE lead_id=s.lid ORDER BY question_id FOR SHARE;
 SELECT COALESCE((SELECT (definition->'profiles'->>'CONVERSATION')::uuid FROM ai_operational_config WHERE scope='CAMPAIGN' AND resource_id=s.cid),
   (SELECT (definition->'profiles'->>'CONVERSATION')::uuid FROM ai_operational_config WHERE scope='BRANCH' AND resource_id=s.bid)) INTO selected;
 IF selected IS NULL OR NOT ai_operational_profile_usable(s.bid,selected,'CONVERSATION') THEN RETURN NULL;END IF;
 PERFORM 1 FROM ai_knowledge_publication_asset pa JOIN ai_knowledge_asset ka ON ka.id=pa.asset_id LEFT JOIN ai_knowledge_asset_approval ap ON ap.asset_id=ka.id
   WHERE pa.campaign_id=s.cid AND pa.version=(SELECT max(version) FROM ai_knowledge_publication WHERE campaign_id=s.cid) ORDER BY ka.id FOR SHARE OF ka;
 PERFORM 1 FROM ai_knowledge_asset_approval WHERE asset_id IN (SELECT asset_id FROM ai_knowledge_publication_asset WHERE campaign_id=s.cid AND version=(SELECT max(version) FROM ai_knowledge_publication WHERE campaign_id=s.cid)) ORDER BY asset_id FOR SHARE;
 RETURN ai_customer_proposal_context(eid);
END $$;

CREATE OR REPLACE FUNCTION ai_initial_waiting_context(rid uuid,at_time timestamptz) RETURNS jsonb LANGUAGE plpgsql AS $$ DECLARE r record;pid uuid;BEGIN
 SELECT l.id,l.branch_id,l.campaign_id,l.contact_id,l.assigned_agent_id INTO r FROM lead_intake_receipt ir JOIN lead l ON l.id=ir.lead_id WHERE ir.id=rid;
 IF r IS NULL THEN RETURN NULL;END IF;
 PERFORM 1 FROM branch WHERE id=r.branch_id FOR UPDATE;PERFORM 1 FROM campaign WHERE id=r.campaign_id FOR SHARE;
 PERFORM 1 FROM lead WHERE id=r.id AND branch_id=r.branch_id AND campaign_id=r.campaign_id AND contact_id IS NOT DISTINCT FROM r.contact_id AND assigned_agent_id IS NOT DISTINCT FROM r.assigned_agent_id FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL;END IF;
 PERFORM 1 FROM contact WHERE id=r.contact_id FOR SHARE;
 PERFORM 1 FROM ai_operational_config WHERE branch_id=r.branch_id AND (scope='BRANCH' OR campaign_id=r.campaign_id) ORDER BY scope,resource_id FOR SHARE;
 PERFORM 1 FROM ai_behavior_policy WHERE branch_id=r.branch_id AND (scope='BRANCH' OR campaign_id=r.campaign_id) ORDER BY scope,resource_id FOR SHARE;
 PERFORM 1 FROM ai_tool_policy WHERE branch_id=r.branch_id AND (scope='BRANCH' OR campaign_id=r.campaign_id) ORDER BY scope,resource_id FOR SHARE;
 PERFORM 1 FROM ai_followup_policy WHERE campaign_id=r.campaign_id FOR SHARE;PERFORM 1 FROM ai_qualification_config WHERE campaign_id=r.campaign_id FOR SHARE;
 PERFORM 1 FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id WHERE cf.campaign_id=r.campaign_id ORDER BY fd.id FOR SHARE OF cf,fd;
 PERFORM 1 FROM lead_field_value WHERE lead_id=r.id ORDER BY field_id FOR SHARE;PERFORM 1 FROM lead_qualification_answer WHERE lead_id=r.id ORDER BY question_id FOR SHARE;
 PERFORM 1 FROM user_account WHERE id=r.assigned_agent_id FOR SHARE;PERFORM 1 FROM campaign_agent WHERE campaign_id=r.campaign_id AND agent_id=r.assigned_agent_id FOR SHARE;
 SELECT COALESCE((SELECT (definition->'profiles'->>'CONVERSATION')::uuid FROM ai_operational_config WHERE scope='CAMPAIGN' AND resource_id=r.campaign_id),
   (SELECT (definition->'profiles'->>'CONVERSATION')::uuid FROM ai_operational_config WHERE scope='BRANCH' AND resource_id=r.branch_id)) INTO pid;
 PERFORM 1 FROM ai_model_profile pr JOIN integration_connection ic ON ic.id=pr.connection_id WHERE pr.id=pid FOR SHARE OF pr,ic;
 PERFORM 1 FROM ai_connection_branch_use g JOIN ai_model_profile pr ON pr.connection_id=g.connection_id WHERE pr.id=pid AND g.branch_id=r.branch_id FOR SHARE OF g;
 PERFORM 1 FROM ai_knowledge_publication_asset pa JOIN ai_knowledge_asset ka ON ka.id=pa.asset_id WHERE pa.campaign_id=r.campaign_id AND pa.version=(SELECT max(version) FROM ai_knowledge_publication WHERE campaign_id=r.campaign_id) ORDER BY ka.id FOR SHARE OF ka;
 PERFORM 1 FROM ai_knowledge_asset_approval WHERE asset_id IN (SELECT asset_id FROM ai_knowledge_publication_asset WHERE campaign_id=r.campaign_id AND version=(SELECT max(version) FROM ai_knowledge_publication WHERE campaign_id=r.campaign_id)) ORDER BY asset_id FOR SHARE;
 PERFORM 1 FROM messaging_sender ms JOIN integration_connection ic ON ic.id=ms.connection_id WHERE ms.id=(ai_initial_sender_context(r.id)->>'senderId')::uuid FOR SHARE OF ic,ms;
 PERFORM 1 FROM sender_branch_binding WHERE branch_id=r.branch_id ORDER BY sender_id FOR SHARE;
 PERFORM 1 FROM messaging_consent WHERE contact_id=r.contact_id AND channel='WHATSAPP' FOR SHARE;
 RETURN ai_initial_intake_context(rid,at_time);
END $$;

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

CREATE OR REPLACE FUNCTION guard_staff_messaging_configuration() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE actor user_account; branch_state branch; notice provider_message_template; route staff_messaging_sender;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'STAFF_MESSAGING_CONFIGURATION_RETAINED'; END IF;
 IF TG_OP='INSERT' AND NEW.version<>1 OR TG_OP='UPDATE' AND NEW.version<>OLD.version+1
 THEN RAISE EXCEPTION 'STAFF_MESSAGING_VERSION_CONFLICT'; END IF;
 NEW.changed_at=clock_timestamp();
 IF TG_TABLE_NAME='staff_messaging_binding' THEN
  IF TG_OP='UPDATE' AND (NEW.branch_id,NEW.organization_id,NEW.event_type,NEW.language)
    IS DISTINCT FROM (OLD.branch_id,OLD.organization_id,OLD.event_type,OLD.language)
   THEN RAISE EXCEPTION 'STAFF_MESSAGING_BINDING_IDENTITY'; END IF;
  SELECT * INTO branch_state FROM branch WHERE id=NEW.branch_id AND organization_id=NEW.organization_id FOR SHARE;
  SELECT u.* INTO actor FROM user_account u JOIN user_session s ON s.user_id=u.id
   WHERE u.id=NEW.actor_id AND u.active AND u.organization_id=NEW.organization_id
      AND (u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=NEW.branch_id)
      AND s.id=NEW.session_id AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF u,s;
  IF actor.id IS NULL OR branch_state.id IS NULL THEN RAISE EXCEPTION 'STAFF_MESSAGING_ACCESS_DENIED'; END IF;
  IF NEW.enabled THEN
   SELECT r.* INTO route FROM staff_messaging_sender r JOIN messaging_sender ms ON ms.id=r.sender_id
    JOIN integration_connection c ON c.id=r.connection_id AND c.branch_id=r.branch_id AND c.organization_id=r.organization_id
    WHERE r.sender_id=NEW.sender_id AND r.branch_id=NEW.branch_id AND r.organization_id=NEW.organization_id
     AND ms.active AND ms.capabilities->'template'='true'::jsonb AND c.status IN ('CONNECTED','WARNING') FOR SHARE OF c,ms;
   SELECT * INTO notice FROM provider_message_template t WHERE t.id=NEW.template_id AND t.connection_id=route.connection_id
     AND t.active AND t.status='APPROVED' AND staff_messaging_template_copy(t.components) IS NOT NULL
     AND lower(split_part(replace(t.language,'-','_'),'_',1))=NEW.language FOR SHARE;
   IF NOT branch_state.active OR notice.id IS NULL THEN RAISE EXCEPTION 'STAFF_MESSAGING_TEMPLATE_UNAVAILABLE'; END IF;
   NEW.template_digest=encode(sha256(convert_to(jsonb_build_array(notice.external_template_id,notice.name,notice.language,notice.components)::text,'UTF8')),'hex');
  ELSIF TG_OP='INSERT' OR (NEW.sender_id,NEW.template_id) IS DISTINCT FROM (OLD.sender_id,OLD.template_id) THEN
   RAISE EXCEPTION 'STAFF_MESSAGING_DISABLED_BINDING';
  ELSE NEW.template_digest=OLD.template_digest;
  END IF;
 ELSE
  IF TG_OP='UPDATE' AND (NEW.user_id,NEW.event_type) IS DISTINCT FROM (OLD.user_id,OLD.event_type)
   THEN RAISE EXCEPTION 'STAFF_MESSAGING_PREFERENCE_IDENTITY'; END IF;
  SELECT u.* INTO actor FROM user_account u JOIN user_session s ON s.user_id=u.id
   WHERE u.id=NEW.user_id AND u.active AND u.role IN ('AGENT','MANAGER') AND s.id=NEW.session_id
      AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF u,s;
  IF actor.id IS NULL OR (actor.role='AGENT' AND NEW.event_type IN ('INBOUND_REVIEW_REQUIRED','INTEGRATION_ALERT','SYSTEM_ALERT'))
   THEN RAISE EXCEPTION 'STAFF_MESSAGING_ACCESS_DENIED'; END IF;
  IF NEW.enabled AND NOT EXISTS(SELECT 1 FROM staff_messaging_destination d JOIN branch b ON b.id=d.branch_id AND b.active
    WHERE d.user_id=actor.id AND d.organization_id=actor.organization_id AND d.branch_id=actor.branch_id AND d.user_role=actor.role
      AND d.phone IS NOT NULL AND d.consented_since IS NOT NULL FOR SHARE OF d,b)
   THEN RAISE EXCEPTION 'STAFF_MESSAGING_CONSENT_REQUIRED'; END IF;
 END IF;
 -- Every revised configuration affects only new events.
 NEW.enabled_since=CASE WHEN NEW.enabled THEN NEW.changed_at END;
 RETURN NEW;
END $$;
