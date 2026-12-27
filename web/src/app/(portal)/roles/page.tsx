import type { Metadata } from 'next';
import { apiGet, can, getMe } from '@/lib/api-server';
import type { Permission, Role } from '@/lib/types';
import { Forbidden } from '../forbidden';

export const metadata: Metadata = { title: 'Roles' };

export default async function RolesPage() {
  const me = await getMe();
  if (!can(me, 'role:read')) return <Forbidden me={me} permission="role:read" />;
  const { data: roles } = await apiGet<{ data: Role[] }>('/roles');
  const permissions = [...new Set(roles.flatMap((r) => r.permissions))].sort() as Permission[];

  return (
    <>
      <h1>Roles &amp; permissions</h1>
      <p className="sub">Fixed RBAC roles, ordered by rank. Nobody can grant a role above their own.</p>
      <div className="card" style={{ padding: 0 }}>
        <table className="matrix">
          <thead>
            <tr>
              <th>Permission</th>
              {roles.map((r) => <th key={r.name} style={{ textAlign: 'center' }}>{r.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {permissions.map((p) => (
              <tr key={p}>
                <td><code>{p}</code></td>
                {roles.map((r) =>
                  r.permissions.includes(p) ? <td key={r.name} className="yes">●</td> : <td key={r.name} className="no">○</td>,
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid stats">
        {roles.map((r) => (
          <div className="card" key={r.name}>
            <span className="badge role">{r.name}</span> <span className="muted">rank {r.rank}</span>
            <p style={{ marginBottom: 0 }}>{r.description}</p>
          </div>
        ))}
      </div>
    </>
  );
}
