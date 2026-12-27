'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { apiSend, errorMessage } from '@/lib/api-client';

export function LoginForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      await apiSend('POST', '/auth/login', {
        tenantSlug: form.get('tenantSlug'),
        email: form.get('email'),
        password: form.get('password'),
      });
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
        Tenant
        <input name="tenantSlug" defaultValue="acme" autoComplete="organization" required />
      </label>
      <label>
        Email
        <input name="email" type="email" defaultValue="owner@acme.test" autoComplete="username" required />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" disabled={pending}>
        {pending ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="muted" style={{ margin: 0, fontSize: 12 }}>
        Demo: owner@ / admin@ / auditor@ / viewer@acme.test — password <code>GuardVault!2026</code>
      </p>
    </form>
  );
}
