ALTER TABLE campaign ADD COLUMN payment_workflow text NOT NULL DEFAULT 'NONE'
 CHECK(payment_workflow IN ('NONE','TEST','LIVE'));

CREATE FUNCTION campaign_accepts_payment_mode(cid uuid, mode text) RETURNS boolean LANGUAGE sql STABLE
 SET search_path = pg_catalog, public AS $$
 SELECT EXISTS(SELECT 1 FROM campaign WHERE id=cid AND payment_workflow IN ('NONE',mode))
$$;

CREATE FUNCTION guard_campaign_payment_mode() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog, public AS $$
DECLARE scope uuid;
BEGIN
 SELECT campaign_id INTO scope FROM lead WHERE id=NEW.lead_id;
 PERFORM id FROM campaign WHERE id=scope FOR SHARE;
 IF NOT campaign_accepts_payment_mode(scope,NEW.mode) THEN RAISE EXCEPTION 'PAYMENT_CAMPAIGN_MODE_MISMATCH'; END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER payment_link_campaign_mode BEFORE INSERT ON payment_link_intent
 FOR EACH ROW EXECUTE FUNCTION guard_campaign_payment_mode();
CREATE TRIGGER bank_request_campaign_mode BEFORE INSERT ON bank_transfer_request
 FOR EACH ROW EXECUTE FUNCTION guard_campaign_payment_mode();
