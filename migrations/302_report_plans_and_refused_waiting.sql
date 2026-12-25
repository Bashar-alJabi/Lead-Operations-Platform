-- Lists and reports plan each query for the values it was asked with (src/lead-query.ts). These three run once per lead inside
-- them and keep their own stored plan, so a report does not plan them again for every lead.
ALTER FUNCTION automation_review_pending(uuid,uuid,uuid) SET plan_cache_mode=auto;
ALTER FUNCTION ai_current_qualification_outcome(uuid) SET plan_cache_mode=auto;
ALTER FUNCTION lead_calculated_field_values(uuid,timestamptz,text[],timestamptz) SET plan_cache_mode=auto;

-- A customer who refused contact is not waiting for a reply. The waiting list asks whether the latest message was the refusal itself.
CREATE INDEX messaging_stop_request_message ON messaging_stop_request(message_id) WHERE message_id IS NOT NULL;
