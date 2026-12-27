-- 003: Append-only, hash-chained audit log.
--  * UPDATE / DELETE / TRUNCATE are rejected by triggers (the app role should additionally only be
--    granted INSERT, SELECT on this table in production).
--  * Each tenant has its own hash chain: hash = sha256(prev_hash | canonical fields). Any edit made by
--    bypassing the triggers (e.g. superuser) breaks the chain and is detected by /audit-logs/verify.

CREATE TABLE audit_logs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  chain_seq     bigint NOT NULL,
  actor_type    text NOT NULL CHECK (actor_type IN ('user', 'api_key', 'system', 'anonymous')),
  actor_id      uuid,
  -- Snapshot of the actor's identity at event time (an audit fact, not a derived attribute:
  -- the user's email may change later, the log must not).
  actor_label   text,
  action        text NOT NULL CHECK (action ~ '^[a-z_]+(\.[a-z_]+)+$'),
  resource_type text,
  resource_id   text,
  outcome       text NOT NULL CHECK (outcome IN ('success', 'failure', 'denied')),
  ip            inet,
  user_agent    text,
  request_id    text,
  metadata      jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash     text,
  hash          text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (tenant_id, chain_seq)
);

-- Keyset pagination index: matches ORDER BY created_at DESC, id DESC within a tenant.
CREATE INDEX audit_logs_tenant_keyset_idx ON audit_logs (tenant_id, created_at DESC, id DESC);
CREATE INDEX audit_logs_tenant_action_idx ON audit_logs (tenant_id, action, created_at DESC);

CREATE FUNCTION audit_log_hash(
  p_prev_hash text, p_tenant_id uuid, p_chain_seq bigint, p_actor_type text, p_actor_id uuid,
  p_action text, p_resource_type text, p_resource_id text, p_outcome text, p_metadata jsonb,
  p_created_at timestamptz
) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT encode(sha256(convert_to(concat_ws('|',
    coalesce(p_prev_hash, 'GENESIS'),
    p_tenant_id::text,
    p_chain_seq::text,
    p_actor_type,
    coalesce(p_actor_id::text, ''),
    p_action,
    coalesce(p_resource_type, ''),
    coalesce(p_resource_id, ''),
    p_outcome,
    p_metadata::text,
    (extract(epoch FROM p_created_at) * 1000000)::bigint::text
  ), 'UTF8')), 'hex')
$$;

CREATE FUNCTION audit_logs_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_last_seq  bigint;
  v_last_hash text;
BEGIN
  -- Timestamps are assigned by the database, never by the caller (seed scripts may opt out).
  IF coalesce(current_setting('guardvault.allow_backdate', true), 'off') <> 'on' OR NEW.created_at IS NULL THEN
    NEW.created_at := clock_timestamp();
  END IF;

  -- Serialize appends per tenant so two concurrent inserts can't fork the chain.
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_logs:' || NEW.tenant_id::text, 0));

  SELECT chain_seq, hash INTO v_last_seq, v_last_hash
  FROM audit_logs
  WHERE tenant_id = NEW.tenant_id
  ORDER BY chain_seq DESC
  LIMIT 1;

  NEW.chain_seq := coalesce(v_last_seq, 0) + 1;
  NEW.prev_hash := v_last_hash;
  NEW.hash := audit_log_hash(NEW.prev_hash, NEW.tenant_id, NEW.chain_seq, NEW.actor_type, NEW.actor_id,
                             NEW.action, NEW.resource_type, NEW.resource_id, NEW.outcome, NEW.metadata,
                             NEW.created_at);
  RETURN NEW;
END
$$;

CREATE FUNCTION audit_logs_reject_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_logs_chain BEFORE INSERT ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_before_insert();

CREATE TRIGGER audit_logs_no_update_delete BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_reject_mutation();

CREATE TRIGGER audit_logs_no_truncate BEFORE TRUNCATE ON audit_logs
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_reject_mutation();
