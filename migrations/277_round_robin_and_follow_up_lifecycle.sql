-- Ordered by immutable user id. Removing a member does not reset the campaign's position.
CREATE TABLE campaign_round_robin (
 campaign_id uuid PRIMARY KEY REFERENCES campaign(id) ON DELETE CASCADE,
 last_agent_id uuid NOT NULL
);

-- A manager may deliberately hold or leave work unowned. Only inherit a NULL
-- produced by moving the former owner's work with the lead.
CREATE FUNCTION inherit_unassigned_follow_ups(lid uuid, agent uuid, actor uuid) RETURNS void
LANGUAGE sql AS $$
 WITH moved AS (
  UPDATE follow_up f SET owner_user_id=agent,version=version+1,updated_at=clock_timestamp()
  WHERE f.lead_id=lid AND f.status='OPEN' AND f.owner_user_id IS NULL
   AND EXISTS(SELECT 1 FROM lead WHERE id=lid AND assigned_agent_id=agent)
   AND (SELECT h.detail->>'from' IS NOT NULL AND h.detail->'to'='null'::jsonb
       AND h.detail->>'reason' IS DISTINCT FROM 'STAFF_DEACTIVATED'
     FROM follow_up_history h WHERE h.follow_up_id=f.id AND h.event_type='OWNER_CHANGED_BY_REASSIGNMENT'
     ORDER BY h.id DESC LIMIT 1)
  RETURNING f.id
 )
 INSERT INTO follow_up_history(follow_up_id,actor_user_id,event_type,detail)
 SELECT id,actor,'OWNER_CHANGED_BY_REASSIGNMENT',jsonb_build_object('from',NULL,'to',agent)
 FROM moved
$$;

CREATE FUNCTION inherit_follow_ups_on_assignment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM inherit_unassigned_follow_ups(NEW.lead_id,NEW.new_agent_id,NEW.actor_user_id);
 RETURN NEW;
END $$;
CREATE TRIGGER inherit_follow_ups_on_assignment AFTER INSERT ON assignment_history FOR EACH ROW
 WHEN (NEW.old_agent_id IS NULL AND NEW.new_agent_id IS NOT NULL AND NEW.old_branch_id=NEW.new_branch_id)
 EXECUTE FUNCTION inherit_follow_ups_on_assignment();

-- Serialize all creation paths, including automation, against archive.
CREATE FUNCTION guard_archived_follow_up() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='OPEN' AND (SELECT lifecycle FROM lead WHERE id=NEW.lead_id FOR SHARE)='ARCHIVED'
 THEN RAISE EXCEPTION 'LEAD_ARCHIVED'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER follow_up_archive_guard BEFORE INSERT OR UPDATE OF lead_id,status ON follow_up
 FOR EACH ROW EXECUTE FUNCTION guard_archived_follow_up();

-- This is a system cancellation. The lifecycle event records who archived the
-- lead. The ordinary task trigger cancels its due queue in this transaction.
CREATE FUNCTION cancel_archived_follow_ups(lid uuid) RETURNS void LANGUAGE sql AS $$
 WITH cancelled AS (
  UPDATE follow_up f SET status='CANCELLED',version=f.version+1,
   cancelled_at=clock_timestamp(),updated_at=clock_timestamp()
  FROM lead l WHERE l.id=lid AND f.lead_id=l.id AND f.status='OPEN' AND l.lifecycle='ARCHIVED'
  RETURNING f.id,l.organization_id,l.branch_id,l.version
 ), history AS (
  INSERT INTO follow_up_history(follow_up_id,event_type,detail)
  SELECT id,'CANCELLED',jsonb_build_object('reason','LEAD_ARCHIVED','leadVersion',version) FROM cancelled
 ), activity AS (
  INSERT INTO lead_activity(lead_id,event_type,detail)
  SELECT lid,'FOLLOW_UP_CANCELLED',jsonb_build_object('followUpId',id,'reason','LEAD_ARCHIVED') FROM cancelled
 )
 INSERT INTO audit_log(organization_id,branch_id,action,target_type,target_id,detail)
 SELECT organization_id,branch_id,'FOLLOW_UP_CANCELLED','FOLLOW_UP',id,
  jsonb_build_object('reason','LEAD_ARCHIVED','leadId',lid,'leadVersion',version) FROM cancelled
$$;
CREATE FUNCTION cancel_follow_ups_on_archive() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 PERFORM cancel_archived_follow_ups(NEW.id);
 RETURN NEW;
END $$;
CREATE TRIGGER cancel_follow_ups_on_archive AFTER UPDATE OF lifecycle ON lead FOR EACH ROW
 WHEN (OLD.lifecycle<>'ARCHIVED' AND NEW.lifecycle='ARCHIVED') EXECUTE FUNCTION cancel_follow_ups_on_archive();

-- An observation may already have reached an external outbox. Preserve
-- notification center history but withdraw delivery of cancelled archive work.
CREATE FUNCTION archived_follow_up_notice(eid uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
 SELECT EXISTS(
  SELECT 1 FROM notification_event e JOIN follow_up_history h ON h.follow_up_id=e.follow_up_id
  WHERE e.id=eid AND h.event_type='CANCELLED' AND h.detail->>'reason'='LEAD_ARCHIVED'
 )
$$;
ALTER FUNCTION notification_email_recipient_allowed(uuid,uuid) RENAME TO scoped_notification_email_recipient;
CREATE FUNCTION notification_email_recipient_allowed(eid uuid,uid uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE AS $$
BEGIN
 IF NOT scoped_notification_email_recipient(eid,uid) THEN RETURN false; END IF;
 RETURN NOT archived_follow_up_notice(eid);
END $$;
ALTER FUNCTION staff_messaging_recipient(uuid,uuid,text) RENAME TO scoped_staff_messaging_recipient;
CREATE FUNCTION staff_messaging_recipient(eid uuid,uid uuid,locale text)
 RETURNS TABLE(preference_version integer,destination_version integer) LANGUAGE sql STABLE AS $$
 SELECT * FROM scoped_staff_messaging_recipient(eid,uid,locale) WHERE NOT archived_follow_up_notice(eid)
$$;

-- Bring existing archived tasks and proven orphan transfers under the same rules.
SELECT cancel_archived_follow_ups(l.id) FROM lead l WHERE l.lifecycle='ARCHIVED'
 AND EXISTS(SELECT 1 FROM follow_up WHERE lead_id=l.id AND status='OPEN');
SELECT inherit_unassigned_follow_ups(l.id,l.assigned_agent_id,NULL) FROM lead l
 JOIN user_account u ON u.id=l.assigned_agent_id AND u.active AND u.role='AGENT'
  AND u.branch_id=l.branch_id AND u.organization_id=l.organization_id AND u.credential_state='READY'
 WHERE l.lifecycle<>'ARCHIVED'
  AND EXISTS(SELECT 1 FROM follow_up WHERE lead_id=l.id AND status='OPEN' AND owner_user_id IS NULL);
