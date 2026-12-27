'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { apiSend, errorMessage } from '@/lib/api-client';
import { formatTime } from '@/lib/format';
import type { ApiKey, RoleName } from '@/lib/types';

const KEY_ROLES = ['admin', 'auditor', 'viewer'] as const;
const RANK: Record<RoleName, number> = { owner: 40, admin: 30, auditor: 20, viewer: 10 };

interface Props {
  keys: ApiKey[];
  canWrite: boolean;
  myRole: RoleName;
}

export function ApiKeysPanel({ keys, canWrite, myRole }: Props) {
  const router = useRouter();
  const [secret, setSecret] = useState<{ name: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const grantable = KEY_ROLES.filter((r) => RANK[r] <= RANK[myRole]);

  async function run(action: () => Promise<{ apiKey: ApiKey; secret: string } | undefined>) {
    setBusy(true);
    setError(null);
    try {
      const result = await action();
      if (result) setSecret({ name: result.apiKey.name, value: result.secret });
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
    const days = Number(form.get('expiresInDays'));
    void run(async () => {
      const result = await apiSend<{ apiKey: ApiKey; secret: string }>('POST', '/api-keys', {
        name: form.get('name'),
        role: form.get('role'),
        ...(days > 0 ? { expiresInDays: days } : {}),
      });
      formEl.reset();
      return result;
    });
  }

  return (
    <>
      {secret && (
        <div className="secret" role="status">
          <strong>Copy the key for “{secret.name}” now — it will not be shown again.</strong>
          <code>{secret.value}</code>
          <div className="row">
            <button className="small" onClick={() => navigator.clipboard.writeText(secret.value)}>Copy</button>
            <button className="secondary small" onClick={() => setSecret(null)}>I saved it</button>
          </div>
        </div>
      )}

      {canWrite && (
        <div className="card">
          <h2>Create key</h2>
          <form className="inline" onSubmit={onCreate}>
            <label>Name<input name="name" required maxLength={100} placeholder="ci-pipeline" /></label>
            <label>
              Role
              <select name="role" defaultValue="viewer">
                {grantable.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            <label>Expires in (days, optional)<input name="expiresInDays" type="number" min={1} max={365} /></label>
            <button type="submit" disabled={busy}>Create</button>
          </form>
        </div>
      )}

      {error && <div className="card error" role="alert">{error}</div>}

      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead>
            <tr><th>Name</th><th>Prefix</th><th>Role</th><th>Status</th><th>Expires</th><th>Last used</th><th>Created</th>{canWrite && <th />}</tr>
          </thead>
          <tbody>
            {keys.length === 0 && <tr><td colSpan={8} className="muted">No API keys yet.</td></tr>}
            {keys.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td className="mono">{k.prefix}</td>
                <td><span className="badge role">{k.role}</span></td>
                <td><span className={`badge ${k.status}`}>{k.status}</span></td>
                <td className="mono">{formatTime(k.expiresAt)}</td>
                <td className="mono">{formatTime(k.lastUsedAt)}</td>
                <td className="mono">{formatTime(k.createdAt)}</td>
                {canWrite && (
                  <td>
                    {k.status === 'active' && (
                      <div className="row">
                        <button
                          className="secondary small"
                          disabled={busy}
                          onClick={() => run(() => apiSend<{ apiKey: ApiKey; secret: string }>('POST', `/api-keys/${k.id}/rotate`))}
                        >
                          Rotate
                        </button>
                        <button className="danger small" disabled={busy} onClick={() => run(() => apiSend('DELETE', `/api-keys/${k.id}`))}>
                          Revoke
                        </button>
                      </div>
                    )}
                    {k.status === 'rotating' && (
                      <button className="danger small" disabled={busy} onClick={() => run(() => apiSend('DELETE', `/api-keys/${k.id}`))}>
                        Revoke now
                      </button>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
