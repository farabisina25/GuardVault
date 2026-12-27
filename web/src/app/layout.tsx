import type { Metadata } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'GuardVault', template: '%s · GuardVault' },
  description: 'Multi-tenant IAM, API key lifecycle and immutable audit trail',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Reading the per-request nonce opts every page into dynamic rendering. Statically prerendered
  // HTML would carry no nonce, and the strict CSP set in proxy.ts would then block its scripts.
  await headers().then((h) => h.get('x-nonce'));
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
