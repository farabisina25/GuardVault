/**
 * Authentication flows:
 *  - Portal:  credentials -> opaque session cookie (+ CSRF token derived from the session id)
 *  - Clients: credentials -> short-lived JWT access token + rotating opaque refresh token
 * Refresh tokens rotate on every use. Re-presenting a consumed token means it was copied:
 * the whole family is revoked and the event is audited.
 */
import { randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { db } from '../../db/index.js';
import { hmac, randomToken, sha256 } from '../../lib/crypto.js';
import { unauthorized } from '../../lib/errors.js';
import { ROLE_NAMES, type AuthContext } from '../../types.js';
import { record, recordDetached, recordFor, type ActionContext, type RequestMeta } from '../audit/audit.service.js';
import { getRole } from '../roles/roles.service.js';
import * as tenantsRepo from '../tenants/tenants.repository.js';
import * as usersRepo from '../users/users.repository.js';
import * as repo from './auth.repository.js';
import type { LoginBody } from './auth.schemas.js';

export const SESSION_COOKIE = 'gv_session';
export const CSRF_COOKIE = 'gv_csrf';

// OWASP-recommended argon2id baseline (19 MiB, t=2, p=1).
const ARGON2_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export const hashPassword = (password: string) => argon2.hash(password, ARGON2_OPTIONS);

let dummyHash: Promise<string> | undefined;

/** Session-bound CSRF token: HMAC(secret, sessionId). Stateless, unforgeable without the secret. */
export const csrfTokenFor = (sessionId: string) => hmac(env.CSRF_SECRET, `csrf:${sessionId}`);

type VerifiedUser = repo.LoginCandidate & { userId: string; email: string; role: NonNullable<repo.LoginCandidate['role']> };

async function verifyCredentials(input: LoginBody, meta: RequestMeta, channel: string): Promise<VerifiedUser> {
  const candidate = await repo.findLoginCandidate(input.tenantSlug, input.email);
  // Always run argon2 so response time does not reveal whether the tenant/user exists.
  const hash = candidate?.passwordHash ?? (await (dummyHash ??= hashPassword(randomToken())));
  const passwordOk = await argon2.verify(hash, input.password).catch(() => false);

  if (candidate?.userId && candidate.role && candidate.email && passwordOk && candidate.status === 'active') {
    return candidate as VerifiedUser;
  }
  if (candidate) {
    recordDetached(
      candidate.tenantId,
      { type: candidate.userId ? 'user' : 'anonymous', id: candidate.userId, label: input.email },
      meta,
      {
        action: 'auth.login',
        outcome: 'failure',
        resourceType: 'session',
        metadata: { channel, reason: !candidate.userId || !passwordOk ? 'invalid_credentials' : 'user_disabled' },
      },
    );
  }
  throw unauthorized('Invalid credentials');
}

// ---------- portal sessions ----------

export async function login(input: LoginBody, meta: RequestMeta) {
  const user = await verifyCredentials(input, meta, 'session');
  const token = randomToken();
  const session = await db.transaction(async (tx) => {
    const created = await repo.insertSession(tx, {
      userId: user.userId,
      tokenHash: sha256(token),
      ttlHours: env.SESSION_TTL_HOURS,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    await repo.markLogin(tx, user.userId);
    await record(tx, user.tenantId, { type: 'user', id: user.userId, label: user.email }, meta, {
      action: 'auth.login',
      resourceType: 'session',
      resourceId: created.id,
      metadata: { channel: 'session' },
    });
    return created;
  });

  return {
    token,
    expiresAt: session.expiresAt,
    csrfToken: csrfTokenFor(session.id),
    user: { id: user.userId, email: user.email, displayName: user.displayName ?? user.email, role: user.role },
    tenant: { id: user.tenantId, slug: user.tenantSlug, name: user.tenantName },
  };
}

export async function resolveSession(rawToken: string): Promise<AuthContext | null> {
  const principal = await repo.findActiveSession(sha256(rawToken));
  if (!principal) return null;
  const role = await getRole(principal.role);
  return {
    method: 'session',
    tenantId: principal.tenantId,
    userId: principal.userId,
    apiKeyId: null,
    sessionId: principal.sessionId,
    role: principal.role,
    label: principal.email,
    permissions: role.permissions,
  };
}

/** Backs GET /auth/me — the portal's source of truth for "who am I and what may I do". */
export async function describePrincipal(auth: AuthContext) {
  const [tenant, user] = await Promise.all([
    tenantsRepo.findById(db, auth.tenantId),
    auth.userId ? usersRepo.findById(db, auth.tenantId, auth.userId) : null,
  ]);
  if (!tenant) throw unauthorized();
  return {
    authMethod: auth.method,
    role: auth.role,
    permissions: [...auth.permissions].sort(),
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name },
    user: user ? { id: user.id, email: user.email, displayName: user.displayName } : null,
    csrfToken: auth.sessionId ? csrfTokenFor(auth.sessionId) : null,
  };
}

export async function logout(ctx: ActionContext): Promise<void> {
  const sessionId = ctx.auth.sessionId;
  if (!sessionId) return;
  await db.transaction(async (tx) => {
    await repo.revokeSession(tx, sessionId);
    await recordFor(tx, ctx, { action: 'auth.logout', resourceType: 'session', resourceId: sessionId });
  });
}

// ---------- API client tokens ----------

const jwtKey = new TextEncoder().encode(env.JWT_SECRET);
const JWT_AUDIENCE = 'guardvault-api';

const AccessClaims = z.object({
  sub: z.uuid(),
  tid: z.uuid(),
  role: z.enum(ROLE_NAMES),
  email: z.string(),
  typ: z.literal('access'),
});

async function signAccessToken(user: { userId: string; tenantId: string; role: string; email: string }) {
  return new SignJWT({ tid: user.tenantId, role: user.role, email: user.email, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.userId)
    .setIssuer(env.JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setJti(randomUUID())
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(jwtKey);
}

export async function verifyAccessToken(token: string): Promise<AuthContext | null> {
  try {
    const { payload } = await jwtVerify(token, jwtKey, {
      issuer: env.JWT_ISSUER,
      audience: JWT_AUDIENCE,
      algorithms: ['HS256'],
    });
    const claims = AccessClaims.parse(payload);
    const role = await getRole(claims.role);
    return {
      method: 'access_token',
      tenantId: claims.tid,
      userId: claims.sub,
      apiKeyId: null,
      sessionId: null,
      role: claims.role,
      label: claims.email,
      permissions: role.permissions,
    };
  } catch {
    return null;
  }
}

async function tokenPair(user: { userId: string; tenantId: string; role: string; email: string }, refreshToken: string) {
  return {
    tokenType: 'Bearer' as const,
    accessToken: await signAccessToken(user),
    expiresIn: env.ACCESS_TOKEN_TTL_SECONDS,
    refreshToken,
  };
}

export async function issueTokens(input: LoginBody, meta: RequestMeta) {
  const user = await verifyCredentials(input, meta, 'token');
  const refreshToken = randomToken();
  const familyId = randomUUID();
  await db.transaction(async (tx) => {
    await repo.insertRefreshToken(tx, {
      userId: user.userId,
      familyId,
      tokenHash: sha256(refreshToken),
      ttlDays: env.REFRESH_TOKEN_TTL_DAYS,
    });
    await repo.markLogin(tx, user.userId);
    await record(tx, user.tenantId, { type: 'user', id: user.userId, label: user.email }, meta, {
      action: 'auth.token.issue',
      resourceType: 'token_family',
      resourceId: familyId,
    });
  });
  return tokenPair(user, refreshToken);
}

export async function refreshTokens(rawToken: string, meta: RequestMeta) {
  const nextToken = randomToken();
  // The transaction returns a verdict instead of throwing so that a family revocation
  // (reuse detection) is committed before we answer 401.
  const verdict = await db.transaction(async (tx) => {
    const current = await repo.lockRefreshToken(tx, sha256(rawToken));
    if (!current) return { kind: 'invalid' as const };
    const actor = { type: 'user' as const, id: current.userId, label: current.email };

    if (current.consumed && !current.revoked) {
      const revoked = await repo.revokeTokenFamily(tx, current.familyId);
      await record(tx, current.tenantId, actor, meta, {
        action: 'auth.refresh_token.reuse_detected',
        outcome: 'failure',
        resourceType: 'token_family',
        resourceId: current.familyId,
        metadata: { revokedTokens: revoked },
      });
      return { kind: 'reuse' as const };
    }
    if (current.revoked || current.expired || current.userStatus !== 'active') return { kind: 'invalid' as const };

    const nextId = await repo.insertRefreshToken(tx, {
      userId: current.userId,
      familyId: current.familyId,
      tokenHash: sha256(nextToken),
      ttlDays: env.REFRESH_TOKEN_TTL_DAYS,
    });
    await repo.consumeRefreshToken(tx, current.id, nextId);
    await record(tx, current.tenantId, actor, meta, {
      action: 'auth.token.refresh',
      resourceType: 'token_family',
      resourceId: current.familyId,
    });
    return { kind: 'ok' as const, user: current };
  });

  if (verdict.kind === 'reuse') {
    throw unauthorized('Refresh token reuse detected; the token family has been revoked');
  }
  if (verdict.kind === 'invalid') throw unauthorized('Invalid or expired refresh token');
  return tokenPair(verdict.user, nextToken);
}

/** RFC 7009 semantics: always succeeds, never reveals whether the token existed. */
export async function revokeRefreshToken(rawToken: string, meta: RequestMeta): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await repo.lockRefreshToken(tx, sha256(rawToken));
    if (!current || current.revoked) return;
    await repo.revokeTokenFamily(tx, current.familyId);
    await record(tx, current.tenantId, { type: 'user', id: current.userId, label: current.email }, meta, {
      action: 'auth.token.revoke',
      resourceType: 'token_family',
      resourceId: current.familyId,
    });
  });
}
