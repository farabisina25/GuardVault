/**
 * Server-side API access for React Server Components. The session cookie never touches client JS:
 * RSCs forward it to the API over the internal network and render the result.
 */
import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import type { Me, Permission, Problem } from './types';

const API_URL = process.env.INTERNAL_API_URL ?? 'http://localhost:4000';

export class ApiError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.detail || problem.title);
  }
}

export async function apiGet<T>(path: string): Promise<T> {
  const session = (await cookies()).get('gv_session')?.value;
  if (!session) redirect('/login');

  const res = await fetch(`${API_URL}/api/v1${path}`, {
    headers: { cookie: `gv_session=${session}`, accept: 'application/json' },
    cache: 'no-store',
  });
  if (res.status === 401) redirect('/login');
  if (!res.ok) {
    const problem = (await res.json().catch(() => null)) as Problem | null;
    throw new ApiError(problem ?? { type: 'about:blank', title: res.statusText, status: res.status, detail: '' });
  }
  return (await res.json()) as T;
}

/** De-duplicated per request: layout and page can both call it for free. */
export const getMe = cache(() => apiGet<Me>('/auth/me'));

export const can = (me: Me, permission: Permission) => me.permissions.includes(permission);
