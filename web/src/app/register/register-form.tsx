'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { apiSend, errorMessage } from '@/lib/api-client';

export function RegisterForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const slug = String(form.get('slug'));
    const email = String(form.get('email'));
    const password = String(form.get('password'));
    setPending(true);
    setError(null);
    try {
      await apiSend('POST', '/tenants', {
        tenant: { slug, name: form.get('name') },
        owner: { email, displayName: form.get('displayName'), password },
      });
      await apiSend('POST', '/auth/login', { tenantSlug: slug, email, password });
      router.replace('/dashboard');
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  return (
    <form className="stack" onSubmit={onSubmit}>
      <label>
        Organisation name
        <input name="name" required minLength={2} maxLength={100} />
      </label>
      <label>
        Tenant slug
        <input name="slug" required pattern="[a-z0-9][a-z0-9-]{1,38}[a-z0-9]" placeholder="my-company" />
      </label>
      <label>
        Your name
        <input name="displayName" required maxLength={100} />
      </label>
      <label>
        Email
        <input name="email" type="email" required autoComplete="username" />
      </label>
      <label>
        Password (min. 12 characters)
        <input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={pending}>
        {pending ? 'Creating…' : 'Create tenant'}
      </button>
    </form>
  );
}
