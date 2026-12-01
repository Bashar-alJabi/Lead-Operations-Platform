ALTER TABLE user_account ADD COLUMN last_deactivated_at timestamptz;
UPDATE user_account SET last_deactivated_at=clock_timestamp() WHERE NOT active;

CREATE FUNCTION record_staff_dispatch_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.last_deactivated_at=CASE WHEN OLD.active AND NOT NEW.active THEN clock_timestamp() ELSE OLD.last_deactivated_at END;
 RETURN NEW;
END $$;
CREATE TRIGGER staff_dispatch_revocation BEFORE UPDATE OF active,last_deactivated_at ON user_account
 FOR EACH ROW EXECUTE FUNCTION record_staff_dispatch_revocation();
