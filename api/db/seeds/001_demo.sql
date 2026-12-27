-- Demo data. All users share the password: GuardVault!2026  (argon2id hash below)
-- Idempotent: safe to run multiple times.

-- Seeds may write historical timestamps into the audit log (see audit_logs_before_insert).
SET LOCAL guardvault.allow_backdate = 'on';

INSERT INTO tenants (id, slug, name) VALUES
  ('11111111-1111-4111-8111-111111111111', 'acme',   'Acme Corp'),
  ('22222222-2222-4222-8222-222222222222', 'globex', 'Globex Inc')
ON CONFLICT (slug) DO NOTHING;

INSERT INTO users (id, tenant_id, email, display_name, password_hash, role_id)
SELECT v.id::uuid, v.tenant_id::uuid, v.email, v.display_name,
       '$argon2id$v=19$m=65536,t=3,p=4$CoaXada241UB85+CgsmCjw$THEgSinc3JjHXSi/efZopCbnc/IEPt/jKc9eMwcxofI',
       r.id
FROM (VALUES
  ('a0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'owner@acme.test',   'Olivia Owner',   'owner'),
  ('a0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'admin@acme.test',   'Adam Admin',     'admin'),
  ('a0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'auditor@acme.test', 'Aria Auditor',   'auditor'),
  ('a0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'viewer@acme.test',  'Victor Viewer',  'viewer'),
  ('b0000000-0000-4000-8000-000000000001', '22222222-2222-4222-8222-222222222222', 'owner@globex.test', 'Gloria Globex',  'owner')
) AS v(id, tenant_id, email, display_name, role_name)
JOIN roles r ON r.name = v.role_name
ON CONFLICT (tenant_id, email) DO NOTHING;

-- ~2000 historical events over the last 48h for "acme", plus a burst of failed logins from a single
-- IP five hours ago (shows up in /audit-logs/summary as an anomaly).
WITH actors AS (
  SELECT array_agg(id ORDER BY email) AS ids, array_agg(email ORDER BY email) AS emails
  FROM users WHERE tenant_id = '11111111-1111-4111-8111-111111111111'
),
catalog AS (
  SELECT ARRAY['auth.login', 'user.read', 'api_key.create', 'api_key.rotate', 'tenant.update', 'audit_log.export', 'user.update_role'] AS actions,
         ARRAY['session',    'user',      'api_key',        'api_key',        'tenant',        'audit_log',        'user']             AS resources
),
events AS (
  SELECT 'user'::text AS actor_type,
         a.ids[1 + g % cardinality(a.ids)] AS actor_id,
         a.emails[1 + g % cardinality(a.emails)] AS actor_label,
         c.actions[1 + g % 7] AS action,
         c.resources[1 + g % 7] AS resource_type,
         CASE WHEN random() < 0.05 THEN 'failure' ELSE 'success' END AS outcome,
         ('10.0.' || (g % 16) || '.' || (g % 200 + 1))::inet AS ip,
         now() - interval '48 hours' + g * interval '86 seconds' AS created_at
  FROM generate_series(1, 2000) AS g, actors a, catalog c
  UNION ALL
  SELECT 'anonymous', NULL, 'unknown@attacker.test', 'auth.login', 'session', 'failure',
         '203.0.113.66'::inet,
         now() - interval '5 hours' + g * interval '7 seconds'
  FROM generate_series(1, 150) AS g
)
INSERT INTO audit_logs (tenant_id, actor_type, actor_id, actor_label, action, resource_type, outcome, ip, user_agent, metadata, created_at)
SELECT '11111111-1111-4111-8111-111111111111', e.actor_type, e.actor_id, e.actor_label, e.action, e.resource_type,
       e.outcome, e.ip, 'seed/1.0', jsonb_build_object('seed', true), e.created_at
FROM events e
WHERE NOT EXISTS (SELECT 1 FROM audit_logs WHERE tenant_id = '11111111-1111-4111-8111-111111111111')
ORDER BY e.created_at;
