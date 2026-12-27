import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  bearerHeaders,
  createTestApp,
  createUser,
  expectProblem,
  registerTenant,
  sessionHeaders,
  type TestContext,
} from './helpers.js';

let ctx: TestContext;
let acme: Awaited<ReturnType<typeof registerTenant>>;
let owner: Record<string, string>;

beforeAll(async () => {
  ctx = await createTestApp();
  acme = await registerTenant(ctx.app, 'acme');
  owner = await sessionHeaders(ctx.app, 'acme', 'owner@acme.test');
  await createUser(ctx.app, owner, 'admin@acme.test', 'admin');
  await createUser(ctx.app, owner, 'auditor@acme.test', 'auditor');
  await createUser(ctx.app, owner, 'viewer@acme.test', 'viewer');
});

describe('role-based access control', () => {
  it('viewer can read but not write', async () => {
    const viewer = await bearerHeaders(ctx.app, 'acme', 'viewer@acme.test');
    await request(ctx.app).get('/api/v1/users').set(viewer).expect(200);
    expectProblem(await request(ctx.app).post('/api/v1/api-keys').set(viewer).send({ name: 'k' }), 403);
    expectProblem(await request(ctx.app).get('/api/v1/audit-logs').set(viewer), 403);
  });

  it('auditor can read and export the audit trail but not manage users', async () => {
    const auditor = await bearerHeaders(ctx.app, 'acme', 'auditor@acme.test');
    await request(ctx.app).get('/api/v1/audit-logs').set(auditor).expect(200);
    await request(ctx.app).get('/api/v1/audit-logs/export').set(auditor).expect(200);
    expectProblem(
      await request(ctx.app).post('/api/v1/users').set(auditor).send({ email: 'z@acme.test', displayName: 'z', password: 'long-enough-pass' }),
      403,
    );
  });

  it('denials are written to the audit log', async () => {
    const { rows } = await ctx.pg.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'authz.denied' AND outcome = 'denied'`,
    );
    expect(rows[0]!.n).toBeGreaterThan(0);
  });

  it('admin cannot grant a role above their own', async () => {
    const admin = await bearerHeaders(ctx.app, 'acme', 'admin@acme.test');
    const res = await request(ctx.app)
      .post('/api/v1/users')
      .set(admin)
      .send({ email: 'boss@acme.test', displayName: 'Boss', password: 'long-enough-pass', role: 'owner' });
    expectProblem(res, 403);
  });

  it('keeps at least one active owner (409) and forbids self-demotion', async () => {
    const res = await request(ctx.app).patch(`/api/v1/users/${acme.owner.id}`).set(owner).send({ role: 'admin' });
    expectProblem(res, 409);
    expectProblem(await request(ctx.app).delete(`/api/v1/users/${acme.owner.id}`).set(owner), 409);
  });

  it('disabling a user revokes their live credentials immediately', async () => {
    await createUser(ctx.app, owner, 'temp@acme.test', 'viewer');
    const temp = await sessionHeaders(ctx.app, 'acme', 'temp@acme.test');
    await request(ctx.app).get('/api/v1/auth/me').set(temp).expect(200);

    const list = await request(ctx.app).get('/api/v1/users').set(owner).expect(200);
    const id = (list.body.data as Array<{ id: string; email: string }>).find((u) => u.email === 'temp@acme.test')!.id;
    await request(ctx.app).delete(`/api/v1/users/${id}`).set(owner).expect(204);

    expectProblem(await request(ctx.app).get('/api/v1/auth/me').set(temp), 401);
  });

  it('returns 409 for a duplicate email and 400 for a malformed id', async () => {
    const dup = await request(ctx.app)
      .post('/api/v1/users')
      .set(owner)
      .send({ email: 'viewer@acme.test', displayName: 'again', password: 'long-enough-pass' });
    expectProblem(dup, 409);
    expectProblem(await request(ctx.app).get('/api/v1/users/not-a-uuid').set(owner), 400);
  });
});

describe('tenant isolation', () => {
  it('resources of another tenant are invisible (404, not 403)', async () => {
    await registerTenant(ctx.app, 'globex');
    const globex = await bearerHeaders(ctx.app, 'globex', 'owner@globex.test');

    expectProblem(await request(ctx.app).get(`/api/v1/users/${acme.owner.id}`).set(globex), 404);
    expectProblem(await request(ctx.app).get(`/api/v1/tenants/${acme.tenant.id}`).set(globex), 404);
    expectProblem(await request(ctx.app).patch(`/api/v1/users/${acme.owner.id}`).set(globex).send({ role: 'viewer' }), 404);

    const users = await request(ctx.app).get('/api/v1/users').set(globex).expect(200);
    expect((users.body.data as Array<{ email: string }>).map((u) => u.email)).toEqual(['owner@globex.test']);
  });
});

describe('API keys', () => {
  it('creates a key (201 + Location), shows the secret once and authenticates with it', async () => {
    const res = await request(ctx.app).post('/api/v1/api-keys').set(owner).send({ name: 'ci', role: 'auditor' }).expect(201);
    expect(res.headers.location).toBe(`/api/v1/api-keys/${res.body.apiKey.id}`);
    expect(res.body.secret).toMatch(/^gv_[a-f0-9]{12}_[A-Za-z0-9_-]{43}$/);

    const stored = await ctx.pg.query<{ key_hash: string }>('SELECT key_hash FROM api_keys WHERE id = $1', [res.body.apiKey.id]);
    expect(stored.rows[0]!.key_hash).not.toContain(res.body.secret);

    const me = await request(ctx.app).get('/api/v1/auth/me').set('X-API-Key', res.body.secret).expect(200);
    expect(me.body).toMatchObject({ authMethod: 'api_key', role: 'auditor', user: null });

    const listed = await request(ctx.app).get(res.headers.location!).set(owner).expect(200);
    expect(listed.body).not.toHaveProperty('secret');
  });

  it('serialises concurrent rotations with SELECT … FOR UPDATE (one 201, one 409)', async () => {
    const created = await request(ctx.app).post('/api/v1/api-keys').set(owner).send({ name: 'rotate-me' }).expect(201);
    const id = created.body.apiKey.id as string;

    const [a, b] = await Promise.all([
      request(ctx.app).post(`/api/v1/api-keys/${id}/rotate`).set(owner),
      request(ctx.app).post(`/api/v1/api-keys/${id}/rotate`).set(owner),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);

    // Old key still works during the grace period; the successor works too.
    const successor = (a.status === 201 ? a : b).body.secret as string;
    await request(ctx.app).get('/api/v1/auth/me').set('X-API-Key', created.body.secret).expect(200);
    await request(ctx.app).get('/api/v1/auth/me').set('X-API-Key', successor).expect(200);

    const old = await request(ctx.app).get(`/api/v1/api-keys/${id}`).set(owner).expect(200);
    expect(old.body.status).toBe('rotating');
  });

  it('revoked keys stop working immediately; revocation is idempotent', async () => {
    const created = await request(ctx.app).post('/api/v1/api-keys').set(owner).send({ name: 'temp' }).expect(201);
    await request(ctx.app).delete(`/api/v1/api-keys/${created.body.apiKey.id}`).set(owner).expect(204);
    await request(ctx.app).delete(`/api/v1/api-keys/${created.body.apiKey.id}`).set(owner).expect(204);
    expectProblem(await request(ctx.app).get('/api/v1/auth/me').set('X-API-Key', created.body.secret), 401);
  });
});

describe('append-only audit log', () => {
  it('rejects UPDATE, DELETE and TRUNCATE at the database level', async () => {
    await expect(ctx.pg.query(`UPDATE audit_logs SET action = 'auth.nothing'`)).rejects.toThrow(/append-only/);
    await expect(ctx.pg.query('DELETE FROM audit_logs')).rejects.toThrow(/append-only/);
    await expect(ctx.pg.query('TRUNCATE audit_logs')).rejects.toThrow(/append-only/);
  });

  it('detects tampering that bypasses the triggers via the hash chain', async () => {
    const auditor = await bearerHeaders(ctx.app, 'acme', 'auditor@acme.test');
    const before = await request(ctx.app).get('/api/v1/audit-logs/verify').set(auditor).expect(200);
    expect(before.body.valid).toBe(true);
    expect(before.body.checkedEntries).toBeGreaterThan(5);

    // Simulate a superuser editing history behind the application's back.
    await ctx.pg.exec(`
      ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_update_delete;
      UPDATE audit_logs SET outcome = 'success'
       WHERE id = (SELECT id FROM audit_logs WHERE tenant_id = '${acme.tenant.id}' AND outcome = 'denied' LIMIT 1);
      ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_update_delete;
    `);

    const after = await request(ctx.app).get('/api/v1/audit-logs/verify').set(auditor).expect(200);
    expect(after.body.valid).toBe(false);
    expect(after.body.firstBroken.reason).toBe('hash_mismatch');
  });
});
