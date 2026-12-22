-- A verified unknown-answer handoff can authorize exactly one configured text.
-- The handoff remains complete even when messaging is unavailable.
CREATE TABLE ai_handoff_notice (
 action_id uuid PRIMARY KEY REFERENCES ai_customer_handoff_action(id),
 message_id uuid UNIQUE REFERENCES conversation_message(id) DEFERRABLE INITIALLY DEFERRED,
 blocked_reason text,
 context jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((message_id IS NULL)=(blocked_reason IS NOT NULL) AND (context IS NULL)=(message_id IS NULL))
);
ALTER TABLE conversation_message ADD COLUMN ai_notice_action_id uuid UNIQUE REFERENCES ai_handoff_notice(action_id);

CREATE FUNCTION ai_notice_context(aid uuid,mid uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('scope',p.context->'scope','proposal',p.id,'version',l.version,
    'campaignVersion',c.version,'branchPolicy',bp.version,'campaignPolicy',cp.version,
    'consent',co.updated_at,'conversationVersion',cv.version,'sender',cv.sender_id,'connection',cv.connection_id,
    'body',CASE WHEN disclosure->>'mode'='EVERY_AI_MESSAGE' OR NOT EXISTS(
      SELECT 1 FROM conversation_message m WHERE m.conversation_id=cv.id AND m.author_type='AI'
       AND m.id IS DISTINCT FROM mid AND m.delivery_state IN ('SENT','DELIVERED','READ'))
     THEN (disclosure->>'text')||E'\n\n'||notice ELSE notice END)
 FROM ai_customer_handoff_action a JOIN ai_customer_proposal p ON p.id=a.proposal_id
 JOIN ai_customer_send_admission adm ON adm.proposal_id=p.id AND adm.context=p.context
 JOIN operational_conversation cv ON cv.id=a.conversation_id AND cv.lead_id=a.lead_id
 JOIN lead l ON l.id=cv.lead_id AND l.organization_id=p.organization_id AND l.branch_id=p.branch_id AND l.campaign_id=p.campaign_id
 JOIN campaign c ON c.id=l.campaign_id
 LEFT JOIN messaging_consent co ON co.contact_id=l.contact_id AND co.channel='WHATSAPP'
 LEFT JOIN ai_behavior_policy bp ON bp.scope='BRANCH' AND bp.resource_id=l.branch_id
 LEFT JOIN ai_behavior_policy cp ON cp.scope='CAMPAIGN' AND cp.resource_id=c.id
 CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(cp.definition->'disclosure','null'),bp.definition->'disclosure') AS disclosure,
   COALESCE(NULLIF(cp.definition->'handoff','null'),bp.definition->'handoff')->>'transitionMessage' AS notice) cfg
 WHERE a.id=aid AND a.state='APPLIED' AND a.handoff_reason='UNKNOWN_ANSWER' AND cv.ai_handoff_action_id=a.id
   AND cv.controller_type='NONE' AND cv.state='WAITING_FOR_HUMAN' AND cv.needs_attention_reason='AI_HUMAN_HANDOFF_REQUESTED'
   AND c.ai_config->>'enabled'='true' AND length(btrim(notice))>0 AND length(disclosure->>'text')>0
   AND ai_effective_tool_policy(l.branch_id,c.id)=p.context->'toolPolicy'
   AND p.context->'toolPolicy'->'allowedTools' ? 'sendConversationMessage'
   AND cv.connection_id::text=p.context->'conversation'->>'connectionId' AND cv.sender_id::text=p.context->'conversation'->>'senderId'
   AND NOT EXISTS(SELECT 1 FROM message_delivery_failure f WHERE f.conversation_id=cv.id AND review_id IS NULL AND recovered_at IS NULL)
   AND p.message_id=(SELECT m.id FROM conversation_message m WHERE m.conversation_id=cv.id AND m.id IS DISTINCT FROM mid
     ORDER BY m.created_at DESC,m.id DESC LIMIT 1)
$$;

CREATE FUNCTION guard_ai_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' OR NOT EXISTS(SELECT 1 FROM ai_customer_handoff_action a WHERE a.id=NEW.action_id
    AND a.state='APPLIED' AND a.handoff_reason='UNKNOWN_ANSWER' AND ai_row_inserted_here(a.xmin))
 THEN RAISE EXCEPTION 'AI_NOTICE_FRESH_HANDOFF_REQUIRED'; END IF;
 IF NEW.message_id IS NOT NULL AND NEW.context IS DISTINCT FROM ai_notice_context(NEW.action_id,NULL)
 THEN RAISE EXCEPTION 'AI_NOTICE_POLICY_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER ai_notice_guard BEFORE INSERT OR UPDATE OR DELETE ON ai_handoff_notice FOR EACH ROW EXECUTE FUNCTION guard_ai_notice();

CREATE FUNCTION guard_ai_notice_message() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n ai_handoff_notice;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.ai_notice_action_id IS DISTINCT FROM NEW.ai_notice_action_id THEN RAISE EXCEPTION 'AI_NOTICE_IMMUTABLE'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.ai_notice_action_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO n FROM ai_handoff_notice WHERE action_id=NEW.ai_notice_action_id AND message_id=NEW.id AND ai_row_inserted_here(xmin);
 IF NOT FOUND OR n.context IS DISTINCT FROM ai_notice_context(n.action_id,NULL)
   OR NEW.conversation_id::text IS DISTINCT FROM n.context#>>'{scope,conversationId}'
   OR NEW.sender_id::text IS DISTINCT FROM n.context->>'sender' OR NEW.connection_id::text IS DISTINCT FROM n.context->>'connection'
   OR NEW.body IS DISTINCT FROM n.context->>'body' OR NEW.idempotency_key IS DISTINCT FROM n.action_id::text
   OR NEW.ai_send_action_id IS NOT NULL OR NEW.ai_initial_action_id IS NOT NULL OR NEW.ai_followup_action_id IS NOT NULL
   OR NEW.author_user_id IS NOT NULL OR NEW.author_type<>'AI' OR NEW.direction<>'OUTBOUND' OR NEW.message_kind<>'TEXT'
   OR NEW.delivery_state<>'QUEUED' OR NEW.template_id IS NOT NULL OR NEW.template_snapshot IS NOT NULL OR NEW.attachment_id IS NOT NULL
   OR NEW.sent_at IS NOT NULL OR NEW.received_at IS NOT NULL OR NEW.provider_message_id IS NOT NULL OR NEW.source_event_id IS NOT NULL
   OR NEW.reply_to_message_id IS NOT NULL OR NEW.reply_button_index IS NOT NULL OR NEW.source_reference IS NOT NULL
   OR NEW.last_error_code IS NOT NULL OR NEW.attempt_count<>0 OR NEW.delivery_rank<>0
 THEN RAISE EXCEPTION 'AI_NOTICE_FRESH_MESSAGE_REQUIRED'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER ai_send_message_guard ON conversation_message;
CREATE TRIGGER ai_send_message_guard BEFORE INSERT OR UPDATE ON conversation_message FOR EACH ROW
 WHEN(NEW.ai_initial_action_id IS NULL AND NEW.ai_followup_action_id IS NULL AND NEW.ai_notice_action_id IS NULL)
 EXECUTE FUNCTION guard_ai_send_message();
CREATE TRIGGER ai_notice_message_guard BEFORE INSERT OR UPDATE ON conversation_message FOR EACH ROW EXECUTE FUNCTION guard_ai_notice_message();

CREATE FUNCTION guard_ai_notice_attempt() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n ai_handoff_notice;
BEGIN
 SELECT * INTO n FROM ai_handoff_notice WHERE message_id=NEW.message_id;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NEW.state<>'PREPARED' OR NEW.provider_message_id IS NOT NULL OR NEW.error_code IS NOT NULL OR NEW.finished_at IS NOT NULL
   OR n.context IS DISTINCT FROM ai_notice_context(n.action_id,n.message_id)
 THEN RAISE EXCEPTION 'AI_NOTICE_CONTEXT_CHANGED'; END IF;
 PERFORM 1 FROM background_job j JOIN outbound_delivery_job link ON link.job_id=j.id JOIN sender_outbound_lease lease ON lease.job_id=j.id
   JOIN conversation_message m ON m.id=link.message_id AND m.ai_notice_action_id=n.action_id
   WHERE link.message_id=n.message_id AND j.id=NEW.job_id AND j.queue='messaging' AND j.kind='SEND_MESSAGE'
     AND m.delivery_state='QUEUED' AND j.status='RUNNING' AND j.attempts=NEW.attempt_number AND j.locked_until>clock_timestamp()+interval '15 seconds'
     AND lease.sender_id=m.sender_id AND lease.locked_until>clock_timestamp()+interval '15 seconds'
   FOR KEY SHARE OF j;
 IF NOT FOUND THEN RAISE EXCEPTION 'AI_SEND_CURRENT_DISPATCH_LEASE_REQUIRED'; END IF;
 NEW.started_at=clock_timestamp();RETURN NEW;
END $$;
CREATE TRIGGER ai_notice_attempt_guard BEFORE INSERT ON outbound_send_attempt FOR EACH ROW EXECUTE FUNCTION guard_ai_notice_attempt();
