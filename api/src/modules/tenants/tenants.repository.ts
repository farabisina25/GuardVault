import { sqlIsoTimestamp, type Queryable } from '../../db/index.js';
import type { Tenant } from './tenants.schemas.js';

const COLUMNS = `id, slug, name, ${sqlIsoTimestamp('created_at')} AS "createdAt", ${sqlIsoTimestamp('updated_at')} AS "updatedAt"`;

export async function insert(q: Queryable, slug: string, name: string): Promise<Tenant> {
  const { rows } = await q.query<Tenant>(
    `INSERT INTO tenants (slug, name) VALUES ($1, $2) RETURNING ${COLUMNS}`,
    [slug, name],
  );
  return rows[0]!;
}

export async function findById(q: Queryable, id: string): Promise<Tenant | null> {
  const { rows } = await q.query<Tenant>(`SELECT ${COLUMNS} FROM tenants WHERE id = $1`, [id]);
  return rows[0] ?? null;
}

export async function lockById(q: Queryable, id: string): Promise<Tenant | null> {
  const { rows } = await q.query<Tenant>(`SELECT ${COLUMNS} FROM tenants WHERE id = $1 FOR UPDATE`, [id]);
  return rows[0] ?? null;
}

export async function updateName(q: Queryable, id: string, name: string): Promise<Tenant> {
  const { rows } = await q.query<Tenant>(
    `UPDATE tenants SET name = $2, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, name],
  );
  return rows[0]!;
}
