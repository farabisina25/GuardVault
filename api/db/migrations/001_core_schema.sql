-- 001: Core multi-tenant IAM schema (3NF).
-- Notes:
--  * sessions / refresh_tokens deliberately have no tenant_id: it is derivable via user_id
--    (keeping it would be a transitive dependency). Lookups join users.
--  * (tenant_id, id) unique on users enables composite FKs that make cross-tenant references
--    impossible at the database level (e.g. an api key created_by a user of another tenant).

CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  name        text NOT NULL CHECK (char_length(name) BETWEEN 2 AND 100),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE roles (
  id          smallint PRIMARY KEY,
  name        text NOT NULL UNIQUE,
  rank        smallint NOT NULL UNIQUE,   -- higher = more privileged; used for "cannot grant above yourself"
  description text NOT NULL
);

CREATE TABLE permissions (
  id          smallint PRIMARY KEY,
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z_]+:[a-z_]+$'),
  description text NOT NULL
);

CREATE TABLE role_permissions (
  role_id       smallint NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id smallint NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email         text NOT NULL CHECK (email = lower(email) AND position('@' in email) > 1),
  display_name  text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 100),
  password_hash text NOT NULL,
  role_id       smallint NOT NULL REFERENCES roles(id),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  last_login_at timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email),
  UNIQUE (tenant_id, id)
);
CREATE INDEX users_tenant_created_idx ON users (tenant_id, created_at DESC);

-- Browser sessions for the Next.js portal. Only the SHA-256 of the cookie value is stored.
CREATE TABLE sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  ip           inet,
  user_agent   text,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_idx ON sessions (user_id) WHERE revoked_at IS NULL;

-- Refresh tokens for API clients. A "family" is one login lineage; rotation creates a child in the
-- same family. Presenting an already-consumed token revokes the whole family (reuse detection).
CREATE TABLE refresh_tokens (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  family_id      uuid NOT NULL,
  token_hash     text NOT NULL UNIQUE,
  replaced_by_id uuid REFERENCES refresh_tokens(id),
  expires_at     timestamptz NOT NULL,
  consumed_at    timestamptz,
  revoked_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id) WHERE revoked_at IS NULL;

-- API keys: "gv_<prefix>_<secret>". prefix is the public lookup id, key_hash = sha256(full key).
CREATE TABLE api_keys (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name           text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  prefix         text NOT NULL UNIQUE,
  key_hash       text NOT NULL,
  role_id        smallint NOT NULL REFERENCES roles(id),
  created_by     uuid,
  replaced_by_id uuid REFERENCES api_keys(id),
  expires_at     timestamptz,            -- set on rotation: old key keeps working during a grace period
  revoked_at     timestamptz,
  last_used_at   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);
CREATE INDEX api_keys_tenant_created_idx ON api_keys (tenant_id, created_at DESC);
