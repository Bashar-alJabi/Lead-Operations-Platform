-- Wrong sign-in attempts, so that the next one waits longer. Only digests of the address and the account are kept.
-- A row says nothing about whether the account exists, and it is removed one day after its last change.
CREATE TABLE sign_in_throttle (
 key bytea PRIMARY KEY CHECK(octet_length(key)=32),
 failures integer NOT NULL DEFAULT 0 CHECK(failures>=0),
 blocked_until timestamptz NOT NULL DEFAULT clock_timestamp(),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX sign_in_throttle_changed ON sign_in_throttle(changed_at);
