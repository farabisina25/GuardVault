/**
 * Role catalogue is reference data shipped by migration, so it is loaded once per process.
 * Permission checks are then O(1) set lookups with no per-request query.
 */
import type { Permission, RoleName } from '../../types.js';
import { listRolesWithPermissions, type RoleRow } from './roles.repository.js';

interface Catalog {
  roles: RoleRow[];
  byName: Map<RoleName, { id: number; rank: number; permissions: ReadonlySet<Permission> }>;
}

let catalog: Promise<Catalog> | undefined;

function load(): Promise<Catalog> {
  catalog ??= listRolesWithPermissions()
    .then((roles) => ({
      roles,
      byName: new Map(roles.map((r) => [r.name, { id: r.id, rank: r.rank, permissions: new Set(r.permissions) }])),
    }))
    .catch((err: unknown) => {
      catalog = undefined; // don't cache a failure (e.g. DB not ready yet)
      throw err;
    });
  return catalog;
}

export async function listRoles(): Promise<RoleRow[]> {
  return (await load()).roles;
}

export async function getRole(name: RoleName) {
  const role = (await load()).byName.get(name);
  if (!role) throw new Error(`Unknown role "${name}" (roles table out of sync with code)`);
  return role;
}

/** True if `actor` may grant/manage `target` (cannot act above your own rank). */
export async function canGrant(actor: RoleName, target: RoleName): Promise<boolean> {
  const [a, t] = await Promise.all([getRole(actor), getRole(target)]);
  return a.rank >= t.rank;
}
