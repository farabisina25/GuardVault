/**
 * Protected shell. Rendered on the server: GET /auth/me with the forwarded session cookie is the
 * actual authentication check (redirects to /login on 401). Navigation is filtered by permission,
 * but every page and every API call re-checks — hiding a link is UX, not security.
 */
import type { ReactNode } from 'react';
import { can, getMe } from '@/lib/api-server';
import { LogoutButton } from './logout-button';
import { NavLink } from './nav-link';

export default async function PortalLayout({ children }: { children: ReactNode }) {
  const me = await getMe();

  return (
    <div className="shell">
      <aside className="sidebar">
        <div>
          <div className="brand">
            Guard<span>Vault</span>
          </div>
          <div className="tenant-chip">
            {me.tenant.name} · <code>{me.tenant.slug}</code>
          </div>
        </div>
        <nav className="nav">
          <NavLink href="/dashboard">Dashboard</NavLink>
          {can(me, 'audit:read') && <NavLink href="/audit-logs">Audit logs</NavLink>}
          {can(me, 'user:read') && <NavLink href="/users">Users</NavLink>}
          {can(me, 'apikey:read') && <NavLink href="/api-keys">API keys</NavLink>}
          {can(me, 'role:read') && <NavLink href="/roles">Roles</NavLink>}
          {can(me, 'tenant:read') && <NavLink href="/settings">Tenant settings</NavLink>}
        </nav>
        <div className="whoami">
          <div>{me.user?.displayName}</div>
          <div className="muted">{me.user?.email}</div>
          <div className="row" style={{ marginTop: 8 }}>
            <span className="badge role">{me.role}</span>
            <span className="spacer" />
            <LogoutButton />
          </div>
        </div>
      </aside>
      <main className="content">{children}</main>
    </div>
  );
}
