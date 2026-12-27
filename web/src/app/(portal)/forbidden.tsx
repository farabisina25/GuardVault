import type { Me, Permission } from '@/lib/types';

export function Forbidden({ me, permission }: { me: Me; permission: Permission }) {
  return (
    <div className="card">
      <h2>403 — Not allowed</h2>
      <p className="muted" style={{ margin: 0 }}>
        Your role <span className="badge role">{me.role}</span> does not include the <code>{permission}</code> permission.
      </p>
    </div>
  );
}
