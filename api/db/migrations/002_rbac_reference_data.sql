-- 002: RBAC reference data. Roles/permissions are part of the schema contract (code depends on them),
-- so they live in a migration rather than in a seed.

INSERT INTO roles (id, name, rank, description) VALUES
  (1, 'viewer',  10, 'Read-only access to tenant resources'),
  (2, 'auditor', 20, 'Read and export the audit trail'),
  (3, 'admin',   30, 'Manage users and API keys'),
  (4, 'owner',   40, 'Full control including tenant settings');

INSERT INTO permissions (id, code, description) VALUES
  (1, 'tenant:read',   'Read tenant profile'),
  (2, 'tenant:update', 'Update tenant profile'),
  (3, 'user:read',     'List and read users'),
  (4, 'user:write',    'Create, update and disable users'),
  (5, 'role:read',     'Read roles and permissions'),
  (6, 'apikey:read',   'List API key metadata'),
  (7, 'apikey:write',  'Create, rotate and revoke API keys'),
  (8, 'audit:read',    'Query audit logs, summaries and chain verification'),
  (9, 'audit:export',  'Stream audit log exports');

INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM roles r
JOIN permissions p ON
     r.name = 'owner'
  OR (r.name = 'admin'   AND p.code <> 'tenant:update')
  OR (r.name = 'auditor' AND p.code IN ('tenant:read', 'user:read', 'role:read', 'apikey:read', 'audit:read', 'audit:export'))
  OR (r.name = 'viewer'  AND p.code IN ('tenant:read', 'user:read', 'role:read', 'apikey:read'));
