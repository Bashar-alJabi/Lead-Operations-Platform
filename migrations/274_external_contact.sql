CREATE TABLE organization_external_contact_policy (
  organization_id uuid PRIMARY KEY REFERENCES organization(id),
  whatsapp_allowed boolean NOT NULL DEFAULT false,
  phone_allowed boolean NOT NULL DEFAULT false,
  version integer NOT NULL CHECK (version>0),
  updated_by uuid NOT NULL REFERENCES user_account(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE external_contact_attempt (
  id uuid PRIMARY KEY,
  lead_id uuid NOT NULL REFERENCES lead(id),
  conversation_id uuid NOT NULL REFERENCES conversation(id),
  channel text NOT NULL CHECK (channel IN ('WHATSAPP','PHONE')),
  started_by uuid NOT NULL REFERENCES user_account(id),
  started_at timestamptz NOT NULL DEFAULT now(),
  phone_consent_source text CHECK (char_length(phone_consent_source) BETWEEN 3 AND 500),
  completed_by uuid REFERENCES user_account(id),
  completed_at timestamptz,
  outcome text CHECK (outcome IN ('REACHED','NO_REPLY','CALLBACK','NOT_CONTACTED')),
  note text CHECK (char_length(note) <= 1000),
  CHECK ((channel='PHONE') = (phone_consent_source IS NOT NULL)),
  CHECK (num_nonnulls(completed_by,completed_at,outcome) IN (0,3))
);

CREATE UNIQUE INDEX external_contact_one_open_lead ON external_contact_attempt(lead_id) WHERE completed_at IS NULL;
CREATE INDEX external_contact_conversation ON external_contact_attempt(conversation_id,started_at DESC);

CREATE FUNCTION guard_external_contact_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE scope_lead_id uuid;
BEGIN
  IF TG_TABLE_NAME='lead' THEN
    IF (NEW.branch_id,NEW.campaign_id) IS NOT DISTINCT FROM (OLD.branch_id,OLD.campaign_id) THEN RETURN NEW; END IF;
    scope_lead_id=OLD.id;
  ELSE
    IF NEW.controller_type<>'AI' AND NEW.state<>'CLOSED' AND NEW.archived_transfer_version IS NULL THEN RETURN NEW; END IF;
    scope_lead_id=OLD.lead_id;
  END IF;
  IF EXISTS(SELECT 1 FROM external_contact_attempt a WHERE a.lead_id=scope_lead_id AND a.completed_at IS NULL) THEN
    RAISE EXCEPTION 'EXTERNAL_CONTACT_OUTCOME_REQUIRED';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER external_contact_lead_scope BEFORE UPDATE OF branch_id,campaign_id ON lead
FOR EACH ROW EXECUTE FUNCTION guard_external_contact_scope();
CREATE TRIGGER external_contact_conversation_scope BEFORE UPDATE OF controller_type,state,archived_transfer_version ON conversation
FOR EACH ROW EXECUTE FUNCTION guard_external_contact_scope();
