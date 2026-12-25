-- A customer reply is told to the one person who answers for the conversation: its human controller, else the lead's agent.
-- One open notice is enough until that person has seen it or a member of staff has answered.
ALTER TABLE notification_event
 ADD COLUMN customer_message_id uuid UNIQUE REFERENCES conversation_message(id),
 ADD COLUMN recipient_user_id uuid REFERENCES user_account(id);
CREATE INDEX notification_event_customer_reply ON notification_event(conversation_id,recipient_user_id,created_at DESC)
 WHERE event_type='CUSTOMER_REPLIED';

DO $$
DECLARE target text; expression text;
BEGIN
 FOREACH target IN ARRAY ARRAY['notification_event','notification_preference','notification_template','notification_email_preference'] LOOP
  SELECT pg_get_expr(conbin,conrelid) INTO expression FROM pg_constraint WHERE conrelid=target::regclass AND conname=target||'_event_type_check';
  EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',target,target||'_event_type_check');
  EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK ((%s) OR event_type=''CUSTOMER_REPLIED'')',target,target||'_event_type_check',expression);
 END LOOP;
 SELECT pg_get_expr(conbin,conrelid) INTO expression FROM pg_constraint
  WHERE conrelid='notification_event'::regclass AND conname='notification_event_source_shape';
 ALTER TABLE notification_event DROP CONSTRAINT notification_event_source_shape;
 EXECUTE format('ALTER TABLE notification_event ADD CONSTRAINT notification_event_source_shape CHECK (
  ((%s) AND customer_message_id IS NULL AND recipient_user_id IS NULL)
  OR (event_type=''CUSTOMER_REPLIED'' AND customer_message_id IS NOT NULL AND source_id=customer_message_id
   AND recipient_user_id IS NOT NULL AND branch_id IS NOT NULL AND campaign_id IS NOT NULL AND lead_id IS NOT NULL
   AND conversation_id IS NOT NULL AND operational_source_id IS NULL AND lead_attention_id IS NULL
   AND intake_receipt_id IS NULL AND assignment_history_id IS NULL AND follow_up_id IS NULL AND follow_up_due_id IS NULL
   AND payment_id IS NULL AND enrollment_id IS NULL AND conversation_attention_id IS NULL AND automation_execution_id IS NULL))',expression);
END $$;

ALTER DOMAIN staff_messaging_event DROP CONSTRAINT staff_messaging_event_check;
ALTER DOMAIN staff_messaging_event ADD CONSTRAINT staff_messaging_event_check CHECK(VALUE IN (
 'AI_HANDOFF_REQUESTED','AI_HANDOFF_SLA_EXCEEDED','LEAD_CREATED','LEAD_ASSIGNED','LEAD_REASSIGNED','FOLLOW_UP_DUE',
 'PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED','CONVERSATION_NEEDS_ATTENTION','AUTOMATION_NOTICE','LEAD_NEEDS_ATTENTION',
 'INBOUND_REVIEW_REQUIRED','INTEGRATION_ALERT','SYSTEM_ALERT','CUSTOMER_REPLIED'
));

-- Who answers now. The assistant, an ended conversation and an unowned lead have nobody to tell; those are the managers' queues.
CREATE FUNCTION customer_reply_recipient(cid uuid) RETURNS uuid LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
 SELECT u.id FROM operational_conversation cv JOIN lead l ON l.id=cv.lead_id
 JOIN user_account u ON u.id=CASE WHEN cv.controller_type='HUMAN' THEN cv.controller_user_id ELSE l.assigned_agent_id END
  AND u.active AND u.organization_id=l.organization_id AND (u.role='SUPER_ADMIN' OR u.branch_id=l.branch_id)
 WHERE cv.id=cid AND l.lifecycle='OPEN' AND cv.state IN ('HUMAN_ACTIVE','WAITING_FOR_HUMAN') AND cv.controller_type<>'AI'
$$;

CREATE FUNCTION guard_customer_reply_notification() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m record;
BEGIN
 SELECT cm.id,cm.conversation_id,cm.xmin AS inserted_xid,l.id AS lead_id,l.organization_id,l.branch_id,l.campaign_id INTO m
  FROM conversation_message cm JOIN operational_conversation cv ON cv.id=cm.conversation_id JOIN lead l ON l.id=cv.lead_id
  WHERE cm.id=NEW.customer_message_id AND cm.direction='INBOUND' AND cm.author_type='CUSTOMER';
 IF pg_trigger_depth()<2 OR m.id IS NULL OR NOT ai_row_inserted_here(m.inserted_xid)
  OR NEW.recipient_user_id IS DISTINCT FROM customer_reply_recipient(m.conversation_id)
  THEN RAISE EXCEPTION 'CUSTOMER_REPLY_NOTIFICATION_PROOF_REQUIRED'; END IF;
 NEW.source_id=m.id; NEW.organization_id=m.organization_id; NEW.branch_id=m.branch_id; NEW.campaign_id=m.campaign_id;
 NEW.lead_id=m.lead_id; NEW.conversation_id=m.conversation_id; NEW.created_at=clock_timestamp();
 RETURN NEW;
END $$;
CREATE TRIGGER notification_customer_reply_guard BEFORE INSERT ON notification_event
 FOR EACH ROW WHEN(NEW.event_type='CUSTOMER_REPLIED') EXECUTE FUNCTION guard_customer_reply_notification();

CREATE FUNCTION notify_customer_reply() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE recipient uuid; notice notification_event;
BEGIN
 recipient=customer_reply_recipient(NEW.conversation_id);
 IF recipient IS NULL THEN RETURN NEW; END IF;
 -- A lead created by this very message already has its own arrival and assignment notices.
 IF EXISTS(SELECT 1 FROM operational_conversation cv JOIN lead l ON l.id=cv.lead_id
  WHERE cv.id=NEW.conversation_id AND l.created_at=transaction_timestamp()) THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM notification_event e LEFT JOIN notification_state s ON s.event_id=e.id AND s.user_id=e.recipient_user_id
  WHERE e.event_type='CUSTOMER_REPLIED' AND e.conversation_id=NEW.conversation_id AND e.recipient_user_id=recipient
   AND NOT COALESCE(s.is_read,false) AND e.created_at>COALESCE((SELECT max(m.created_at) FROM conversation_message m
    WHERE m.conversation_id=NEW.conversation_id AND m.direction='OUTBOUND' AND m.author_type='HUMAN'),'-infinity')) THEN RETURN NEW; END IF;
 INSERT INTO notification_event(event_type,customer_message_id,recipient_user_id)
  VALUES('CUSTOMER_REPLIED',NEW.id,recipient) RETURNING * INTO notice;
 INSERT INTO audit_log(organization_id,branch_id,action,target_type,target_id,detail)
  VALUES(notice.organization_id,notice.branch_id,'IN_APP_NOTIFICATION_RECORDED','CONVERSATION',notice.conversation_id,
   jsonb_build_object('eventId',notice.id,'eventType',notice.event_type));
 RETURN NEW;
END $$;
CREATE TRIGGER customer_reply_notification AFTER INSERT ON conversation_message
 FOR EACH ROW WHEN(NEW.direction='INBOUND' AND NEW.author_type='CUSTOMER') EXECUTE FUNCTION notify_customer_reply();

-- E-mail and staff messages ask the same question, so a personal notice never reaches a colleague through another channel.
CREATE OR REPLACE FUNCTION notification_access(eid uuid,uid uuid) RETURNS boolean LANGUAGE sql STABLE
 SET search_path = pg_catalog, public AS $$
 SELECT EXISTS (
  SELECT 1 FROM notification_event e
  JOIN user_account u ON u.id=uid AND u.active AND u.organization_id=e.organization_id
  LEFT JOIN lead l ON l.id=e.lead_id AND (l.organization_id,l.branch_id,l.campaign_id)=(e.organization_id,e.branch_id,e.campaign_id)
  LEFT JOIN campaign c ON (c.id,c.branch_id,c.organization_id)=(l.campaign_id,l.branch_id,l.organization_id)
  LEFT JOIN operational_conversation cv ON cv.id=e.conversation_id AND cv.lead_id=l.id
  LEFT JOIN follow_up f ON f.id=e.follow_up_id AND f.lead_id=l.id
  WHERE e.id=eid AND (e.recipient_user_id IS NULL OR e.recipient_user_id=uid) AND NOT EXISTS(SELECT 1 FROM lead_transfer_payment_history h WHERE h.payment_id=e.payment_id) AND
   ((e.operational_source_id IS NOT NULL AND operational_notification_scope(e.operational_source_id)
     AND operational_notification_financial_scope(e.operational_source_id,u.role='SUPER_ADMIN')
     AND (u.role='SUPER_ADMIN' OR u.role='MANAGER' AND u.branch_id=e.branch_id))
    OR (e.operational_source_id IS NULL AND c.id IS NOT NULL AND (e.conversation_id IS NULL OR cv.id IS NOT NULL)
     AND (e.follow_up_id IS NULL OR f.id IS NOT NULL)
     AND (u.role='SUPER_ADMIN' OR u.branch_id=e.branch_id AND
      (u.role='MANAGER' OR u.role='AGENT' AND l.assigned_agent_id=u.id AND (e.follow_up_id IS NULL OR f.owner_user_id=u.id)))))
 )
$$;
