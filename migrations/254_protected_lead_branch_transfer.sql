-- Preserve the original channel, sender, message IDs, controller and timestamps.
ALTER TABLE conversation ADD COLUMN archived_transfer_version integer;
ALTER TABLE conversation ADD FOREIGN KEY(lead_id,archived_transfer_version)
 REFERENCES lead_branch_transfer(lead_id,source_version);
DROP INDEX conversation_one_open_lead_channel_idx;
CREATE UNIQUE INDEX conversation_one_open_lead_channel_idx ON conversation(lead_id,channel)
 WHERE state<>'CLOSED' AND archived_transfer_version IS NULL;

CREATE VIEW operational_conversation AS
 SELECT * FROM conversation WHERE archived_transfer_version IS NULL WITH LOCAL CHECK OPTION;

CREATE TABLE lead_transfer_payment_history (
 payment_id uuid PRIMARY KEY REFERENCES payment_record(id),
 lead_id uuid NOT NULL,
 source_version integer NOT NULL,
 FOREIGN KEY(lead_id,source_version) REFERENCES lead_branch_transfer(lead_id,source_version)
);
CREATE INDEX lead_transfer_payment_history_transfer ON lead_transfer_payment_history(lead_id,source_version);

CREATE FUNCTION guard_transfer_payment_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_IMMUTABLE'; END IF;
 IF NOT EXISTS(
  SELECT 1 FROM lead_branch_transfer t JOIN payment_record p ON p.id=NEW.payment_id
  LEFT JOIN payment_link_intent i ON i.id=p.intent_id
  LEFT JOIN bank_transfer_request b ON b.id=p.bank_request_id
  WHERE (t.lead_id,t.source_version)=(NEW.lead_id,NEW.source_version)
   AND ai_row_inserted_here(t.xmin) AND p.state IN ('CONFIRMED','EXPIRED')
   AND (COALESCE(i.lead_id,b.lead_id),COALESCE(i.organization_id,b.organization_id),COALESCE(i.branch_id,b.branch_id))
    =(t.lead_id,t.organization_id,t.source_branch_id)
 ) THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_PROOF_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER lead_transfer_payment_history_guard BEFORE INSERT OR UPDATE OR DELETE ON lead_transfer_payment_history
 FOR EACH ROW EXECUTE FUNCTION guard_transfer_payment_history();

CREATE FUNCTION guard_conversation_transfer_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.archived_transfer_version IS NOT NULL THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_PROOF_REQUIRED'; END IF;
  PERFORM id FROM lead WHERE id=NEW.lead_id FOR SHARE;
  RETURN NEW;
 END IF;
 IF OLD.archived_transfer_version IS NOT NULL THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_IMMUTABLE'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF NEW.archived_transfer_version IS NOT NULL AND
  ((to_jsonb(NEW)-'archived_transfer_version') IS DISTINCT FROM (to_jsonb(OLD)-'archived_transfer_version')
   OR NOT EXISTS(SELECT 1 FROM lead_branch_transfer t
    WHERE (t.lead_id,t.source_version)=(OLD.lead_id,NEW.archived_transfer_version) AND ai_row_inserted_here(t.xmin)))
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_PROOF_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER zz_conversation_transfer_history BEFORE INSERT OR UPDATE OR DELETE ON conversation
 FOR EACH ROW EXECUTE FUNCTION guard_conversation_transfer_history();

-- The application locks Lead before changing a thread. The database also fences any direct, stale writer.
CREATE FUNCTION require_operational_conversation(cid uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 PERFORM l.id FROM conversation c JOIN lead l ON l.id=c.lead_id WHERE c.id=cid FOR SHARE OF l;
 IF NOT EXISTS(SELECT 1 FROM operational_conversation WHERE id=cid)
 THEN RAISE EXCEPTION 'CONVERSATION_ARCHIVED'; END IF;
END $$;
CREATE FUNCTION guard_transferred_conversation_action() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM require_operational_conversation(NEW.conversation_id);
 RETURN NEW;
END $$;
CREATE TRIGGER conversation_message_transfer_guard BEFORE INSERT ON conversation_message
 FOR EACH ROW EXECUTE FUNCTION guard_transferred_conversation_action();
CREATE TRIGGER conversation_handoff_transfer_guard BEFORE INSERT ON conversation_handoff
 FOR EACH ROW EXECUTE FUNCTION guard_transferred_conversation_action();
CREATE TRIGGER conversation_recovery_transfer_guard BEFORE INSERT ON conversation_attention_review
 FOR EACH ROW EXECUTE FUNCTION guard_transferred_conversation_action();

CREATE FUNCTION guard_transferred_send_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM require_operational_conversation((SELECT conversation_id FROM conversation_message WHERE id=NEW.message_id));
 RETURN NEW;
END $$;
CREATE TRIGGER outbound_send_attempt_transfer_guard BEFORE INSERT ON outbound_send_attempt
 FOR EACH ROW EXECUTE FUNCTION guard_transferred_send_attempt();

CREATE FUNCTION guard_payment_request_transfer_race() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE scope record;
BEGIN
 SELECT organization_id,branch_id,campaign_id INTO scope FROM lead WHERE id=NEW.lead_id FOR SHARE;
 IF (NEW.organization_id,NEW.branch_id) IS DISTINCT FROM (scope.organization_id,scope.branch_id)
 THEN RAISE EXCEPTION 'PAYMENT_REQUEST_SCOPE_CHANGED'; END IF;
 IF TG_TABLE_NAME='payment_link_intent' THEN
  IF NEW.campaign_id IS DISTINCT FROM scope.campaign_id THEN RAISE EXCEPTION 'PAYMENT_REQUEST_SCOPE_CHANGED'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER payment_link_transfer_scope BEFORE INSERT ON payment_link_intent
 FOR EACH ROW EXECUTE FUNCTION guard_payment_request_transfer_race();
CREATE TRIGGER bank_request_transfer_scope BEFORE INSERT ON bank_transfer_request
 FOR EACH ROW EXECUTE FUNCTION guard_payment_request_transfer_race();

CREATE FUNCTION archive_lead_branch_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE conversation SET archived_transfer_version=NEW.source_version
  WHERE lead_id=NEW.lead_id AND archived_transfer_version IS NULL;
 INSERT INTO lead_transfer_payment_history(payment_id,lead_id,source_version)
 SELECT p.id,NEW.lead_id,NEW.source_version FROM payment_link_intent i JOIN payment_record p ON p.intent_id=i.id
 WHERE (i.lead_id,i.branch_id)=(NEW.lead_id,NEW.source_branch_id)
 AND NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=p.id)
 UNION ALL
 SELECT p.id,NEW.lead_id,NEW.source_version FROM bank_transfer_request b JOIN payment_record p ON p.bank_request_id=b.id
 WHERE (b.lead_id,b.branch_id)=(NEW.lead_id,NEW.source_branch_id)
 AND NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=p.id);
 RETURN NULL;
END $$;
-- Archive the proof-bound resources before the existing AFTER trigger moves the Lead.
CREATE TRIGGER lead_branch_transfer_00_archive AFTER INSERT ON lead_branch_transfer
 FOR EACH ROW EXECUTE FUNCTION archive_lead_branch_history();

CREATE OR REPLACE FUNCTION validate_lead_branch_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE subject lead;
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'LEAD_TRANSFER_HISTORY_IMMUTABLE'; END IF;
 SELECT * INTO subject FROM lead WHERE id=NEW.lead_id AND organization_id=NEW.organization_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'LEAD_NOT_FOUND'; END IF;
 IF subject.version<>NEW.source_version THEN RAISE EXCEPTION 'LEAD_VERSION_CONFLICT'; END IF;

 -- Workers and configuration changes lock Branch before Lead. Lock both Branches in stable order.
 PERFORM id FROM branch WHERE id IN(subject.branch_id,NEW.destination_branch_id)
  AND organization_id=subject.organization_id ORDER BY id FOR UPDATE;
 SELECT * INTO subject FROM lead WHERE id=NEW.lead_id FOR UPDATE;
 IF subject.version<>NEW.source_version THEN RAISE EXCEPTION 'LEAD_VERSION_CONFLICT'; END IF;
 IF NOT EXISTS(SELECT 1 FROM user_account u JOIN user_session s ON s.user_id=u.id
  WHERE u.id=NEW.actor_id AND u.organization_id=subject.organization_id AND u.role='SUPER_ADMIN' AND u.active
    AND s.id=NEW.session_id AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() FOR SHARE OF u,s)
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_ACCESS_REVOKED'; END IF;

 IF NOT EXISTS(SELECT 1 FROM campaign c JOIN branch b ON b.id=c.branch_id
  WHERE c.id=NEW.destination_campaign_id AND c.branch_id=NEW.destination_branch_id AND c.organization_id=subject.organization_id
   AND c.status='ACTIVE' AND b.active AND b.id<>subject.branch_id FOR SHARE OF c)
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_DESTINATION_INVALID'; END IF;
 IF NEW.destination_agent_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM user_account u
  WHERE u.id=NEW.destination_agent_id AND u.organization_id=subject.organization_id
   AND u.branch_id=NEW.destination_branch_id AND u.role='AGENT' AND u.active FOR SHARE OF u)
 THEN RAISE EXCEPTION 'AGENT_NOT_ELIGIBLE'; END IF;

 -- A dispatched send must finish before its original thread can become read-only.
 IF EXISTS(SELECT 1 FROM operational_conversation c JOIN conversation_message m ON m.conversation_id=c.id
  JOIN outbound_delivery_job d ON d.message_id=m.id JOIN background_job j ON j.id=d.job_id
  WHERE c.lead_id=subject.id AND j.status IN ('QUEUED','RUNNING'))
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_CONVERSATION_REVIEW'; END IF;
 IF EXISTS(SELECT 1 FROM payment_link_intent i
  LEFT JOIN payment_record p ON p.intent_id=i.id
  LEFT JOIN payment_dispatch d ON d.intent_id=i.id
  LEFT JOIN payment_capture_job c ON c.intent_id=i.id
  WHERE i.lead_id=subject.id AND NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=p.id)
   AND (p.state IS NULL OR p.state NOT IN ('CONFIRMED','EXPIRED')
    OR d.state IN ('QUEUED','RUNNING','RETRY') OR c.state IN ('QUEUED','RUNNING','RETRY')))
  OR EXISTS(SELECT 1 FROM bank_transfer_request b LEFT JOIN payment_record p ON p.bank_request_id=b.id
   WHERE b.lead_id=subject.id AND p.state IS DISTINCT FROM 'CONFIRMED')
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_PAYMENT_REVIEW'; END IF;
 IF automation_review_pending(subject.id,subject.branch_id,subject.campaign_id)
 THEN RAISE EXCEPTION 'LEAD_TRANSFER_HUMAN_REVIEW_PENDING'; END IF;

 NEW.source_branch_id=subject.branch_id;
 NEW.source_campaign_id=subject.campaign_id;
 NEW.source_agent_id=subject.assigned_agent_id;
 NEW.reason=btrim(NEW.reason);
 NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;

CREATE VIEW transferred_financial_history AS
 SELECT h.lead_id,h.source_version,h.payment_id,p.intent_id,p.bank_request_id,
  t.source_branch_id,t.source_campaign_id
 FROM lead_transfer_payment_history h JOIN payment_record p ON p.id=h.payment_id
 JOIN lead_branch_transfer t USING(lead_id,source_version);

CREATE OR REPLACE VIEW analytics_payment_fact AS
 SELECT p.id,p.state,p.confirmed_at,p.created_at,p.provider,p.mode,
  COALESCE(i.organization_id,b.organization_id) AS organization_id,
  COALESCE(i.lead_id,b.lead_id) AS lead_id,
  COALESCE(i.amount,b.amount)::numeric AS amount,
  COALESCE(i.currency,b.currency) AS currency
 FROM payment_record p LEFT JOIN payment_link_intent i ON i.id=p.intent_id
 LEFT JOIN bank_transfer_request b ON b.id=p.bank_request_id
 WHERE NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=p.id);

CREATE OR REPLACE FUNCTION automation_payment_matches(lid uuid,oid uuid,condition text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN condition='ANY' THEN true ELSE
  EXISTS(SELECT 1 FROM analytics_payment_fact p
   WHERE p.lead_id=lid AND p.organization_id=oid AND p.state='CONFIRMED' AND p.mode=split_part(condition,'_',1))
  =(split_part(condition,'_',2)='CONFIRMED') END
$$;

CREATE OR REPLACE FUNCTION automation_enrollment_matches(lid uuid,oid uuid,condition text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN condition='ANY' THEN true ELSE
  EXISTS(SELECT 1 FROM enrollment e JOIN analytics_payment_fact p ON p.id=e.payment_id
   WHERE e.lead_id=lid AND p.organization_id=oid AND p.state='CONFIRMED' AND p.mode=split_part(condition,'_',1) AND e.state='ENROLLED')
  =(split_part(condition,'_',2)='CONFIRMED') END
$$;

CREATE OR REPLACE FUNCTION automation_condition_conversation_id(sid uuid, lid uuid, wanted_state text)
 RETURNS uuid LANGUAGE plpgsql STABLE AS $$
DECLARE subject uuid; candidates uuid[];
BEGIN
 SELECT COALESCE(c.conversation_id,m.conversation_id) INTO subject
  FROM automation_source s
  LEFT JOIN automation_conversation_change c ON c.id=s.conversation_change_id
  LEFT JOIN conversation_message m ON m.id=s.inbound_message_id
  WHERE s.id=sid AND s.lead_id=lid;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF subject IS NOT NULL THEN
  RETURN (SELECT id FROM operational_conversation WHERE id=subject AND lead_id=lid);
 END IF;

 SELECT array_agg(id) INTO candidates FROM (
  SELECT id FROM operational_conversation WHERE lead_id=lid AND state<>'CLOSED' LIMIT 2
 ) current_conversations;
 IF cardinality(candidates)=1 THEN RETURN candidates[1]; END IF;
 IF candidates IS NOT NULL OR wanted_state IS DISTINCT FROM 'CLOSED' THEN RETURN NULL; END IF;
 SELECT array_agg(id) INTO candidates FROM (
  SELECT id FROM operational_conversation WHERE lead_id=lid AND state='CLOSED' LIMIT 2
 ) closed_conversations;
 IF cardinality(candidates)=1 THEN RETURN candidates[1]; END IF;
 RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION notification_access(eid uuid,uid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS (
  SELECT 1 FROM notification_event e
  JOIN user_account u ON u.id=uid AND u.active AND u.organization_id=e.organization_id
  LEFT JOIN lead l ON l.id=e.lead_id AND (l.organization_id,l.branch_id,l.campaign_id)=(e.organization_id,e.branch_id,e.campaign_id)
  LEFT JOIN campaign c ON (c.id,c.branch_id,c.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
  LEFT JOIN operational_conversation cv ON cv.id=e.conversation_id AND cv.lead_id=l.id
  LEFT JOIN follow_up f ON f.id=e.follow_up_id AND f.lead_id=l.id
  WHERE e.id=eid AND NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=e.payment_id) AND
   ((e.operational_source_id IS NOT NULL AND operational_notification_scope(e.operational_source_id)
     AND (u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=e.branch_id))
    OR (e.operational_source_id IS NULL AND c.id IS NOT NULL AND (e.conversation_id IS NULL OR cv.id IS NOT NULL)
     AND (e.follow_up_id IS NULL OR f.id IS NOT NULL)
     AND (u.role='SUPER_ADMIN' OR u.branch_id=e.branch_id AND
      (u.role='MANAGER' OR u.role='AGENT' AND l.assigned_agent_id=u.id AND (e.follow_up_id IS NULL OR f.owner_user_id=u.id)))))
 )
$$;


CREATE OR REPLACE FUNCTION lead_calculated_field_values(target_lead uuid, lead_created_at timestamptz, requested text[],
  evaluated_at timestamptz DEFAULT statement_timestamp())
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
  WITH facts AS (
    SELECT
      min(m.sent_at) FILTER (WHERE m.direction = 'OUTBOUND') AS first_platform_contact,
      min(m.sent_at) FILTER (WHERE m.direction = 'OUTBOUND' AND m.author_type = 'AI') AS first_ai_contact,
      min(m.sent_at) FILTER (WHERE m.direction = 'OUTBOUND' AND m.author_type = 'HUMAN') AS first_human_contact,
      max(coalesce(m.sent_at, m.received_at)) AS last_contact,
      count(m.sent_at) FILTER (WHERE m.direction = 'OUTBOUND' AND m.author_type = 'AI') AS ai_attempts,
      count(m.sent_at) FILTER (WHERE m.direction = 'OUTBOUND' AND m.author_type = 'HUMAN') AS human_attempts,
      min(m.received_at) FILTER (WHERE m.direction = 'INBOUND') AS first_inbound
    FROM operational_conversation cv JOIN conversation_message m ON m.conversation_id = cv.id
    WHERE cv.lead_id = target_lead
      AND requested && ARRAY['FIRST_PLATFORM_CONTACT_AT', 'FIRST_AI_CONTACT_AT', 'FIRST_HUMAN_CONTACT_AT',
        'TIME_SINCE_LAST_CONTACT_SECONDS', 'AI_CONTACT_ATTEMPTS', 'HUMAN_CONTACT_ATTEMPTS', 'HUMAN_RESPONSE_SECONDS']
  )
  SELECT jsonb_object_agg(kind, CASE kind
    WHEN 'LEAD_AGE_DAYS' THEN to_jsonb(greatest(0, floor(extract(epoch FROM evaluated_at - lead_created_at) / 86400)))
    WHEN 'FIRST_PLATFORM_CONTACT_AT' THEN to_jsonb(to_char(first_platform_contact AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    WHEN 'FIRST_AI_CONTACT_AT' THEN to_jsonb(to_char(first_ai_contact AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    WHEN 'FIRST_HUMAN_CONTACT_AT' THEN to_jsonb(to_char(first_human_contact AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
    WHEN 'TIME_SINCE_LAST_CONTACT_SECONDS' THEN CASE WHEN last_contact IS NOT NULL
      THEN to_jsonb(greatest(0, floor(extract(epoch FROM evaluated_at - date_trunc('milliseconds', last_contact))))) END
    WHEN 'AI_CONTACT_ATTEMPTS' THEN to_jsonb(ai_attempts)
    WHEN 'HUMAN_CONTACT_ATTEMPTS' THEN to_jsonb(human_attempts)
    WHEN 'HUMAN_RESPONSE_SECONDS' THEN (
      SELECT to_jsonb(floor(extract(epoch FROM date_trunc('milliseconds', min(m.sent_at))
        - date_trunc('milliseconds', facts.first_inbound))))
      FROM operational_conversation cv JOIN conversation_message m ON m.conversation_id = cv.id
      WHERE cv.lead_id = target_lead AND m.direction = 'OUTBOUND' AND m.author_type = 'HUMAN' AND m.sent_at >= facts.first_inbound
    ) END)
  FROM facts CROSS JOIN unnest(requested) AS item(kind)
$$;

CREATE OR REPLACE FUNCTION ai_customer_proposal_context(eid uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 WITH source AS (SELECT ai_customer_inbound_context(eid) AS ctx)
 SELECT ctx || jsonb_build_object('kind','CUSTOMER_PROPOSAL','protocolVersion',1,'toolPolicy',ai_effective_tool_policy(l.branch_id,c.id),
   'knowledgeData',jsonb_build_object('content',kp.content,'assets',COALESCE((SELECT jsonb_agg(pa.snapshot ORDER BY pa.asset_id) FROM ai_knowledge_publication_asset pa WHERE pa.campaign_id=c.id AND pa.version=kp.version),'[]')),
   'references',ai_simulation_references(jsonb_build_object('content',kp.content,'assets',COALESCE((SELECT jsonb_agg(pa.snapshot ORDER BY pa.asset_id) FROM ai_knowledge_publication_asset pa WHERE pa.campaign_id=c.id AND pa.version=kp.version),'[]'))),
   'messages',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',m.id,'speaker',m.author_type,'text',left(m.body,2000)) ORDER BY m.created_at,m.id)
     FROM (SELECT cm.id,cm.author_type,cm.body,cm.created_at FROM conversation_message cm WHERE cm.conversation_id=cv.id AND cm.message_kind='TEXT' AND length(trim(cm.body))>0 ORDER BY cm.created_at DESC,cm.id DESC LIMIT 20) m),'[]'),
   'questions',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',q->>'id','prompt',q->>'prompt','required',q->'required','field_type',fd.field_type,'options',fd.options,'validation',fd.validation) ORDER BY n)
     FROM ai_qualification_config qc CROSS JOIN LATERAL jsonb_array_elements(qc.definition->'questions') WITH ORDINALITY qs(q,n)
     LEFT JOIN field_definition fd ON fd.id=(q->>'fieldId')::uuid
     WHERE qc.campaign_id=c.id AND qc.definition->>'enabled'='true'),'[]'),
   'operationalData',jsonb_build_object('language',COALESCE(NULLIF(cc.definition->'language','null'),bc.definition->'language','null'),
     'tone',COALESCE(NULLIF(cc.definition->'tone','null'),bc.definition->'tone','null')),
   'consent',jsonb_build_object('status',COALESCE(co.status,'UNKNOWN'),'doNotContact',COALESCE(co.do_not_contact,false),'versionTime',co.updated_at))
 FROM source JOIN lead l ON l.id=(ctx->'scope'->>'leadId')::uuid
 JOIN campaign c ON c.id=l.campaign_id JOIN operational_conversation cv ON cv.id=(ctx->'scope'->>'conversationId')::uuid
 JOIN conversation_message sm ON sm.id=(ctx->'source'->>'messageId')::uuid JOIN integration_event ev ON ev.id=eid
 JOIN ai_knowledge_publication kp ON kp.campaign_id=c.id AND kp.version=(ctx->'knowledge'->>'version')::integer
 LEFT JOIN ai_operational_config bc ON bc.scope='BRANCH' AND bc.resource_id=l.branch_id
 LEFT JOIN ai_operational_config cc ON cc.scope='CAMPAIGN' AND cc.resource_id=c.id
 LEFT JOIN messaging_consent co ON co.contact_id=l.contact_id AND co.channel=cv.channel
 WHERE ctx IS NOT NULL AND ctx->'branch'->>'active'='true' AND ctx->'campaign'->>'status'='ACTIVE' AND ctx->'campaign'->>'aiEnabled'='true'
   AND ctx->'lead'->>'lifecycle'='OPEN' AND ctx->'conversation'->>'controller'='AI'
   AND (cv.state IN ('AI_ACTIVE','AI_WAITING_FOR_LEAD') OR cv.state='AI_HANDOFF_REQUIRED' AND cv.needs_attention_reason='AI_PROCESSING_NOT_READY')
   AND ctx->'conversation'->>'latestMessageId'=sm.id::text AND sm.message_kind='TEXT'
   AND sm.body IS NOT DISTINCT FROM CASE ev.payload->'message'->>'type' WHEN 'text' THEN ev.payload->'message'->'text'->>'body' WHEN 'button' THEN ev.payload->'message'->'button'->>'text' ELSE NULL END
   AND ctx->'profile'->>'usable'='true' AND ctx->'sender'->>'active'='true' AND ctx->'sender'->>'operatorEnabled'='true'
   AND ctx->'sender'->>'inScope'='true' AND ctx->'sender'->>'connectionStatus'='CONNECTED' AND ctx->'sender'->>'health' IN ('HEALTHY','DEGRADED')
   AND NOT COALESCE(co.do_not_contact,false) AND COALESCE(co.status,'UNKNOWN')<>'REVOKED'
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(ctx->'knowledge'->'assets') a WHERE a->>'state' IS DISTINCT FROM 'REVIEW' OR a->>'approval' IS DISTINCT FROM 'APPROVED')
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(COALESCE(ctx->'qualification'->'fields','[]')) f WHERE f->>'active'<>'true' OR f->>'usableByAI'<>'true' OR f->>'inScope'<>'true' OR f->>'mode'<>'MANUAL')
   AND NOT EXISTS(SELECT 1 FROM ai_qualification_config qc CROSS JOIN LATERAL jsonb_array_elements(qc.definition->'questions') q
     WHERE qc.campaign_id=c.id AND qc.definition->>'enabled'='true' AND q->>'fieldId' IS NOT NULL AND NOT EXISTS(
       SELECT 1 FROM campaign_field cf JOIN field_definition fd ON fd.id=cf.field_id WHERE cf.campaign_id=c.id AND fd.id=(q->>'fieldId')::uuid
       AND cf.active AND cf.usable_by_ai AND fd.active AND fd.value_mode='MANUAL' AND fd.organization_id=l.organization_id
       AND (fd.branch_id IS NULL OR fd.branch_id=l.branch_id) AND (fd.campaign_id IS NULL OR fd.campaign_id=l.campaign_id)))
$$;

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
 PERFORM 1 FROM messaging_sender WHERE id=s.sender_id FOR SHARE;
 PERFORM 1 FROM integration_connection WHERE id=s.connection_id FOR SHARE;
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

CREATE OR REPLACE FUNCTION returning_unthreaded_candidates(eid uuid) RETURNS TABLE(lead_id uuid,lifecycle text)
LANGUAGE sql STABLE AS $$
 SELECT l.id,l.lifecycle
 FROM integration_event e
 JOIN integration_connection ic ON ic.id=e.connection_id AND ic.kind='MESSAGING'
 JOIN messaging_sender s ON (s.id,s.connection_id,s.organization_id)=(e.sender_id,ic.id,ic.organization_id)
 JOIN contact ct ON (ct.organization_id,ct.phone_normalized)=(ic.organization_id,e.participant_ref)
 JOIN lead l ON l.contact_id=ct.id AND l.organization_id=ct.organization_id
 JOIN branch b ON (b.id,b.organization_id)=(l.branch_id,l.organization_id)
 JOIN campaign ca ON (ca.id,ca.branch_id,ca.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
 LEFT JOIN sender_branch_binding sb ON (sb.sender_id,sb.branch_id)=(s.id,b.id)
 WHERE e.id=eid AND e.event_kind='INBOUND_MESSAGE' AND (ic.branch_id IS NULL OR ic.branch_id=b.id)
   AND CASE WHEN ca.sender_override_id IS NOT NULL THEN ca.sender_override_id=s.id
     WHEN b.default_sender_id IS NOT NULL THEN b.default_sender_id=s.id
     ELSE ic.branch_id IS NULL AND sb.allow_shared_fallback END
   AND (ic.branch_id IS NOT NULL OR sb.sender_id IS NOT NULL)
   AND NOT EXISTS(SELECT 1 FROM operational_conversation cv WHERE cv.lead_id=l.id AND cv.channel='WHATSAPP')
   AND (e.payload->'message'->'referral' IS NULL OR
     e.payload->'message'->'referral'->>'source_type'='ad' AND EXISTS(
       SELECT 1 FROM messaging_meta_ad_context(l.organization_id,e.payload->'message'->'referral'->>'source_id') r
       WHERE r.campaign_id=l.campaign_id))
 ORDER BY l.id LIMIT 2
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

CREATE OR REPLACE FUNCTION returning_lead_intake_preflight(eid uuid,cvid uuid,lid uuid,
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

CREATE FUNCTION transfer_detail_uuid(value text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN value ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' THEN value::uuid END
$$;

CREATE FUNCTION transferred_activity_protected(detail jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM transferred_financial_history h
  WHERE h.payment_id=transfer_detail_uuid(detail->>'paymentId')
    OR h.intent_id=transfer_detail_uuid(detail->>'intentId')
    OR h.bank_request_id=transfer_detail_uuid(COALESCE(detail->>'bankRequestId',detail->>'requestId')))
 OR EXISTS(SELECT 1 FROM conversation c WHERE c.id=transfer_detail_uuid(detail->>'conversationId')
   AND c.archived_transfer_version IS NOT NULL)
 OR EXISTS(SELECT 1 FROM notification_event n LEFT JOIN conversation c ON c.id=n.conversation_id
   LEFT JOIN lead_transfer_payment_history h ON h.payment_id=n.payment_id
   WHERE n.id=transfer_detail_uuid(detail->>'eventId') AND (h.payment_id IS NOT NULL OR c.archived_transfer_version IS NOT NULL))
$$;

CREATE FUNCTION transferred_audit_protected(kind text,target text,detail jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT transferred_activity_protected(detail) OR CASE kind
  WHEN 'CONVERSATION' THEN EXISTS(SELECT 1 FROM conversation c
    WHERE c.id=transfer_detail_uuid(target) AND c.archived_transfer_version IS NOT NULL)
  WHEN 'MESSAGE' THEN EXISTS(SELECT 1 FROM conversation_message m JOIN conversation c ON c.id=m.conversation_id
    WHERE m.id=transfer_detail_uuid(target) AND c.archived_transfer_version IS NOT NULL)
  WHEN 'ATTACHMENT' THEN EXISTS(SELECT 1 FROM message_attachment a LEFT JOIN conversation_message m ON m.attachment_id=a.id
    LEFT JOIN integration_event e ON e.id=a.integration_event_id
    JOIN conversation c ON c.id=COALESCE(m.conversation_id,a.upload_conversation_id,e.conversation_id)
    WHERE a.id=transfer_detail_uuid(target) AND c.archived_transfer_version IS NOT NULL)
  WHEN 'PAYMENT_LINK' THEN EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.intent_id=transfer_detail_uuid(target))
  WHEN 'BANK_TRANSFER' THEN EXISTS(SELECT 1 FROM transferred_financial_history h WHERE h.bank_request_id=transfer_detail_uuid(target))
  ELSE false END
$$;

CREATE FUNCTION guard_transferred_message_recovery() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM require_operational_conversation((SELECT conversation_id FROM conversation_message WHERE id=NEW.message_id));
 RETURN NEW;
END $$;
CREATE TRIGGER outbound_message_recovery_transfer_guard BEFORE INSERT ON outbound_message_recovery
 FOR EACH ROW EXECUTE FUNCTION guard_transferred_message_recovery();

CREATE TRIGGER ai_followup_transfer_stop AFTER UPDATE OF branch_id ON lead FOR EACH ROW
 WHEN(OLD.branch_id IS DISTINCT FROM NEW.branch_id) EXECUTE FUNCTION stop_ai_followup_for_lead();

CREATE FUNCTION transferred_checkout_resource(connection uuid,checkout_mode text,resource text,receipt uuid DEFAULT NULL)
 RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM payment_link_intent i JOIN payment_record p ON p.intent_id=i.id
  JOIN lead_transfer_payment_history h ON h.payment_id=p.id
  WHERE i.connection_id=connection AND p.mode=checkout_mode
   AND (p.session_id=resource OR p.payment_ref=resource OR EXISTS(
    SELECT 1 FROM payment_confirmation c WHERE c.event_id=receipt AND c.intent_id=i.id)))
$$;

CREATE FUNCTION transferred_bank_reference(account uuid,bank_mode text,bank_reference text) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM bank_transfer_request b JOIN payment_record p ON p.bank_request_id=b.id
   JOIN lead_transfer_payment_history h ON h.payment_id=p.id
   WHERE (b.account_id,b.mode,b.reference)=(account,bank_mode,bank_reference))
$$;
