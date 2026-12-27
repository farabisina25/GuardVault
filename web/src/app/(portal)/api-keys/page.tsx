import type { Metadata } from 'next';
import { apiGet, can, getMe } from '@/lib/api-server';
import type { ApiKey } from '@/lib/types';
import { Forbidden } from '../forbidden';
import { ApiKeysPanel } from './api-keys-panel';

export const metadata: Metadata = { title: 'API keys' };

export default async function ApiKeysPage() {
  const me = await getMe();
  if (!can(me, 'apikey:read')) return <Forbidden me={me} permission="apikey:read" />;
  const { data } = await apiGet<{ data: ApiKey[] }>('/api-keys');

  return (
    <>
      <h1>API keys</h1>
      <p className="sub">
        Only a prefix and a SHA-256 hash are stored. Rotation keeps the old key valid for a grace period so clients can roll over.
      </p>
      <ApiKeysPanel keys={data} canWrite={can(me, 'apikey:write')} myRole={me.role} />
    </>
  );
}
