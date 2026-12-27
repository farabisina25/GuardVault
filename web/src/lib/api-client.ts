/**
 * Browser-side mutations. Requests go to the same origin (/api/v1 is rewritten to the API), the
 * HttpOnly session cookie rides along automatically, and the CSRF token is echoed from the
 * readable gv_csrf cookie into X-CSRF-Token (double submit).
 */
import type { Problem } from './types';

export class ProblemError extends Error {
  constructor(readonly problem: Problem) {
    super(problem.errors?.length ? problem.errors.map((e) => `${e.path}: ${e.message}`).join('\n') : problem.detail || problem.title);
  }
}

function csrfToken(): string {
  return document.cookie.split('; ').find((c) => c.startsWith('gv_csrf='))?.slice('gv_csrf='.length) ?? '';
}

export async function apiSend<T = unknown>(method: 'POST' | 'PATCH' | 'DELETE' | 'GET', path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      'X-CSRF-Token': csrfToken(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ProblemError((data as Problem | null) ?? { type: 'about:blank', title: res.statusText, status: res.status, detail: '' });
  }
  return data as T;
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : 'Unexpected error');
