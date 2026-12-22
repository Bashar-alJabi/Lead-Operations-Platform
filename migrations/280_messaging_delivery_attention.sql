-- One incident per monotonic FAILED callback. A review closes only the failures observed under the Conversation lock.
CREATE TABLE message_delivery_failure (
 message_id uuid PRIMARY KEY REFERENCES conversation_message(id),
 conversation_id uuid NOT NULL REFERENCES conversation(id),
 review_id bigint REFERENCES conversation_attention_review(id),
 recovered_at timestamptz
);
CREATE INDEX message_delivery_failure_open ON message_delivery_failure(conversation_id)
 WHERE review_id IS NULL AND recovered_at IS NULL;
INSERT INTO message_delivery_failure(message_id,conversation_id)
 SELECT m.id,c.id FROM conversation_message m JOIN conversation c ON c.id=m.conversation_id
 WHERE c.needs_attention_reason='DELIVERY_FAILED' AND m.delivery_state='FAILED' AND m.delivery_rank=2
 AND NOT EXISTS(SELECT 1 FROM conversation_attention_review r WHERE r.conversation_id=c.id AND r.previous_reason='DELIVERY_FAILED'
   AND r.created_at>=COALESCE((SELECT max(d.received_at) FROM message_delivery_event d WHERE d.message_id=m.id AND status='FAILED'),m.created_at));

CREATE FUNCTION track_message_delivery_failure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM 1 FROM operational_conversation WHERE id=NEW.conversation_id FOR UPDATE;
 IF NEW.delivery_rank=2 THEN
  INSERT INTO message_delivery_failure(message_id,conversation_id) VALUES(NEW.id,NEW.conversation_id);
  UPDATE operational_conversation SET needs_attention_reason='DELIVERY_FAILED',version=version+1
   WHERE id=NEW.conversation_id AND (needs_attention_reason IS NULL OR needs_attention_reason='DELIVERY_FAILED');
 ELSE
  UPDATE message_delivery_failure SET recovered_at=clock_timestamp() WHERE message_id=NEW.id;
  UPDATE operational_conversation SET needs_attention_reason=NULL,version=version+1
   WHERE id=NEW.conversation_id AND needs_attention_reason='DELIVERY_FAILED'
   AND NOT EXISTS(SELECT 1 FROM message_delivery_failure WHERE conversation_id=NEW.conversation_id
    AND review_id IS NULL AND recovered_at IS NULL);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER message_delivery_failure_track AFTER UPDATE OF delivery_rank ON conversation_message FOR EACH ROW
 WHEN (NEW.delivery_rank>OLD.delivery_rank AND (NEW.delivery_rank=2 OR OLD.delivery_rank=2))
 EXECUTE FUNCTION track_message_delivery_failure();

CREATE FUNCTION preserve_open_delivery_attention() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM message_delivery_failure WHERE conversation_id=NEW.id AND review_id IS NULL AND recovered_at IS NULL)
 THEN NEW.needs_attention_reason='DELIVERY_FAILED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER preserve_open_delivery_attention BEFORE UPDATE OF needs_attention_reason ON conversation FOR EACH ROW
 WHEN (NEW.needs_attention_reason IS NULL AND OLD.needs_attention_reason IS NOT NULL)
 EXECUTE FUNCTION preserve_open_delivery_attention();

CREATE INDEX message_proactive_history ON conversation_message(conversation_id,sent_at)
 WHERE direction='OUTBOUND' AND (ai_followup_action_id IS NOT NULL OR author_type='FOLLOW_UP');
