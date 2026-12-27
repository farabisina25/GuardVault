import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { bearerHeaders, createTestApp, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp({ seed: true });
});

describe('demo seed', () => {
  it('lets the documented demo credentials log in', async () => {
    await request(ctx.app)
      .post('/api/v1/auth/token')
      .send({ tenantSlug: 'acme', email: 'viewer@acme.test', password: 'GuardVault!2026' })
      .expect(200);
  });

  it('produces a valid hash chain and a detectable brute-force spike', async () => {
    const auth = await bearerHeaders(ctx.app, 'acme', 'auditor@acme.test', 'GuardVault!2026');

    const verify = await request(ctx.app).get('/api/v1/audit-logs/verify').set(auth).expect(200);
    expect(verify.body).toMatchObject({ valid: true });
    expect(verify.body.checkedEntries).toBeGreaterThan(2000);

    const summary = await request(ctx.app).get('/api/v1/audit-logs/summary').query({ hours: 48 }).set(auth).expect(200);
    expect(summary.body.topActors[0]).toMatchObject({ actorKey: 'ip:203.0.113.66', failures: 150 });
    expect(summary.body.anomalies.some((a: { topAction: string }) => a.topAction === 'auth.login')).toBe(true);
  });

  it('is idempotent', async () => {
    const { runMigrations } = await import('../src/db/migrate.js');
    const { db } = await import('../src/db/index.js');
    await runMigrations(db, { seed: true });
    const { rows } = await ctx.pg.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM tenants');
    expect(rows[0]!.n).toBe(2);
  });
});
