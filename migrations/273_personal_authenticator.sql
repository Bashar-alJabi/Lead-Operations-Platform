CREATE TABLE user_authenticator (
  user_id uuid PRIMARY KEY REFERENCES user_account(id) ON DELETE CASCADE,
  ciphertext bytea NOT NULL,
  nonce bytea NOT NULL,
  auth_tag bytea NOT NULL,
  key_version integer NOT NULL,
  setup_session_id uuid REFERENCES user_session(id),
  setup_expires_at timestamptz,
  confirmed_at timestamptz,
  last_step integer,
  CHECK ((confirmed_at IS NULL AND setup_expires_at IS NOT NULL AND last_step IS NULL)
    OR (confirmed_at IS NOT NULL AND setup_expires_at IS NULL AND setup_session_id IS NULL AND last_step IS NOT NULL))
);

CREATE TABLE user_authenticator_recovery (
  user_id uuid NOT NULL REFERENCES user_authenticator(user_id) ON DELETE CASCADE,
  code_hash bytea NOT NULL,
  used_at timestamptz,
  PRIMARY KEY (user_id,code_hash)
);

CREATE TABLE organization_authenticator_policy (
  organization_id uuid NOT NULL REFERENCES organization(id),
  role text NOT NULL CHECK (role IN ('SUPER_ADMIN','MANAGER','AGENT')),
  PRIMARY KEY (organization_id,role)
);

CREATE TABLE user_authenticator_setup_grant (
  user_id uuid PRIMARY KEY REFERENCES user_account(id) ON DELETE CASCADE,
  grant_hash bytea NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL
);
