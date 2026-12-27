import { db, sqlIsoTimestamp, type Queryable } from '../../db/index.js';
import type { User } from './users.schemas.js';

const COLUMNS = `
  u.id, u.email, u.display_name AS "displayName", r.name AS role, u.status,
  ${sqlIsoTimestamp('u.last_login_at')} AS "lastLoginAt", ${sqlIsoTimestamp('u.created_at')} AS "createdAt"`;

export async function listByTenant(tenantId: string): Promise<User[]> {
  const { rows } = await db.query<User>(
    `SELECT ${COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id
     WHERE u.tenant_id = $1
     ORDER BY u.created_at, u.id
     LIMIT 500`,
    [tenantId],
  );
  return rows;
}

export async function findById(q: Queryable, tenantId: string, id: string): Promise<User | null> {
  const { rows } = await q.query<User>(
    `SELECT ${COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id
     WHERE u.tenant_id = $1 AND u.id = $2`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}

export async function insert(
  q: Queryable,
  u: { tenantId: string; email: string; displayName: string; passwordHash: string; roleId: number },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO users (tenant_id, email, display_name, password_hash, role_id)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [u.tenantId, u.email, u.displayName, u.passwordHash, u.roleId],
  );
  return rows[0]!.id;
}

/** Locks all active owners in a stable order (id) so concurrent role changes cannot deadlock. */
export async function lockActiveOwners(q: Queryable, tenantId: string): Promise<string[]> {
  const { rows } = await q.query<{ id: string }>(
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id
     WHERE u.tenant_id = $1 AND r.name = 'owner' AND u.status = 'active'
     ORDER BY u.id
     FOR UPDATE OF u`,
    [tenantId],
  );
  return rows.map((r) => r.id);
}

export async function lockById(q: Queryable, tenantId: string, id: string): Promise<User | null> {
  const { rows } = await q.query<User>(
    `SELECT ${COLUMNS} FROM users u JOIN roles r ON r.id = u.role_id
     WHERE u.tenant_id = $1 AND u.id = $2
     FOR UPDATE OF u`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}

/** Partial update: NULL parameters keep the current value. */
export async function update(
  q: Queryable,
  id: string,
  patch: { displayName?: string; roleId?: number; status?: string },
): Promise<void> {
  await q.query(
    `UPDATE users
     SET display_name = coalesce($2, display_name),
         role_id      = coalesce($3, role_id),
         status       = coalesce($4, status),
         updated_at   = now()
     WHERE id = $1`,
    [id, patch.displayName ?? null, patch.roleId ?? null, patch.status ?? null],
  );
}
