ALTER TABLE campaign ADD COLUMN follow_up_timezone text
  CHECK (follow_up_timezone IS NULL OR length(follow_up_timezone) BETWEEN 1 AND 100);

CREATE FUNCTION validate_campaign_follow_up_timezone() RETURNS trigger LANGUAGE plpgsql
 SET search_path=pg_catalog,public AS $$
BEGIN
 IF NEW.follow_up_timezone IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM pg_timezone_names WHERE name=NEW.follow_up_timezone)
 THEN RAISE EXCEPTION 'INVALID_TIMEZONE'; END IF;
 RETURN NEW;
END $$;

CREATE TRIGGER campaign_follow_up_timezone_guard BEFORE INSERT OR UPDATE OF follow_up_timezone ON campaign
 FOR EACH ROW EXECUTE FUNCTION validate_campaign_follow_up_timezone();
