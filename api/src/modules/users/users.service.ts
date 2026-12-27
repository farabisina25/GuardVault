import { db, pgErrorCode, PG_UNIQUE_VIOLATION } from '../../db/index.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { recordFor, type ActionContext } from '../audit/audit.service.js';
import { revokeUserCredentials } from '../auth/auth.repository.js';
import { hashPassword } from '../auth/auth.service.js';
import { canGrant, getRole } from '../roles/roles.service.js';
import * as repo from './users.repository.js';
import type { CreateUserBody, UpdateUserBody, User } from './users.schemas.js';

export const listUsers = (tenantId: string) => repo.listByTenant(tenantId);

export async function getUser(tenantId: string, id: string): Promise<User> {
  const user = await repo.findById(db, tenantId, id);
  // Users of other tenants are indistinguishable from non-existent ones.
  if (!user) throw notFound('User not found');
  return user;
}

export async function createUser(ctx: ActionContext, input: CreateUserBody): Promise<User> {
  if (!(await canGrant(ctx.auth.role, input.role))) throw forbidden('Cannot grant a role higher than your own');
  const role = await getRole(input.role);
  const passwordHash = await hashPassword(input.password);
  try {
    return await db.transaction(async (tx) => {
      const id = await repo.insert(tx, {
        tenantId: ctx.auth.tenantId,
        email: input.email,
        displayName: input.displayName,
        passwordHash,
        roleId: role.id,
      });
      await recordFor(tx, ctx, {
        action: 'user.create',
        resourceType: 'user',
        resourceId: id,
        metadata: { email: input.email, role: input.role },
      });
      return (await repo.findById(tx, ctx.auth.tenantId, id))!;
    });
  } catch (err) {
    if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw conflict('A user with this email already exists');
    throw err;
  }
}

/**
 * Role/status changes run under row locks: owners first (stable order), then the target.
 * This makes the "at least one active owner" invariant race-free.
 */
export async function updateUser(ctx: ActionContext, id: string, patch: UpdateUserBody): Promise<User> {
  const { tenantId, role: actorRole, userId: actorId } = ctx.auth;
  const touchesAccess = patch.role !== undefined || patch.status !== undefined;
  const newRoleId = patch.role ? (await getRole(patch.role)).id : undefined;
  if (patch.role && !(await canGrant(actorRole, patch.role))) throw forbidden('Cannot grant a role higher than your own');

  return db.transaction(async (tx) => {
    const activeOwners = touchesAccess ? await repo.lockActiveOwners(tx, tenantId) : [];
    const target = await repo.lockById(tx, tenantId, id);
    if (!target) throw notFound('User not found');
    if (!(await canGrant(actorRole, target.role))) throw forbidden('Cannot modify a user with a higher role');

    if (id === actorId && touchesAccess && (patch.status === 'disabled' || (patch.role && patch.role !== target.role))) {
      throw conflict('You cannot change your own role or disable your own account');
    }
    const removesOwner =
      target.role === 'owner' &&
      target.status === 'active' &&
      ((patch.role !== undefined && patch.role !== 'owner') || patch.status === 'disabled');
    if (removesOwner && activeOwners.length <= 1) throw conflict('A tenant must keep at least one active owner');

    await repo.update(tx, id, { displayName: patch.displayName, roleId: newRoleId, status: patch.status });
    if (patch.status === 'disabled' && target.status !== 'disabled') await revokeUserCredentials(tx, id);

    const changes = Object.fromEntries(
      (['displayName', 'role', 'status'] as const)
        .filter((k) => patch[k] !== undefined && patch[k] !== target[k])
        .map((k) => [k, { from: target[k], to: patch[k] }]),
    );
    await recordFor(tx, ctx, { action: 'user.update', resourceType: 'user', resourceId: id, metadata: { changes } });
    return (await repo.findById(tx, tenantId, id))!;
  });
}
