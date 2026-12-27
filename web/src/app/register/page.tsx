import type { Metadata } from 'next';
import Link from 'next/link';
import { RegisterForm } from './register-form';

export const metadata: Metadata = { title: 'Create tenant' };

export default function RegisterPage() {
  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <h1>Create a tenant</h1>
        <p className="sub">You become its first owner.</p>
        <RegisterForm />
        <p className="muted" style={{ marginTop: 16, marginBottom: 0 }}>
          Already registered? <Link href="/login">Sign in</Link>
        </p>
      </div>
    </div>
  );
}
