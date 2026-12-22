-- Preserve existing proposal and automation classification evidence, using reception IDs for other handoffs.
ALTER TABLE ai_handoff_summary DROP CONSTRAINT ai_handoff_summary_action_id_fkey,
 ADD COLUMN proposal_origin uuid GENERATED ALWAYS AS
  (CASE WHEN context->>'sourceKind' IS NULL THEN action_id END) STORED REFERENCES ai_customer_handoff_action(id),
 ADD COLUMN reception_origin uuid GENERATED ALWAYS AS
  (CASE WHEN context->>'sourceKind' IS NOT NULL THEN action_id END) STORED REFERENCES ai_handoff_reception_event(action_id);

ALTER FUNCTION ai_handoff_summary_context(uuid) RENAME TO ai_handoff_proposal_summary_context;
CREATE FUNCTION ai_handoff_summary_context(aid uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT COALESCE(ai_handoff_proposal_summary_context(aid),(
 SELECT jsonb_build_object('kind','HANDOFF_SUMMARY','actionId',a.action_id,'sourceKind',a.source_kind,
   'sourceContext',jsonb_build_object('scope',jsonb_build_object('organizationId',a.organization_id,'branchId',a.branch_id,
     'campaignId',a.campaign_id,'leadId',a.lead_id,'conversationId',a.conversation_id),
     'knowledge',jsonb_build_object('version',(SELECT max(version) FROM ai_knowledge_publication WHERE campaign_id=a.campaign_id))),
   'summaryContext',ai_copilot_summary_context(cv.id),'toolPolicy',ai_effective_tool_policy(l.branch_id,l.campaign_id),
   'consent',COALESCE((SELECT to_jsonb(mc)-'updated_by' FROM messaging_consent mc WHERE mc.contact_id=l.contact_id AND mc.channel=cv.channel),'null'),
   'language',COALESCE(NULLIF(cc.definition->'language','null'),NULLIF(bc.definition->'language','null')),
   'profile',jsonb_build_object('id',pr.id,'version',pr.version,'connectionId',ic.id,'connectionVersion',ic.version,'provider',ic.provider,
     'modelId',pr.model_id,'maxOutputTokens',pr.max_output_tokens,'catalogVersion',ic.capabilities->'catalogVersion',
     'grantVersion',(SELECT g.version FROM ai_connection_branch_use g WHERE g.connection_id=ic.id AND g.branch_id=l.branch_id AND g.active)))
 FROM current_ai_handoff_reception a JOIN lead l ON l.id=a.lead_id
 JOIN campaign c ON c.id=l.campaign_id JOIN branch b ON b.id=l.branch_id JOIN conversation cv ON cv.id=a.conversation_id AND cv.lead_id=l.id
 LEFT JOIN ai_operational_config cc ON cc.scope='CAMPAIGN' AND cc.resource_id=c.id
 LEFT JOIN ai_operational_config bc ON bc.scope='BRANCH' AND bc.resource_id=b.id
 JOIN ai_model_profile pr ON pr.id=COALESCE((cc.definition->'profiles'->>'SUMMARIZATION')::uuid,(bc.definition->'profiles'->>'SUMMARIZATION')::uuid)
 JOIN integration_connection ic ON ic.id=pr.connection_id

 WHERE a.action_id=aid AND a.source_kind IN ('AI_FOLLOWUP','AUTOMATION')
  AND l.lifecycle='OPEN' AND b.active AND (c.branch_id,c.organization_id,b.organization_id)=(b.id,l.organization_id,l.organization_id)
  AND ai_operational_profile_usable(b.id,pr.id,'SUMMARIZATION')
 ))
$$;

ALTER FUNCTION ai_handoff_summary_locked_context(uuid) RENAME TO ai_handoff_proposal_summary_locked_context;
CREATE FUNCTION ai_handoff_summary_locked_context(aid uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE o record;
BEGIN
 SELECT * INTO o FROM current_ai_handoff_reception WHERE action_id=aid AND source_kind<>'AI_PROPOSAL';
 IF NOT FOUND THEN RETURN ai_handoff_proposal_summary_locked_context(aid); END IF;
 PERFORM 1 FROM branch WHERE id=o.branch_id FOR UPDATE;
 PERFORM 1 FROM campaign WHERE id=o.campaign_id FOR SHARE;
 PERFORM 1 FROM lead WHERE id=o.lead_id FOR SHARE;
 PERFORM 1 FROM contact WHERE id=(SELECT contact_id FROM lead WHERE id=o.lead_id) FOR SHARE;
 PERFORM 1 FROM operational_conversation WHERE id=o.conversation_id FOR SHARE;
 PERFORM 1 FROM ai_operational_config WHERE branch_id=o.branch_id AND (campaign_id IS NULL OR campaign_id=o.campaign_id) FOR SHARE;
 PERFORM 1 FROM ai_model_profile p JOIN integration_connection ic ON ic.id=p.connection_id
  WHERE p.id=(ai_handoff_summary_context(aid)->'profile'->>'id')::uuid FOR SHARE OF p,ic;
 RETURN ai_handoff_summary_context(aid);
END $$;

CREATE OR REPLACE FUNCTION guard_ai_handoff_summary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ctx jsonb; a record; scope jsonb;
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_HISTORY_RETAINED'; END IF;
 IF TG_OP='INSERT' THEN
   IF NEW.automation_execution_id IS NULL THEN
     ctx=ai_handoff_summary_locked_context(NEW.action_id);
     SELECT ha.source_xid AS inserted_xid INTO a FROM ai_handoff_waiting_origin ha
       WHERE ha.action_id=NEW.action_id AND ha.source_kind=COALESCE(ctx->>'sourceKind','AI_PROPOSAL');
     IF NEW.actor_id IS NULL AND (a IS NULL OR NOT ai_row_inserted_here(a.inserted_xid))
     THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_CURRENT_ADMISSION_REQUIRED'; END IF;
   ELSE
     IF pg_trigger_depth()<2 OR NEW.request_id IS DISTINCT FROM NEW.automation_execution_id OR NOT EXISTS(
       SELECT 1 FROM automation_execution e JOIN automation_rule r ON (r.id,r.version)=(e.rule_id,e.rule_version)
       WHERE e.id=NEW.automation_execution_id AND e.state='SUCCEEDED' AND e.operation='EXECUTE'
        AND r.action_type IN ('REQUEST_CONVERSATION_SUMMARY','REQUEST_LEAD_CLASSIFICATION') AND ai_row_inserted_here(e.xmin))
     THEN RAISE EXCEPTION 'AUTOMATION_SUMMARY_APPROVED_EXECUTION_REQUIRED'; END IF;
     ctx=ai_automation_summary_locked_context(NEW.automation_execution_id);
   END IF;
   scope=ctx->'sourceContext'->'scope';
   IF ctx IS NULL OR NEW.context IS DISTINCT FROM ctx OR NEW.state<>'QUEUED' OR NEW.version<>1 OR NEW.attempt_count<>0 OR NEW.result IS NOT NULL OR NEW.error_code IS NOT NULL
     OR NEW.lease_token IS NOT NULL OR NEW.completed_lease_token IS NOT NULL OR NEW.completed_at IS NOT NULL
     OR (NEW.organization_id,NEW.branch_id,NEW.campaign_id,NEW.lead_id,NEW.conversation_id) IS DISTINCT FROM
       ((scope->>'organizationId')::uuid,(scope->>'branchId')::uuid,(scope->>'campaignId')::uuid,(scope->>'leadId')::uuid,(scope->>'conversationId')::uuid)
     OR NOT ai_handoff_summary_current(NEW) THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_CURRENT_ADMISSION_REQUIRED'; END IF;
   NEW.context_hash=encode(sha256(convert_to(ctx::text,'UTF8')),'hex');NEW.references_json=ctx->'summaryContext'->'references';NEW.created_at=clock_timestamp();
 ELSE
   IF (NEW.id,NEW.action_id,NEW.automation_execution_id,NEW.request_id,NEW.organization_id,NEW.branch_id,NEW.campaign_id,NEW.lead_id,NEW.conversation_id,
       NEW.actor_id,NEW.session_id,NEW.context,NEW.context_hash,NEW.references_json,NEW.created_at)
     IS DISTINCT FROM (OLD.id,OLD.action_id,OLD.automation_execution_id,OLD.request_id,OLD.organization_id,OLD.branch_id,OLD.campaign_id,OLD.lead_id,OLD.conversation_id,
       OLD.actor_id,OLD.session_id,OLD.context,OLD.context_hash,OLD.references_json,OLD.created_at)
     OR NEW.version<>OLD.version+1 THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_IMMUTABLE_CONTEXT'; END IF;
   IF OLD.state IN ('COMPLETED','FAILED','BLOCKED') THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_TERMINAL'; END IF;
   IF NEW.state='RUNNING' THEN
     IF NOT(OLD.state='QUEUED' AND OLD.available_at<=clock_timestamp() OR OLD.state='RUNNING' AND OLD.lease_until<=clock_timestamp()) OR NEW.attempt_count<>OLD.attempt_count+1
       OR NEW.lease_token IS NULL OR NEW.lease_token IS NOT DISTINCT FROM OLD.lease_token OR NEW.lease_until<=clock_timestamp() OR NEW.lease_until>clock_timestamp()+interval '120 seconds'
       OR NEW.completed_lease_token IS NOT NULL OR NEW.completed_at IS NOT NULL OR NEW.error_code IS NOT NULL THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_LEASE_REQUIRED'; END IF;
   ELSIF NEW.state='FAILED' AND NEW.error_code='AI_RETRY_EXHAUSTED' AND OLD.attempt_count=5 AND (OLD.state='QUEUED' OR OLD.state='RUNNING' AND OLD.lease_until<=clock_timestamp()) THEN
     IF NEW.attempt_count<>OLD.attempt_count OR NEW.lease_token IS NOT NULL OR NEW.lease_until IS NOT NULL THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_LEASE_REQUIRED'; END IF;
   ELSE
     IF OLD.state<>'RUNNING' OR OLD.lease_until<=clock_timestamp() OR NEW.completed_lease_token IS DISTINCT FROM OLD.lease_token OR NEW.lease_token IS NOT NULL OR NEW.lease_until IS NOT NULL
       OR NEW.attempt_count<>OLD.attempt_count THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_LEASE_REQUIRED'; END IF;
     IF NEW.state='COMPLETED' AND (NEW.error_code IS NOT NULL OR NOT ai_handoff_summary_current(NEW) OR NOT CASE WHEN NEW.context->>'kind'='AUTOMATION_CLASSIFICATION'
      THEN ai_classification_result_valid(NEW.result,NEW.context->'classification'->'options',NEW.references_json)
      ELSE ai_simulation_result_valid(NEW.result,NEW.references_json) END) THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_RESULT_PROOF_REQUIRED'; END IF;
     IF NEW.state='QUEUED' AND (NEW.attempt_count>=5 OR NEW.error_code IS NULL OR NEW.available_at<clock_timestamp()-interval '1 second' OR NEW.available_at>clock_timestamp()+interval '301 seconds') THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_RETRY_REQUIRED'; END IF;
     IF NEW.state NOT IN ('QUEUED','COMPLETED','FAILED','BLOCKED') THEN RAISE EXCEPTION 'AI_HANDOFF_SUMMARY_TRANSITION_INVALID'; END IF;
   END IF;
 END IF;
 NEW.updated_at=clock_timestamp();NEW.completed_at=CASE WHEN NEW.state IN ('COMPLETED','FAILED','BLOCKED') THEN clock_timestamp() ELSE NULL END;RETURN NEW;
END $$;

CREATE FUNCTION enqueue_received_handoff_summary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ctx jsonb; scope jsonb;
BEGIN
 ctx=ai_handoff_summary_locked_context(NEW.action_id);
 IF ctx IS NOT NULL AND octet_length(ctx::text)<=1048576 THEN
  scope=ctx->'sourceContext'->'scope';
  INSERT INTO ai_handoff_summary(action_id,request_id,organization_id,branch_id,campaign_id,lead_id,conversation_id,context,context_hash)
    VALUES(NEW.action_id,NEW.action_id,(scope->>'organizationId')::uuid,(scope->>'branchId')::uuid,
      (scope->>'campaignId')::uuid,(scope->>'leadId')::uuid,(scope->>'conversationId')::uuid,ctx,'') ON CONFLICT DO NOTHING;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER received_handoff_summary AFTER INSERT ON ai_handoff_reception_event FOR EACH ROW
 WHEN (NEW.source_kind<>'AI_PROPOSAL') EXECUTE FUNCTION enqueue_received_handoff_summary();
