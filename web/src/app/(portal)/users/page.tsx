import type { Metadata } from 'next';
import { apiGet, can, getMe } from '@/lib/api-server';
import type { User } from '@/lib/types';
import { Forbidden } from '../forbidden';
import { UsersPanel } from './users-panel';

export const metadata: Metadata = { title: 'Users' };

export default async function UsersPage() {
  const me = await getMe();
  if (!can(me, 'user:read')) return <Forbidden me={me} permission="user:read" />;
  const { data } = await apiGet<{ data: User[] }>('/users');

  return (
    <>
      <h1>Users</h1>
      <p className="sub">Members of {me.tenant.name}. Disabling a user revokes all of their sessions and refresh tokens.</p>
      <UsersPanel users={data} canWrite={can(me, 'user:write')} myId={me.user?.id ?? null} myRole={me.role} />
    </>
  );
}
