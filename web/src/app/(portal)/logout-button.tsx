'use client';

import { useRouter } from 'next/navigation';
import { apiSend } from '@/lib/api-client';

export function LogoutButton() {
  const router = useRouter();
  async function logout() {
    await apiSend('POST', '/auth/logout').catch(() => undefined);
    router.replace('/login');
    router.refresh();
  }
  return (
    <button className="secondary small" onClick={logout}>
      Sign out
    </button>
  );
}
