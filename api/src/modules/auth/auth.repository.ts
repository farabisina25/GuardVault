import { db, sqlIsoTimestamp, type Queryable } from '../../db/index.js';
import type { RoleName } from '../../types.js';

export interface LoginCandidate {
  tenantId: string;
  tenantSlug: string;
  tenantName: string;
  userId: string | null;
  email: string | null;
  displayName: string | null;
  passwordHash: string | null;
  role: RoleName | null;
  status: 'active' | 'disabled' | null;
}

/** Returns the tenant even when the user doesn't exist, so failed logins can be audited per tenant. */
export async function findLoginCandidate(tenantSlug: string, email: string): Promise<LoginCandidate | null> {
  const { rows } = await db.query<LoginCandidate>(
    `SELECT t.id AS "tenantId", t.slug AS "tenantSlug", t.name AS "tenantName",
            u.id AS "userId", u.email, u.display_name AS "displayName",
            u.password_hash AS "passwordHash", r.name AS role, u.status
     FROM tenants t
     LEFT JOIN users u ON u.tenant_id = t.id AND u.email = $2
     LEFT JOIN roles r ON r.id = u.role_id
     WHERE t.slug = $1`,
    [tenantSlug, email],
  );
  return rows[0] ?? null;
}

export async function markLogin(q: Queryable, userId: string): Promise<void> {
  await q.query('UPDATE users SET last_login_at = now() WHERE id = $1', [userId]);
}

// ---------- sessions ----------

export async function insertSession(
  q: Queryable,
  s: { userId: string; tokenHash: string; ttlHours: number; ip: string | null; userAgent: string | null },
): Promise<{ id: string; expiresAt: string }> {
  const { rows } = await q.query<{ id: string; expiresAt: string }>(
    `INSERT INTO sessions (user_id, token_hash, ip, user_agent, expires_at)
     VALUES ($1, $2, $3::inet, $4, now() + make_interval(hours => $5))
     RETURNING id, ${sqlIsoTimestamp('expires_at')} AS "expiresAt"`,
    [s.userId, s.tokenHash, s.ip, s.userAgent, s.ttlHours],
  );
  return rows[0]!;
}

export interface SessionPrincipal {
  sessionId: string;
  userId: string;
  tenantId: string;
  email: string;
  role: RoleName;
}

export async function findActiveSession(tokenHash: string): Promise<SessionPrincipal | null> {
  const { rows } = await db.query<SessionPrincipal>(
    `SELECT s.id AS "sessionId", u.id AS "userId", u.tenant_id AS "tenantId", u.email, r.name AS role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     JOIN roles r ON r.id = u.role_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.status = 'active'`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function revokeSession(q: Queryable, sessionId: string): Promise<void> {
  await q.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [sessionId]);
}

// ---------- refresh tokens ----------

export async function insertRefreshToken(
  q: Queryable,
  t: { userId: string; familyId: string; tokenHash: string; ttlDays: number },
): Promise<string> {
  const { rows } = await q.query<{ id: string }>(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(days => $4))
     RETURNING id`,
    [t.userId, t.familyId, t.tokenHash, t.ttlDays],
  );
  return rows[0]!.id;
}

export interface LockedRefreshToken {
  id: string;
  familyId: string;
  userId: string;
  tenantId: string;
  email: string;
  role: RoleName;
  userStatus: 'active' | 'disabled';
  consumed: boolean;
  revoked: boolean;
  expired: boolean;
}

/** Row lock serialises concurrent refreshes of the same token (the loser sees `consumed`). */
export async function lockRefreshToken(q: Queryable, tokenHash: string): Promise<LockedRefreshToken | null> {
  const { rows } = await q.query<LockedRefreshToken>(
    `SELECT rt.id, rt.family_id AS "familyId", u.id AS "userId", u.tenant_id AS "tenantId", u.email,
            r.name AS role, u.status AS "userStatus",
            rt.consumed_at IS NOT NULL AS consumed,
            rt.revoked_at IS NOT NULL AS revoked,
            rt.expires_at <= now() AS expired
     FROM refresh_tokens rt
     JOIN users u ON u.id = rt.user_id
     JOIN roles r ON r.id = u.role_id
     WHERE rt.token_hash = $1
     FOR UPDATE OF rt`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function consumeRefreshToken(q: Queryable, id: string, replacedById: string): Promise<void> {
  await q.query('UPDATE refresh_tokens SET consumed_at = now(), replaced_by_id = $2 WHERE id = $1', [id, replacedById]);
}

export async function revokeTokenFamily(q: Queryable, familyId: string): Promise<number> {
  const { rowCount } = await q.query(
    'UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL',
    [familyId],
  );
  return rowCount;
}

/** Kills every credential of a user (used when the account is disabled). */
export async function revokeUserCredentials(q: Queryable, userId: string): Promise<void> {
  await q.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
  await q.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
}
