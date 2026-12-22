CREATE FUNCTION ai_template_disclosure_valid(cid uuid,body text,initial boolean) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT COALESCE((NOT initial AND disclosure->>'mode'='FIRST_AI_MESSAGE')
   OR length(disclosure->>'text')>0 AND strpos(body,disclosure->>'text')>0,false)
 FROM campaign c LEFT JOIN ai_behavior_policy cp ON cp.scope='CAMPAIGN' AND cp.resource_id=c.id
 LEFT JOIN ai_behavior_policy bp ON bp.scope='BRANCH' AND bp.resource_id=c.branch_id
 CROSS JOIN LATERAL (SELECT COALESCE(NULLIF(cp.definition->'disclosure','null'),bp.definition->'disclosure') AS disclosure) d
 WHERE c.id=cid
$$;

CREATE FUNCTION guard_ai_followup_disclosure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.approval IS NOT NULL AND NOT ai_template_disclosure_valid(NEW.campaign_id,
  ai_initial_render_template(NEW.approval->'template'->'components',NEW.definition),false)
 THEN RAISE EXCEPTION 'AI_FOLLOWUP_TEMPLATE_DISCLOSURE_REQUIRED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER validate_ai_followup_disclosure BEFORE INSERT OR UPDATE ON ai_followup_message_policy
 FOR EACH ROW EXECUTE FUNCTION guard_ai_followup_disclosure();

ALTER FUNCTION ai_followup_message_context(uuid) RENAME TO ai_followup_template_context;
CREATE FUNCTION ai_followup_message_context(cid uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN ctx IS NOT NULL AND NOT ai_template_disclosure_valid(cid,ctx->>'body',false)
  THEN ctx||jsonb_build_object('ready',false,'reason','AI_FOLLOWUP_TEMPLATE_DISCLOSURE_REQUIRED') ELSE ctx END
 FROM (SELECT ai_followup_template_context(cid) AS ctx) template
$$;
ALTER FUNCTION ai_followup_before_automation_stop_reason(ai_followup_schedule) RENAME TO ai_followup_base_stop_reason;
CREATE FUNCTION ai_followup_before_automation_stop_reason(s ai_followup_schedule) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT COALESCE(ai_followup_base_stop_reason(s),ai_followup_message_context(s.campaign_id)->>'reason')
$$;

-- Delays are elapsed time. Window openings are local wall time, including overnight windows.
-- Only search by actual instants near an offset change (missing or repeated local minutes).
CREATE FUNCTION messaging_next_open(zone text,win jsonb,instant timestamptz) RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE local_now timestamp:=instant AT TIME ZONE zone; opens time:=(win->>'start')::time;
 closes time:=(win->>'end')::time; candidate timestamptz;
BEGIN
 IF opens IS NULL OR closes IS NULL OR (CASE WHEN opens<closes THEN local_now::time>=opens AND local_now::time<closes
   ELSE local_now::time>=opens OR local_now::time<closes END) THEN RETURN instant; END IF;
 candidate=((local_now::date+CASE WHEN local_now::time<opens THEN 0 ELSE 1 END)+opens) AT TIME ZONE zone;
 IF candidate>instant AND (candidate AT TIME ZONE zone) - (candidate AT TIME ZONE 'UTC')=local_now-(instant AT TIME ZONE 'UTC')
  AND (candidate AT TIME ZONE zone)::time=opens THEN RETURN candidate; END IF;
 SELECT t INTO candidate FROM generate_series(date_trunc('minute',instant)+interval '1 minute',instant+interval '3 days',interval '1 minute') t
 WHERE CASE WHEN opens<closes THEN (t AT TIME ZONE zone)::time>=opens AND (t AT TIME ZONE zone)::time<closes
   ELSE (t AT TIME ZONE zone)::time>=opens OR (t AT TIME ZONE zone)::time<closes END LIMIT 1;
 RETURN candidate;
END $$;
CREATE FUNCTION campaign_messaging_open(cid uuid,instant timestamptz) RETURNS timestamptz LANGUAGE sql STABLE AS $$
 SELECT messaging_next_open(COALESCE(c.follow_up_timezone,b.timezone),
   COALESCE(NULLIF(c.messaging_policy->'sendingWindow','null'),b.messaging_window),instant)
 FROM campaign c JOIN branch b ON b.id=c.branch_id WHERE c.id=cid
$$;
CREATE FUNCTION align_followup_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.state='WAITING' THEN NEW.due_at=campaign_messaging_open(NEW.campaign_id,NEW.due_at); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER schedule_followup_window BEFORE INSERT ON ai_followup_schedule FOR EACH ROW EXECUTE FUNCTION align_followup_window();
