import { db, pgErrorCode, PG_UNIQUE_VIOLATION } from '../../db/index.js';
import { conflict, notFound } from '../../lib/errors.js';
import { record, recordFor, type ActionContext, type RequestMeta } from '../audit/audit.service.js';
import { hashPassword } from '../auth/auth.service.js';
import { getRole } from '../roles/roles.service.js';
import * as usersRepo from '../users/users.repository.js';
import * as repo from './tenants.repository.js';
import type { RegisterTenantBody, Tenant } from './tenants.schemas.js';

/** Self-service signup: tenant + its first owner, atomically. */
export async function registerTenant(input: RegisterTenantBody, meta: RequestMeta) {
  const ownerRole = await getRole('owner');
  const passwordHash = await hashPassword(input.owner.password);
  try {
    return await db.transaction(async (tx) => {
      const tenant = await repo.insert(tx, input.tenant.slug, input.tenant.name);
      const ownerId = await usersRepo.insert(tx, {
        tenantId: tenant.id,
        email: input.owner.email,
        displayName: input.owner.displayName,
        passwordHash,
        roleId: ownerRole.id,
      });
      await record(tx, tenant.id, { type: 'user', id: ownerId, label: input.owner.email }, meta, {
        action: 'tenant.create',
        resourceType: 'tenant',
        resourceId: tenant.id,
        metadata: { slug: tenant.slug },
      });
      return { tenant, owner: (await usersRepo.findById(tx, tenant.id, ownerId))! };
    });
  } catch (err) {
    if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw conflict(`Tenant slug "${input.tenant.slug}" is already taken`);
    throw err;
  }
}

/** A caller can only ever see its own tenant; any other id is a 404. */
export async function getTenant(callerTenantId: string, id: string): Promise<Tenant> {
  const tenant = id === callerTenantId ? await repo.findById(db, id) : null;
  if (!tenant) throw notFound('Tenant not found');
  return tenant;
}

export async function renameTenant(ctx: ActionContext, name: string): Promise<Tenant> {
  return db.transaction(async (tx) => {
    const before = await repo.lockById(tx, ctx.auth.tenantId);
    if (!before) throw notFound('Tenant not found');
    const after = await repo.updateName(tx, ctx.auth.tenantId, name);
    await recordFor(tx, ctx, {
      action: 'tenant.update',
      resourceType: 'tenant',
      resourceId: after.id,
      metadata: { changes: { name: { from: before.name, to: after.name } } },
    });
    return after;
  });
}
