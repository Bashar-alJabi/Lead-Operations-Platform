-- Match a first WhatsApp conversation by the real inbound sender and a current, scoped Contact.
CREATE FUNCTION returning_unthreaded_candidates(eid uuid) RETURNS TABLE(lead_id uuid,lifecycle text)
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
   AND NOT EXISTS(SELECT 1 FROM conversation cv WHERE cv.lead_id=l.id AND cv.channel='WHATSAPP')
   AND (e.payload->'message'->'referral' IS NULL OR
     e.payload->'message'->'referral'->>'source_type'='ad' AND EXISTS(
       SELECT 1 FROM messaging_meta_ad_context(l.organization_id,e.payload->'message'->'referral'->>'source_id') r
       WHERE r.campaign_id=l.campaign_id))
 ORDER BY l.id LIMIT 2
$$;

CREATE FUNCTION returning_first_thread_reason(eid uuid,lid uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE inbound integration_event; approved record; candidates uuid[];
BEGIN
 SELECT * INTO inbound FROM integration_event WHERE id=eid FOR UPDATE;
 IF NOT FOUND OR inbound.event_kind<>'INBOUND_MESSAGE' OR inbound.state NOT IN ('RECEIVED','NEEDS_ATTENTION')
   OR inbound.payload->'message'->>'type'='button' OR inbound.payload->'message'->'context' IS NOT NULL
 THEN RETURN 'CLOSED_LEAD_REQUIRES_REVIEW'; END IF;
 IF NOT EXISTS(SELECT 1 FROM messaging_inbound_authentication a WHERE a.event_id=eid
   AND a.payload_sha256=encode(sha256(convert_to(inbound.payload::text,'UTF8')),'hex'))
 THEN RETURN 'RETURNING_INBOUND_AUTHENTICATION_REQUIRED'; END IF;

 -- Recheck after taking the same identity lock as Contact, source intake and inbound resolution.
 PERFORM pg_advisory_xact_lock(hashtextextended(ic.organization_id::text||':phone:'||inbound.participant_ref,0))
  FROM integration_connection ic WHERE ic.id=inbound.connection_id;
 PERFORM b.id FROM lead l JOIN branch b ON b.id=l.branch_id JOIN campaign c ON c.id=l.campaign_id
  WHERE l.id=lid FOR SHARE OF b,c;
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
   OR approved.definition->'returningContact'->>'closedLead' IS DISTINCT FROM 'REOPEN_EXISTING'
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

CREATE TABLE messaging_returning_first_thread (
 event_id uuid PRIMARY KEY REFERENCES integration_event(id),
 lead_id uuid NOT NULL UNIQUE REFERENCES lead(id),
 conversation_id uuid NOT NULL UNIQUE REFERENCES conversation(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION guard_returning_first_thread() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RETURNING_FIRST_THREAD_IMMUTABLE'; END IF;
 IF returning_first_thread_reason(NEW.event_id,NEW.lead_id) IS NOT NULL THEN
   RAISE EXCEPTION 'RETURNING_FIRST_THREAD_TRUSTED_CONTEXT_REQUIRED';
 END IF;
 INSERT INTO conversation(lead_id,connection_id,sender_id,participant_ref,channel,controller_type,state,needs_attention_reason)
 SELECT NEW.lead_id,e.connection_id,e.sender_id,e.participant_ref,'WHATSAPP','NONE','WAITING_FOR_HUMAN','NO_HUMAN_CONTROLLER'
 FROM integration_event e WHERE e.id=NEW.event_id RETURNING id INTO NEW.conversation_id;
 NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER returning_first_thread_guard BEFORE INSERT OR UPDATE OR DELETE ON messaging_returning_first_thread
 FOR EACH ROW EXECUTE FUNCTION guard_returning_first_thread();

CREATE FUNCTION prove_returning_first_thread() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM messaging_returning_lead_reopen r
   JOIN integration_event e ON e.id=r.event_id
   WHERE (r.event_id,r.lead_id,r.conversation_id)=(NEW.event_id,NEW.lead_id,NEW.conversation_id)
     AND (e.lead_id,e.conversation_id,e.state)=(r.lead_id,r.conversation_id,'PROCESSED')
     AND ai_row_inserted_here(r.xmin))
 THEN RAISE EXCEPTION 'RETURNING_FIRST_THREAD_EFFECT_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER returning_first_thread_proof AFTER INSERT ON messaging_returning_first_thread
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION prove_returning_first_thread();
