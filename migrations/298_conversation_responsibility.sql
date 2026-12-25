-- Who answers for a conversation, and since when. A staff reply is measured from here when the customer was already waiting.
-- The assistant, an ended conversation and an unowned lead have nobody responsible: that is a row without a person.
CREATE TABLE conversation_responsibility (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 conversation_id uuid NOT NULL REFERENCES conversation(id),
 user_id uuid REFERENCES user_account(id),
 since timestamptz NOT NULL,
 -- Rows from before this migration are rebuilt from the assignment and handoff history.
 rebuilt boolean NOT NULL DEFAULT false
);
CREATE INDEX conversation_responsibility_latest ON conversation_responsibility(conversation_id,id DESC);

CREATE FUNCTION conversation_responsible(cv conversation) RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT CASE WHEN cv.state IN ('AI_ACTIVE','AI_WAITING_FOR_LEAD','CLOSED') THEN NULL
  WHEN cv.controller_type='HUMAN' THEN cv.controller_user_id
  ELSE (SELECT l.assigned_agent_id FROM lead l WHERE l.id=cv.lead_id) END
$$;

WITH event AS (
 SELECT cv.id,cv.started_at AS at FROM conversation cv
 UNION SELECT h.conversation_id,h.created_at FROM conversation_handoff h
 UNION SELECT cv.id,a.created_at FROM conversation cv JOIN assignment_history a ON a.lead_id=cv.lead_id AND a.created_at>cv.started_at
), known AS (
 SELECT e.id,e.at,CASE WHEN cv.state='CLOSED' AND (e.at>=cv.closed_at OR now_held.to_controller='NONE' AND next_held.id IS NULL)
   OR next_held.reason='LEAD_REOPENED' AND now_held.to_controller='NONE' THEN NULL ELSE CASE coalesce(now_held.to_controller,first_held.from_controller,cv.controller_type)
   WHEN 'HUMAN' THEN CASE WHEN now_held.conversation_id IS NOT NULL THEN now_held.to_user_id
    WHEN first_held.conversation_id IS NOT NULL THEN first_held.from_user_id ELSE cv.controller_user_id END
   WHEN 'NONE' THEN CASE WHEN now_owned.lead_id IS NOT NULL THEN now_owned.new_agent_id
    WHEN first_owned.lead_id IS NOT NULL THEN first_owned.old_agent_id ELSE l.assigned_agent_id END END END AS user_id
 FROM event e JOIN conversation cv ON cv.id=e.id JOIN lead l ON l.id=cv.lead_id
  LEFT JOIN LATERAL (SELECT h.* FROM conversation_handoff h WHERE h.conversation_id=e.id AND h.created_at<=e.at ORDER BY h.id DESC LIMIT 1) now_held ON true
  LEFT JOIN LATERAL (SELECT h.* FROM conversation_handoff h WHERE h.conversation_id=e.id AND h.created_at>e.at ORDER BY h.id LIMIT 1) next_held ON true
  LEFT JOIN LATERAL (SELECT h.* FROM conversation_handoff h WHERE h.conversation_id=e.id ORDER BY h.id LIMIT 1) first_held ON true
  LEFT JOIN LATERAL (SELECT a.* FROM assignment_history a WHERE a.lead_id=l.id AND a.created_at<=e.at ORDER BY a.id DESC LIMIT 1) now_owned ON true
  LEFT JOIN LATERAL (SELECT a.* FROM assignment_history a WHERE a.lead_id=l.id ORDER BY a.id LIMIT 1) first_owned ON true
), changed AS (
 SELECT known.*,lag(user_id) OVER one AS before,row_number() OVER one AS step FROM known WINDOW one AS (PARTITION BY id ORDER BY at)
)
INSERT INTO conversation_responsibility(conversation_id,user_id,since,rebuilt)
 SELECT id,user_id,at,true FROM changed WHERE step=1 AND user_id IS NOT NULL OR step>1 AND user_id IS DISTINCT FROM before ORDER BY id,at;

CREATE FUNCTION record_conversation_responsibility(cv conversation) RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE person uuid=conversation_responsible(cv); latest conversation_responsibility;
BEGIN
 SELECT * INTO latest FROM conversation_responsibility WHERE conversation_id=cv.id ORDER BY id DESC LIMIT 1;
 IF latest.user_id IS NOT DISTINCT FROM person THEN RETURN; END IF;
 INSERT INTO conversation_responsibility(conversation_id,user_id,since) VALUES(cv.id,person,clock_timestamp());
END $$;

CREATE FUNCTION note_conversation_responsibility() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM record_conversation_responsibility(NEW); RETURN NULL; END $$;
CREATE TRIGGER conversation_responsibility_started AFTER INSERT ON conversation
 FOR EACH ROW EXECUTE FUNCTION note_conversation_responsibility();
CREATE TRIGGER conversation_responsibility_changed AFTER UPDATE OF state,controller_type,controller_user_id ON conversation
 FOR EACH ROW WHEN((OLD.state,OLD.controller_type,OLD.controller_user_id) IS DISTINCT FROM (NEW.state,NEW.controller_type,NEW.controller_user_id))
 EXECUTE FUNCTION note_conversation_responsibility();

-- A conversation that nobody controls follows the lead's owner. The Lead is already locked, so this keeps the Lead, Conversation order.
CREATE FUNCTION note_lead_responsibility() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE cv conversation;
BEGIN
 FOR cv IN SELECT * FROM conversation WHERE lead_id=NEW.id AND controller_type<>'HUMAN' AND state IN ('WAITING_FOR_HUMAN','AI_HANDOFF_REQUIRED')
  ORDER BY id FOR NO KEY UPDATE LOOP PERFORM record_conversation_responsibility(cv); END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER lead_responsibility_changed AFTER UPDATE OF assigned_agent_id ON lead
 FOR EACH ROW WHEN(OLD.assigned_agent_id IS DISTINCT FROM NEW.assigned_agent_id) EXECUTE FUNCTION note_lead_responsibility();

CREATE FUNCTION guard_conversation_responsibility() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' OR pg_trigger_depth()<2 THEN RAISE EXCEPTION 'CONVERSATION_RESPONSIBILITY_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER conversation_responsibility_guard BEFORE INSERT OR UPDATE OR DELETE ON conversation_responsibility
 FOR EACH ROW EXECUTE FUNCTION guard_conversation_responsibility();
