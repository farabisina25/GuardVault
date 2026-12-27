import type { Metadata } from 'next';
import Link from 'next/link';
import { LoginForm } from './login-form';

export const metadata: Metadata = { title: 'Sign in' };

export default function LoginPage() {
  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <div className="brand" style={{ marginBottom: 6 }}>
          Guard<span>Vault</span>
        </div>
        <p className="sub">Sign in to your tenant workspace.</p>
        <LoginForm />
        <p className="muted" style={{ marginTop: 16, marginBottom: 0 }}>
          New organisation? <Link href="/register">Create a tenant</Link>
        </p>
      </div>
    </div>
  );
}
