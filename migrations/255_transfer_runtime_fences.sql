-- A return to the original branch does not reactivate effects derived from protected history.
ALTER FUNCTION automation_execution_reason(uuid) RENAME TO automation_before_transfer_reason;
CREATE FUNCTION automation_execution_reason(eid uuid) RETURNS text LANGUAGE plpgsql VOLATILE AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM automation_execution e JOIN automation_source s ON s.id=e.source_id
  LEFT JOIN automation_conversation_change change ON change.id=s.conversation_change_id
  LEFT JOIN conversation_message m ON m.id=s.inbound_message_id
  LEFT JOIN notification_event n ON n.id=s.id
  LEFT JOIN conversation c ON c.id=COALESCE(change.conversation_id,m.conversation_id,n.conversation_id)
  LEFT JOIN lead_transfer_payment_history h ON h.payment_id=n.payment_id
  WHERE e.id=eid AND (c.archived_transfer_version IS NOT NULL OR h.payment_id IS NOT NULL))
 THEN RETURN 'SCOPE_CHANGED'; END IF;
 RETURN automation_before_transfer_reason(eid);
END $$;

ALTER FUNCTION ai_handoff_summary_context(uuid) RENAME TO ai_handoff_summary_before_transfer_context;
CREATE FUNCTION ai_handoff_summary_context(aid uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT ai_handoff_summary_before_transfer_context(a.id) FROM ai_customer_handoff_action a
 JOIN operational_conversation cv ON cv.id=a.conversation_id WHERE a.id=aid
$$;

ALTER FUNCTION ai_copilot_current(ai_campaign_simulation) RENAME TO ai_copilot_before_transfer_current;
CREATE FUNCTION ai_copilot_current(s ai_campaign_simulation) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM operational_conversation WHERE id=s.conversation_id) THEN RETURN false; END IF;
 RETURN ai_copilot_before_transfer_current(s);
END $$;
