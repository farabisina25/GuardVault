import { db } from '../../db/index.js';
import type { Permission, RoleName } from '../../types.js';

export interface RoleRow {
  id: number;
  name: RoleName;
  rank: number;
  description: string;
  permissions: Permission[];
}

export async function listRolesWithPermissions(): Promise<RoleRow[]> {
  const { rows } = await db.query<RoleRow>(
    `SELECT r.id, r.name, r.rank, r.description,
            coalesce(array_agg(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL), '{}') AS permissions
     FROM roles r
     LEFT JOIN role_permissions rp ON rp.role_id = r.id
     LEFT JOIN permissions p ON p.id = rp.permission_id
     GROUP BY r.id
     ORDER BY r.rank DESC`,
  );
  return rows;
}
