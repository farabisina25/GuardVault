/**
 * Audit log explorer (RSC). Filters and the opaque cursor live in the URL, so every page is
 * linkable and rendered on the server; "Next page" simply carries page.nextCursor forward.
 */
import type { Metadata } from 'next';
import Link from 'next/link';
import { ApiError, apiGet, can, getMe } from '@/lib/api-server';
import { formatTime, shortHash } from '@/lib/format';
import type { AuditLogPage } from '@/lib/types';
import { Forbidden } from '../forbidden';
import { ExportButton } from './export-button';
import { VerifyChainButton } from './verify-button';

export const metadata: Metadata = { title: 'Audit logs' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const FILTER_KEYS = ['action', 'outcome', 'actorId', 'from', 'to'] as const;

/** Date inputs are UTC days; the API takes ISO-8601 instants ([from, to) range). */
function toApiFilters(sp: Record<string, string | undefined>) {
  const filters: Record<string, string> = {};
  if (sp.action) filters.action = sp.action;
  if (sp.outcome) filters.outcome = sp.outcome;
  if (sp.actorId) filters.actorId = sp.actorId;
  if (sp.from) filters.from = `${sp.from}T00:00:00Z`;
  if (sp.to) filters.to = new Date(Date.parse(`${sp.to}T00:00:00Z`) + 86_400_000).toISOString();
  return filters;
}

export default async function AuditLogsPage({ searchParams }: { searchParams: SearchParams }) {
  const me = await getMe();
  if (!can(me, 'audit:read')) return <Forbidden me={me} permission="audit:read" />;

  const raw = await searchParams;
  const sp = Object.fromEntries(
    [...FILTER_KEYS, 'cursor'].map((k) => [k, typeof raw[k] === 'string' && raw[k] ? (raw[k] as string) : undefined]),
  );
  const filters = toApiFilters(sp);
  const query = new URLSearchParams({ ...filters, limit: '50', ...(sp.cursor ? { cursor: sp.cursor } : {}) });

  let page: AuditLogPage | null = null;
  let error: string | null = null;
  try {
    page = await apiGet<AuditLogPage>(`/audit-logs?${query}`);
  } catch (err) {
    if (!(err instanceof ApiError)) throw err;
    error = [err.problem.detail, ...(err.problem.errors ?? []).map((e) => `${e.path}: ${e.message}`)].join('\n');
  }

  const uiFilters = Object.fromEntries(FILTER_KEYS.flatMap((k) => (sp[k] ? [[k, sp[k]]] : [])));
  const nextHref = page?.page.nextCursor
    ? `/audit-logs?${new URLSearchParams({ ...uiFilters, cursor: page.page.nextCursor })}`
    : null;

  return (
    <>
      <div className="row" style={{ marginBottom: 16 }}>
        <div>
          <h1>Audit logs</h1>
          <p className="sub" style={{ margin: 0 }}>Append-only, hash-chained, keyset-paginated (newest first).</p>
        </div>
        <span className="spacer" />
        <VerifyChainButton />
        {can(me, 'audit:export') && <ExportButton filters={filters} />}
      </div>

      <div className="card">
        <form className="inline" method="get">
          <label>
            Action
            <input name="action" defaultValue={sp.action} placeholder="auth.login" />
          </label>
          <label>
            Outcome
            <select name="outcome" defaultValue={sp.outcome ?? ''}>
              <option value="">any</option>
              <option value="success">success</option>
              <option value="failure">failure</option>
              <option value="denied">denied</option>
            </select>
          </label>
          <label>
            Actor ID
            <input name="actorId" defaultValue={sp.actorId} placeholder="uuid" size={14} />
          </label>
          <label>
            From (UTC)
            <input type="date" name="from" defaultValue={sp.from} />
          </label>
          <label>
            To (UTC, inclusive)
            <input type="date" name="to" defaultValue={sp.to} />
          </label>
          <button type="submit">Apply</button>
          <Link className="btn secondary" href="/audit-logs">Reset</Link>
        </form>
      </div>

      {error && <div className="card error">{error}</div>}

      {page && (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table>
            <thead>
              <tr>
                <th>Time (UTC)</th><th>Actor</th><th>Action</th><th>Outcome</th><th>Resource</th><th>IP</th><th>#</th><th>Hash</th>
              </tr>
            </thead>
            <tbody>
              {page.data.length === 0 && (
                <tr><td colSpan={8} className="muted">No events match these filters.</td></tr>
              )}
              {page.data.map((e) => (
                <tr key={e.id}>
                  <td className="mono">{formatTime(e.createdAt)}</td>
                  <td>
                    {e.actorLabel ?? '—'}
                    <div className="muted" style={{ fontSize: 11.5 }}>{e.actorType}</div>
                  </td>
                  <td><code>{e.action}</code></td>
                  <td><span className={`badge ${e.outcome}`}>{e.outcome}</span></td>
                  <td className="muted">{e.resourceType ? `${e.resourceType}${e.resourceId ? `:${e.resourceId.slice(0, 8)}` : ''}` : '—'}</td>
                  <td className="mono">{e.ip ?? '—'}</td>
                  <td className="mono muted">{e.chainSeq}</td>
                  <td className="mono muted" title={e.hash}>{shortHash(e.hash)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="row">
        {sp.cursor && <Link className="btn secondary" href={`/audit-logs?${new URLSearchParams(uiFilters)}`}>← Newest</Link>}
        <span className="spacer" />
        {nextHref && <Link className="btn" href={nextHref}>Older →</Link>}
      </div>
    </>
  );
}
