import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { bearerHeaders, createTestApp, expectProblem, registerTenant, type TestContext } from './helpers.js';

let ctx: TestContext;
let tenantId: string;
let auth: Record<string, string>;

/**
 * 25 events that all share the *same* created_at (backdated via the seed escape hatch), so the
 * only thing that can order them is the id tie-breaker — the hardest case for keyset pagination.
 */
async function insertTiedEvents(count: number) {
  await ctx.pg.transaction(async (tx) => {
    await tx.exec(`SET LOCAL guardvault.allow_backdate = 'on'`);
    await tx.query(
      `INSERT INTO audit_logs (tenant_id, actor_type, action, outcome, metadata, created_at)
       SELECT $1, 'system', 'test.event', 'success', jsonb_build_object('n', g), '2026-01-01T00:00:00.123456Z'
       FROM generate_series(1, $2::int) g`,
      [tenantId, count],
    );
  });
}

beforeAll(async () => {
  ctx = await createTestApp();
  const acme = await registerTenant(ctx.app, 'acme');
  tenantId = acme.tenant.id;
  auth = await bearerHeaders(ctx.app, 'acme', 'owner@acme.test');
  await insertTiedEvents(25);
});

describe('cursor (keyset) pagination', () => {
  it('walks all pages without duplicates or gaps, newest first', async () => {
    const seen: Array<{ id: string; createdAt: string }> = [];
    const pageSizes: number[] = [];
    let cursor: string | null = null;

    do {
      const res: request.Response = await request(ctx.app)
        .get('/api/v1/audit-logs')
        .query({ action: 'test.event', limit: 10, ...(cursor ? { cursor } : {}) })
        .set(auth)
        .expect(200);
      pageSizes.push(res.body.data.length);
      seen.push(...res.body.data);
      cursor = res.body.page.nextCursor;
      expect(res.body.page.hasMore).toBe(cursor !== null);
    } while (cursor);

    expect(pageSizes).toEqual([10, 10, 5]);
    expect(new Set(seen.map((e) => e.id)).size).toBe(25);
    // Same timestamp everywhere → order must be by id DESC.
    const ids = seen.map((e) => e.id);
    expect(ids).toEqual([...ids].sort().reverse());
    expect(seen[0]!.createdAt).toBe('2026-01-01T00:00:00.123456Z');
  });

  it('is stable while new events are appended between page fetches', async () => {
    const first = await request(ctx.app).get('/api/v1/audit-logs').query({ action: 'test.event', limit: 10 }).set(auth).expect(200);
    await ctx.pg.query(
      `INSERT INTO audit_logs (tenant_id, actor_type, action, outcome) VALUES ($1, 'system', 'test.event', 'success')`,
      [tenantId],
    );
    const second = await request(ctx.app)
      .get('/api/v1/audit-logs')
      .query({ action: 'test.event', limit: 10, cursor: first.body.page.nextCursor })
      .set(auth)
      .expect(200);
    const firstIds = new Set((first.body.data as Array<{ id: string }>).map((e) => e.id));
    expect((second.body.data as Array<{ id: string }>).some((e) => firstIds.has(e.id))).toBe(false);
  });

  it('rejects a malformed cursor with 400 and out-of-range limits with 400', async () => {
    expectProblem(await request(ctx.app).get('/api/v1/audit-logs').query({ cursor: 'garbage' }).set(auth), 400);
    const forged = Buffer.from(JSON.stringify({ t: 'yesterday', id: 1 })).toString('base64url');
    expectProblem(await request(ctx.app).get('/api/v1/audit-logs').query({ cursor: forged }).set(auth), 400);
    expectProblem(await request(ctx.app).get('/api/v1/audit-logs').query({ limit: 5000 }).set(auth), 400);
  });
});

describe('NDJSON export', () => {
  it('streams one JSON object per line, oldest first', async () => {
    const res = await request(ctx.app)
      .get('/api/v1/audit-logs/export')
      .query({ action: 'test.event' })
      .set(auth)
      .buffer(true)
      .parse((response, callback) => {
        let data = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (data += chunk));
        response.on('end', () => callback(null, data));
      })
      .expect(200);

    expect(res.headers['content-type']).toContain('application/x-ndjson');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="audit-logs-.*\.ndjson"/);
    const lines = (res.body as string).trim().split('\n').map((l) => JSON.parse(l) as { action: string; createdAt: string });
    expect(lines.length).toBe(26);
    expect(lines.every((l) => l.action === 'test.event')).toBe(true);
    expect(lines.map((l) => l.createdAt)).toEqual([...lines.map((l) => l.createdAt)].sort());
  });

  it('records the export itself in the audit trail', async () => {
    const res = await request(ctx.app).get('/api/v1/audit-logs').query({ action: 'audit_log.export' }).set(auth).expect(200);
    expect(res.body.data.length).toBeGreaterThanOrEqual(1);
  });
});

describe('summary & anomaly detection (CTE + window functions)', () => {
  it('ranks suspicious actors and flags an error spike in the current hour', async () => {
    await ctx.pg.query(
      `INSERT INTO audit_logs (tenant_id, actor_type, actor_label, action, outcome, ip)
       SELECT $1, 'anonymous', 'attacker', 'auth.login', 'failure', '203.0.113.66'::inet FROM generate_series(1, 30)`,
      [tenantId],
    );
    const res = await request(ctx.app).get('/api/v1/audit-logs/summary').query({ hours: 24 }).set(auth).expect(200);

    expect(res.body.totals.failure).toBeGreaterThanOrEqual(30);
    expect(res.body.topActors[0]).toMatchObject({ rank: 1, actorKey: 'ip:203.0.113.66', failures: 30, errorRatePct: 100 });
    expect(res.body.timeline).toHaveLength(24);
    expect(res.body.anomalies.length).toBeGreaterThanOrEqual(1);
    expect(res.body.anomalies.at(-1)).toMatchObject({ isAnomaly: true, topAction: 'auth.login' });
  });

  it('validates the window size', async () => {
    expectProblem(await request(ctx.app).get('/api/v1/audit-logs/summary').query({ hours: 0 }).set(auth), 400);
  });
});
