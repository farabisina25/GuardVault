import type { Metadata } from 'next';
import Link from 'next/link';
import { apiGet, can, getMe } from '@/lib/api-server';
import { formatTime } from '@/lib/format';
import type { AuditSummary } from '@/lib/types';

export const metadata: Metadata = { title: 'Dashboard' };

export default async function DashboardPage() {
  const me = await getMe();
  if (!can(me, 'audit:read')) {
    return (
      <>
        <h1>Welcome, {me.user?.displayName}</h1>
        <p className="sub">Your role ({me.role}) has read access to users, roles and API key metadata.</p>
      </>
    );
  }

  const summary = await apiGet<AuditSummary>('/audit-logs/summary?hours=24');
  const { totals } = summary;
  const peak = Math.max(1, ...summary.timeline.map((b) => b.total));

  return (
    <>
      <h1>Security overview</h1>
      <p className="sub">Last {summary.windowHours} hours · computed with CTEs and window functions in PostgreSQL.</p>

      <div className="grid stats" style={{ marginBottom: 18 }}>
        {[
          ['Events', totals.total],
          ['Success', totals.success],
          ['Failures', totals.failure],
          ['Denied', totals.denied],
          ['Actors', totals.distinctActors],
          ['Source IPs', totals.distinctIps],
        ].map(([label, value]) => (
          <div className="card stat" key={label} style={{ marginBottom: 0 }}>
            <div className="label">{label}</div>
            <div className="value">{value}</div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="row">
          <h2 style={{ margin: 0 }}>Hourly activity</h2>
          <span className="spacer" />
          <span className="muted">red = errors · outlined = anomaly (&gt; baseline + 3σ)</span>
        </div>
        <div className="timeline" aria-label="hourly event volume">
          {summary.timeline.map((b) => (
            <div
              key={b.bucket}
              className={`bar${b.isAnomaly ? ' anomaly' : ''}`}
              style={{ height: `${(b.total / peak) * 100}%` }}
              title={`${formatTime(b.bucket)} — ${b.total} events, ${b.errors} errors (baseline ${b.baselineAvg})${b.topAction ? `, top: ${b.topAction}` : ''}`}
            >
              <div className="err" style={{ height: `${b.total ? (b.errors / b.total) * 100 : 0}%` }} />
            </div>
          ))}
        </div>
      </div>

      {summary.anomalies.length > 0 && (
        <div className="card">
          <h2>Anomalies</h2>
          <table>
            <thead>
              <tr><th>Hour (UTC)</th><th>Errors</th><th>Baseline avg</th><th>Top action</th><th /></tr>
            </thead>
            <tbody>
              {summary.anomalies.map((a) => (
                <tr key={a.bucket}>
                  <td className="mono">{formatTime(a.bucket)}</td>
                  <td><span className="badge failure">{a.errors}</span></td>
                  <td>{a.baselineAvg}</td>
                  <td><code>{a.topAction}</code></td>
                  <td>
                    <Link href={`/audit-logs?outcome=failure${a.topAction ? `&action=${a.topAction}` : ''}`}>Investigate →</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card">
        <h2>Most suspicious actors</h2>
        {summary.topActors.length === 0 ? (
          <p className="muted">No failed or denied events in this window.</p>
        ) : (
          <table>
            <thead>
              <tr><th>#</th><th>Actor</th><th>Type</th><th>Failures</th><th>Denied</th><th>Error rate</th><th>IPs</th><th>Last seen</th></tr>
            </thead>
            <tbody>
              {summary.topActors.map((a) => (
                <tr key={a.actorKey}>
                  <td>{a.rank}</td>
                  <td>
                    {a.actorLabel ?? '—'} <div className="muted mono">{a.actorKey}</div>
                  </td>
                  <td>{a.actorType}</td>
                  <td>{a.failures}</td>
                  <td>{a.denied}</td>
                  <td>{a.errorRatePct}%</td>
                  <td>{a.distinctIps}</td>
                  <td className="mono">{formatTime(a.lastSeenAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
