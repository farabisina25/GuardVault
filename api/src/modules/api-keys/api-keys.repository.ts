import { db, sqlIsoTimestamp, type Queryable } from '../../db/index.js';
import type { RoleName } from '../../types.js';
import type { ApiKey } from './api-keys.schemas.js';

const COLUMNS = `
  k.id, k.name, 'gv_' || k.prefix AS prefix, r.name AS role,
  CASE
    WHEN k.revoked_at IS NOT NULL                          THEN 'revoked'
    WHEN k.expires_at IS NOT NULL AND k.expires_at <= now() THEN 'expired'
    WHEN k.replaced_by_id IS NOT NULL                      THEN 'rotating'
    ELSE 'active'
  END AS status,
  k.created_by AS "createdBy", k.replaced_by_id AS "replacedById",
  ${sqlIsoTimestamp('k.expires_at')} AS "expiresAt", ${sqlIsoTimestamp('k.revoked_at')} AS "revokedAt",
  ${sqlIsoTimestamp('k.last_used_at')} AS "lastUsedAt", ${sqlIsoTimestamp('k.created_at')} AS "createdAt"`;

export async function listByTenant(tenantId: string): Promise<ApiKey[]> {
  const { rows } = await db.query<ApiKey>(
    `SELECT ${COLUMNS} FROM api_keys k JOIN roles r ON r.id = k.role_id
     WHERE k.tenant_id = $1
     ORDER BY k.created_at DESC, k.id DESC
     LIMIT 500`,
    [tenantId],
  );
  return rows;
}

export async function findById(q: Queryable, tenantId: string, id: string): Promise<ApiKey | null> {
  const { rows } = await q.query<ApiKey>(
    `SELECT ${COLUMNS} FROM api_keys k JOIN roles r ON r.id = k.role_id
     WHERE k.tenant_id = $1 AND k.id = $2`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}

export interface LockedApiKey {
  id: string;
  name: string;
  roleId: number;
  role: RoleName;
  revoked: boolean;
  expired: boolean;
  rotated: boolean;
}

/** SELECT … FOR UPDATE: concurrent rotate/revoke of the same key are serialised on this row. */
export async function lockById(q: Queryable, tenantId: string, id: string): Promise<LockedApiKey | null> {
  const { rows } = await q.query<LockedApiKey>(
    `SELECT k.id, k.name, k.role_id AS "roleId", r.name AS role,
            k.revoked_at IS NOT NULL                                  AS revoked,
            coalesce(k.expires_at <= now(), false)                    AS expired,
            k.replaced_by_id IS NOT NULL                              AS rotated
     FROM api_keys k JOIN roles r ON r.id = k.role_id
     WHERE k.tenant_id = $1 AND k.id = $2
     FOR UPDATE OF k`,
    [tenantId, id],
  );
  return rows[0] ?? null;
}

export async function insert(
  q: Queryable,
  k: {
    tenantId: string;
    name: string;
    prefix: string;
    keyHash: string;
    roleId: number;
    createdBy: string | null;
    expiresInDays: number | null;
  },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO api_keys (tenant_id, name, prefix, key_hash, role_id, created_by, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7::int))
     RETURNING id`,
    [k.tenantId, k.name, k.prefix, k.keyHash, k.roleId, k.createdBy, k.expiresInDays],
  );
  return rows[0]!.id;
}

/** The old key keeps working until min(current expiry, now + grace) so clients can roll over. */
export async function markRotated(q: Queryable, id: string, replacedById: string, graceHours: number) {
  await q.query(
    `UPDATE api_keys
     SET replaced_by_id = $2,
         expires_at = LEAST(coalesce(expires_at, 'infinity'::timestamptz), now() + make_interval(hours => $3))
     WHERE id = $1`,
    [id, replacedById, graceHours],
  );
}

export async function revoke(q: Queryable, id: string): Promise<void> {
  await q.query('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);
}

export interface ApiKeyPrincipal {
  id: string;
  tenantId: string;
  prefix: string;
  keyHash: string;
  role: RoleName;
}

export async function findActiveByPrefix(prefix: string): Promise<ApiKeyPrincipal | null> {
  const { rows } = await db.query<ApiKeyPrincipal>(
    `SELECT k.id, k.tenant_id AS "tenantId", k.prefix, k.key_hash AS "keyHash", r.name AS role
     FROM api_keys k JOIN roles r ON r.id = k.role_id
     WHERE k.prefix = $1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at > now())`,
    [prefix],
  );
  return rows[0] ?? null;
}

/** Throttled to one write per minute per key to avoid a write on every authenticated request. */
export async function touchLastUsed(id: string): Promise<void> {
  await db.query(
    `UPDATE api_keys SET last_used_at = now()
     WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < now() - interval '1 minute')`,
    [id],
  );
}
