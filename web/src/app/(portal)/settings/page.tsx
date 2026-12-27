import type { Metadata } from 'next';
import { apiGet, can, getMe } from '@/lib/api-server';
import { formatTime } from '@/lib/format';
import type { Tenant } from '@/lib/types';
import { Forbidden } from '../forbidden';
import { RenameTenantForm } from './rename-form';

export const metadata: Metadata = { title: 'Tenant settings' };

export default async function SettingsPage() {
  const me = await getMe();
  if (!can(me, 'tenant:read')) return <Forbidden me={me} permission="tenant:read" />;
  const tenant = await apiGet<Tenant>('/tenants/current');

  return (
    <>
      <h1>Tenant settings</h1>
      <p className="sub">Every change here is recorded in the audit trail.</p>
      <div className="card">
        <table>
          <tbody>
            <tr><th>Tenant ID</th><td className="mono">{tenant.id}</td></tr>
            <tr><th>Slug</th><td className="mono">{tenant.slug}</td></tr>
            <tr><th>Name</th><td>{tenant.name}</td></tr>
            <tr><th>Created</th><td className="mono">{formatTime(tenant.createdAt)}</td></tr>
            <tr><th>Updated</th><td className="mono">{formatTime(tenant.updatedAt)}</td></tr>
          </tbody>
        </table>
      </div>
      {can(me, 'tenant:update') ? (
        <RenameTenantForm current={tenant.name} />
      ) : (
        <p className="muted">Only owners can rename the tenant.</p>
      )}
    </>
  );
}
