'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { apiSend, errorMessage } from '@/lib/api-client';
import { formatTime } from '@/lib/format';
import type { RoleName, User } from '@/lib/types';

const ROLES: RoleName[] = ['owner', 'admin', 'auditor', 'viewer'];
const RANK: Record<RoleName, number> = { owner: 40, admin: 30, auditor: 20, viewer: 10 };

interface Props {
  users: User[];
  canWrite: boolean;
  myId: string | null;
  myRole: RoleName;
}

export function UsersPanel({ users, canWrite, myId, myRole }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Mirrors the server rule for UX only; the API enforces it regardless.
  const grantable = ROLES.filter((r) => RANK[r] <= RANK[myRole]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    void run(async () => {
      await apiSend('POST', '/users', {
        email: form.get('email'),
        displayName: form.get('displayName'),
        password: form.get('password'),
        role: form.get('role'),
      });
      formEl.reset();
    });
  }

  return (
    <>
      {canWrite && (
        <div className="card">
          <h2>Invite user</h2>
          <form className="inline" onSubmit={onCreate}>
            <label>Email<input name="email" type="email" required /></label>
            <label>Name<input name="displayName" required maxLength={100} /></label>
            <label>Initial password<input name="password" type="password" required minLength={12} autoComplete="new-password" /></label>
            <label>
              Role
              <select name="role" defaultValue="viewer">
                {grantable.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <button type="submit" disabled={busy}>Create</button>
          </form>
        </div>
      )}

      {error && <div className="card error" role="alert">{error}</div>}

      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr><th>User</th><th>Role</th><th>Status</th><th>Last login</th><th>Created</th>{canWrite && <th />}</tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const editable = canWrite && u.id !== myId && RANK[u.role] <= RANK[myRole];
              return (
                <tr key={u.id}>
                  <td>
                    {u.displayName}
                    <div className="muted">{u.email}</div>
                  </td>
                  <td>
                    {editable && u.status === 'active' ? (
                      <select
                        value={u.role}
                        disabled={busy}
                        onChange={(e) => run(() => apiSend('PATCH', `/users/${u.id}`, { role: e.target.value }))}
                      >
                        {grantable.map((r) => <option key={r} value={r}>{r}</option>)}
                      </select>
                    ) : (
                      <span className="badge role">{u.role}</span>
                    )}
                  </td>
                  <td><span className={`badge ${u.status}`}>{u.status}</span></td>
                  <td className="mono">{formatTime(u.lastLoginAt)}</td>
                  <td className="mono">{formatTime(u.createdAt)}</td>
                  {canWrite && (
                    <td>
                      {editable &&
                        (u.status === 'active' ? (
                          <button className="danger small" disabled={busy} onClick={() => run(() => apiSend('DELETE', `/users/${u.id}`))}>
                            Disable
                          </button>
                        ) : (
                          <button className="secondary small" disabled={busy} onClick={() => run(() => apiSend('PATCH', `/users/${u.id}`, { status: 'active' }))}>
                            Re-enable
                          </button>
                        ))}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
