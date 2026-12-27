/**
 * API key format: gv_<12 hex prefix>_<43 char base64url secret>  (256-bit secret)
 * Stored: prefix (unique, for O(1) lookup) + sha256(full key). The plaintext is returned once.
 */
import { randomBytes } from 'node:crypto';
import { env } from '../../config/env.js';
import { db } from '../../db/index.js';
import { randomToken, safeEqual, sha256 } from '../../lib/crypto.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import type { AuthContext } from '../../types.js';
import { recordFor, type ActionContext } from '../audit/audit.service.js';
import { canGrant, getRole } from '../roles/roles.service.js';
import * as repo from './api-keys.repository.js';
import type { ApiKey, CreateApiKeyBody } from './api-keys.schemas.js';

const KEY_PATTERN = /^gv_([a-f0-9]{12})_([A-Za-z0-9_-]{43})$/;

function generateKey() {
  const prefix = randomBytes(6).toString('hex');
  const secret = `gv_${prefix}_${randomToken(32)}`;
  return { prefix, secret, keyHash: sha256(secret) };
}

export async function authenticateKey(raw: string): Promise<AuthContext | null> {
  const candidate = raw.trim();
  const match = KEY_PATTERN.exec(candidate);
  if (!match) return null;
  const key = await repo.findActiveByPrefix(match[1]!);
  if (!key || !safeEqual(sha256(candidate), key.keyHash)) return null;

  repo.touchLastUsed(key.id).catch((err: unknown) => logger.warn({ err }, 'failed to update api key last_used_at'));
  const role = await getRole(key.role);
  return {
    method: 'api_key',
    tenantId: key.tenantId,
    userId: null,
    apiKeyId: key.id,
    sessionId: null,
    role: key.role,
    label: `gv_${key.prefix}`,
    permissions: role.permissions,
  };
}

export const listKeys = (tenantId: string) => repo.listByTenant(tenantId);

export async function getKey(tenantId: string, id: string): Promise<ApiKey> {
  const key = await repo.findById(db, tenantId, id);
  if (!key) throw notFound('API key not found');
  return key;
}

export async function createKey(ctx: ActionContext, input: CreateApiKeyBody) {
  if (!(await canGrant(ctx.auth.role, input.role))) throw forbidden('Cannot create a key with a role higher than your own');
  const role = await getRole(input.role);
  const { prefix, secret, keyHash } = generateKey();
  return db.transaction(async (tx) => {
    const id = await repo.insert(tx, {
      tenantId: ctx.auth.tenantId,
      name: input.name,
      prefix,
      keyHash,
      roleId: role.id,
      createdBy: ctx.auth.userId,
      expiresInDays: input.expiresInDays ?? null,
    });
    await recordFor(tx, ctx, {
      action: 'api_key.create',
      resourceType: 'api_key',
      resourceId: id,
      metadata: { name: input.name, role: input.role, prefix: `gv_${prefix}` },
    });
    return { apiKey: (await repo.findById(tx, ctx.auth.tenantId, id))!, secret };
  });
}

/**
 * Rotation under a row lock: of two concurrent rotations of the same key, the second one waits,
 * then sees `rotated = true` and gets 409 instead of minting a second successor.
 */
export async function rotateKey(ctx: ActionContext, id: string) {
  const { tenantId } = ctx.auth;
  return db.transaction(async (tx) => {
    const current = await repo.lockById(tx, tenantId, id);
    if (!current) throw notFound('API key not found');
    if (!(await canGrant(ctx.auth.role, current.role))) throw forbidden('Cannot rotate a key with a higher role');
    if (current.revoked || current.expired) throw conflict('API key is revoked or expired and cannot be rotated');
    if (current.rotated) throw conflict('API key has already been rotated');

    const { prefix, secret, keyHash } = generateKey();
    const newId = await repo.insert(tx, {
      tenantId,
      name: current.name,
      prefix,
      keyHash,
      roleId: current.roleId,
      createdBy: ctx.auth.userId,
      expiresInDays: null,
    });
    await repo.markRotated(tx, id, newId, env.API_KEY_ROTATION_GRACE_HOURS);
    await recordFor(tx, ctx, {
      action: 'api_key.rotate',
      resourceType: 'api_key',
      resourceId: id,
      metadata: { successorId: newId, successorPrefix: `gv_${prefix}`, graceHours: env.API_KEY_ROTATION_GRACE_HOURS },
    });
    return { apiKey: (await repo.findById(tx, tenantId, newId))!, secret };
  });
}

/** Idempotent: revoking an already revoked key is still 204. */
export async function revokeKey(ctx: ActionContext, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await repo.lockById(tx, ctx.auth.tenantId, id);
    if (!current) throw notFound('API key not found');
    if (!(await canGrant(ctx.auth.role, current.role))) throw forbidden('Cannot revoke a key with a higher role');
    if (current.revoked) return;
    await repo.revoke(tx, id);
    await recordFor(tx, ctx, { action: 'api_key.revoke', resourceType: 'api_key', resourceId: id });
  });
}
