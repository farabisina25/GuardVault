import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  ORIGIN,
  PASSWORD,
  createTestApp,
  expectProblem,
  registerTenant,
  sessionHeaders,
  type TestContext,
} from './helpers.js';

let ctx: TestContext;

beforeAll(async () => {
  ctx = await createTestApp();
});

describe('tenant registration', () => {
  it('returns 201 with a Location that resolves for the new owner', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/tenants')
      .send({
        tenant: { slug: 'initech', name: 'Initech' },
        owner: { email: 'Bill@Initech.test', displayName: 'Bill', password: PASSWORD },
      })
      .expect(201);

    expect(res.headers.location).toBe(`/api/v1/tenants/${res.body.tenant.id}`);
    expect(res.body.owner).toMatchObject({ email: 'bill@initech.test', role: 'owner' });
    expect(res.body.owner).not.toHaveProperty('passwordHash');

    const headers = await sessionHeaders(ctx.app, 'initech', 'bill@initech.test');
    await request(ctx.app).get(res.headers.location!).set(headers).expect(200);
  });

  it('rejects a duplicate slug with 409', async () => {
    await registerTenant(ctx.app, 'dupe-co');
    const res = await request(ctx.app)
      .post('/api/v1/tenants')
      .send({ tenant: { slug: 'dupe-co', name: 'Again' }, owner: { email: 'x@y.test', displayName: 'X', password: PASSWORD } });
    expectProblem(res, 409);
  });

  it('returns 422 with field errors for an invalid payload and 400 for malformed JSON', async () => {
    const invalid = await request(ctx.app)
      .post('/api/v1/tenants')
      .send({ tenant: { slug: 'NO', name: 'x' }, owner: { email: 'nope', displayName: '', password: 'short' } });
    expectProblem(invalid, 422);
    const paths = (invalid.body.errors as Array<{ path: string }>).map((e) => e.path);
    expect(paths).toEqual(expect.arrayContaining(['tenant.slug', 'owner.email', 'owner.password']));

    const malformed = await request(ctx.app)
      .post('/api/v1/tenants')
      .set('Content-Type', 'application/json')
      .send('{"tenant": ');
    expectProblem(malformed, 400);
  });
});

describe('portal session (cookie) flow', () => {
  beforeAll(async () => {
    await registerTenant(ctx.app, 'cookie-co');
  });

  it('sets HttpOnly; Secure; SameSite=Lax session cookie and a readable CSRF cookie', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ tenantSlug: 'cookie-co', email: 'owner@cookie-co.test', password: PASSWORD })
      .expect(200);

    const cookies = res.get('Set-Cookie') ?? [];
    const session = cookies.find((c) => c.startsWith('gv_session='))!;
    const csrf = cookies.find((c) => c.startsWith('gv_csrf='))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/Secure/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(csrf).not.toMatch(/HttpOnly/i);
    expect(res.body.csrfToken).toBe(csrf.split(';')[0]!.split('=')[1]);
  });

  it('returns a generic 401 for bad credentials (no user enumeration, no stack)', async () => {
    const wrongPassword = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ tenantSlug: 'cookie-co', email: 'owner@cookie-co.test', password: 'wrong-password!' });
    const unknownUser = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ tenantSlug: 'cookie-co', email: 'ghost@cookie-co.test', password: 'wrong-password!' });
    expectProblem(wrongPassword, 401);
    expectProblem(unknownUser, 401);
    expect(wrongPassword.body.detail).toBe(unknownUser.body.detail);
  });

  it('rejects login from a foreign Origin (login CSRF)', async () => {
    const res = await request(ctx.app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ tenantSlug: 'cookie-co', email: 'owner@cookie-co.test', password: PASSWORD });
    expectProblem(res, 403);
  });

  it('requires a valid CSRF token for cookie-authenticated writes', async () => {
    const headers = await sessionHeaders(ctx.app, 'cookie-co', 'owner@cookie-co.test');
    const body = { name: 'ci', role: 'viewer' };

    const missing = await request(ctx.app).post('/api/v1/api-keys').set({ Cookie: headers.Cookie, Origin: ORIGIN }).send(body);
    expectProblem(missing, 403);

    const forged = await request(ctx.app)
      .post('/api/v1/api-keys')
      .set({ ...headers, 'X-CSRF-Token': 'forged-token-value' })
      .send(body);
    expectProblem(forged, 403);

    const foreign = await request(ctx.app).post('/api/v1/api-keys').set({ ...headers, Origin: 'https://evil.example' }).send(body);
    expectProblem(foreign, 403);

    await request(ctx.app).post('/api/v1/api-keys').set(headers).send(body).expect(201);
  });

  it('logout revokes the session server-side', async () => {
    const headers = await sessionHeaders(ctx.app, 'cookie-co', 'owner@cookie-co.test');
    await request(ctx.app).get('/api/v1/auth/me').set(headers).expect(200);
    await request(ctx.app).post('/api/v1/auth/logout').set(headers).expect(204);
    expectProblem(await request(ctx.app).get('/api/v1/auth/me').set(headers), 401);
  });
});

describe('access + refresh token flow', () => {
  beforeAll(async () => {
    await registerTenant(ctx.app, 'token-co');
  });

  const issue = () =>
    request(ctx.app)
      .post('/api/v1/auth/token')
      .send({ tenantSlug: 'token-co', email: 'owner@token-co.test', password: PASSWORD })
      .expect(200);

  it('issues a bearer token that authenticates API calls', async () => {
    const { body } = await issue();
    expect(body).toMatchObject({ tokenType: 'Bearer', expiresIn: 600 });
    const me = await request(ctx.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${body.accessToken}`).expect(200);
    expect(me.body).toMatchObject({ authMethod: 'access_token', role: 'owner', csrfToken: null });
  });

  it('rejects a tampered access token', async () => {
    const { body } = await issue();
    const [header, payload, signature] = (body.accessToken as string).split('.');
    const tampered = `${header}.${payload}.${signature!.slice(0, -4)}AAAA`;
    expectProblem(await request(ctx.app).get('/api/v1/auth/me').set('Authorization', `Bearer ${tampered}`), 401);
  });

  it('rotates refresh tokens and revokes the whole family on reuse', async () => {
    const first = (await issue()).body.refreshToken as string;

    const rotated = await request(ctx.app).post('/api/v1/auth/token/refresh').send({ refreshToken: first }).expect(200);
    const second = rotated.body.refreshToken as string;
    expect(second).not.toBe(first);

    // Attacker replays the stolen (already consumed) token → whole family revoked.
    const replay = await request(ctx.app).post('/api/v1/auth/token/refresh').send({ refreshToken: first });
    expectProblem(replay, 401);
    expect(replay.body.detail).toMatch(/reuse/i);

    // The legitimate client's newer token is now dead too.
    expectProblem(await request(ctx.app).post('/api/v1/auth/token/refresh').send({ refreshToken: second }), 401);

    const { rows } = await ctx.pg.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM audit_logs WHERE action = 'auth.refresh_token.reuse_detected'`,
    );
    expect(rows[0]!.n).toBe(1);
  });

  it('revocation is idempotent and does not reveal token existence', async () => {
    const token = (await issue()).body.refreshToken as string;
    await request(ctx.app).post('/api/v1/auth/token/revoke').send({ refreshToken: token }).expect(204);
    await request(ctx.app).post('/api/v1/auth/token/revoke').send({ refreshToken: 'x'.repeat(43) }).expect(204);
    expectProblem(await request(ctx.app).post('/api/v1/auth/token/refresh').send({ refreshToken: token }), 401);
  });
});

describe('protocol hygiene', () => {
  it('serves security headers, request ids and RFC 9457 404s', async () => {
    const res = await request(ctx.app).get('/api/v1/nope').set('X-Request-Id', 'test-request-0001');
    expectProblem(res, 404);
    expect(res.headers['x-request-id']).toBe('test-request-0001');
    expect(res.body.requestId).toBe('test-request-0001');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('only reflects allowlisted CORS origins', async () => {
    const allowed = await request(ctx.app).options('/api/v1/auth/me').set('Origin', ORIGIN).set('Access-Control-Request-Method', 'GET');
    expect(allowed.headers['access-control-allow-origin']).toBe(ORIGIN);
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const denied = await request(ctx.app).options('/api/v1/auth/me').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('publishes an OpenAPI 3.1 document', async () => {
    const res = await request(ctx.app).get('/openapi.json').expect(200);
    expect(res.body.openapi).toBe('3.1.0');
    expect(Object.keys(res.body.paths)).toEqual(expect.arrayContaining(['/api/v1/audit-logs', '/api/v1/api-keys/{id}/rotate']));
  });
});
