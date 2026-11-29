-- Retain the read-only simulation proof for selected excerpts. Store the analysis separately.
CREATE FUNCTION ai_copilot_intent_evidence_valid(r jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO pg_catalog AS $$
 SELECT COALESCE(bool_and(ref->>'text' LIKE 'INBOUND / CUSTOMER / %'),false)
 FROM jsonb_array_elements(r->'references') ref
$$;

ALTER TABLE ai_campaign_simulation ADD COLUMN copilot_intent text,
 ADD CONSTRAINT copilot_intent_execution_check CHECK (
  (copilot_intent IS NOT NULL)=(kind='COPILOT_SUMMARY' AND context->>'copilotTask' IS NOT DISTINCT FROM 'EXPLAIN' AND state='COMPLETED')
 ),
 ADD CONSTRAINT copilot_intent_result_check CHECK (
  copilot_intent IS NULL OR copilot_intent='UNKNOWN' AND result->>'decision'='HANDOFF'
  OR copilot_intent IN ('ENROLLMENT_INTEREST','PRICING_QUESTION','SCHEDULE_QUESTION','INFORMATION_REQUEST','FOLLOW_UP_REQUEST','CONCERN','HUMAN_REQUEST')
    AND result->>'decision'='ANSWER' AND ai_copilot_intent_evidence_valid(result)
 );

CREATE OR REPLACE FUNCTION record_ai_simulation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE explanation boolean=NEW.context->>'copilotTask' IS NOT DISTINCT FROM 'EXPLAIN' AND NEW.kind='COPILOT_SUMMARY';
BEGIN
  INSERT INTO ai_simulation_history(simulation_id,version,state,attempt_count,error_code)
   VALUES(NEW.id,NEW.version,NEW.state,NEW.attempt_count,NEW.error_code);
  INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
  VALUES(NEW.organization_id,NEW.branch_id,NEW.actor_id,
    CASE WHEN explanation THEN 'AI_COPILOT_EXPLANATION_' WHEN NEW.kind='COPILOT_SUMMARY' THEN 'AI_COPILOT_SUMMARY_' ELSE 'AI_SIMULATION_' END||NEW.state,
    CASE WHEN NEW.kind='COPILOT_SUMMARY' THEN 'AI_COPILOT_SUMMARY' ELSE 'AI_SIMULATION' END,NEW.id,
    jsonb_build_object('campaignId',NEW.campaign_id,'leadId',NEW.lead_id,'conversationId',NEW.conversation_id,'version',NEW.version,
      'attempt',NEW.attempt_count,'errorCode',NEW.error_code,'contextHash',NEW.context_hash,
      'knowledgeVersion',CASE WHEN NEW.kind='COPILOT_SUMMARY' THEN NEW.context->'campaignContext'->'knowledge'->'version' ELSE NEW.context->'knowledge'->'version' END,
      'profileId',CASE WHEN NEW.kind='COPILOT_SUMMARY' THEN NEW.context->'campaignContext'->'profiles'->'SUMMARIZATION'->'id' ELSE NEW.context->'profiles'->'CONVERSATION'->'id' END));
  RETURN NEW;
END $$;
