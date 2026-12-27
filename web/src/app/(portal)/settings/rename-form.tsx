'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { apiSend, errorMessage } from '@/lib/api-client';

export function RenameTenantForm({ current }: { current: string }) {
  const router = useRouter();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get('name');
    setPending(true);
    try {
      await apiSend('PATCH', '/tenants/current', { name });
      setMessage({ ok: true, text: 'Saved' });
      router.refresh();
    } catch (err) {
      setMessage({ ok: false, text: errorMessage(err) });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="card">
      <h2>Rename tenant</h2>
      <form className="inline" onSubmit={onSubmit}>
        <label>
          Display name
          <input name="name" defaultValue={current} required minLength={2} maxLength={100} />
        </label>
        <button type="submit" disabled={pending}>Save</button>
        {message && <span className={message.ok ? 'success' : 'error'}>{message.text}</span>}
      </form>
    </div>
  );
}
