import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, bearerHeaders, createTestApp, expectProblem, registerTenant, type TestContext } from './helpers.js';

let ctx: TestContext;

beforeAll(async () => {
  // Must be set before the app (and its env module) is imported.
  process.env.RATE_LIMIT_AUTH_MAX = '3';
  process.env.RATE_LIMIT_WRITE_MAX = '2';
  ctx = await createTestApp();
});

describe('rate limiting', () => {
  it('throttles credential attempts per IP + tenant with 429 and Retry-After', async () => {
    await registerTenant(ctx.app, 'limited'); // registration shares the limiter, but under a different key
    const attempt = (tenantSlug: string) =>
      request(ctx.app).post('/api/v1/auth/login').send({ tenantSlug, email: 'owner@limited.test', password: 'wrong-password' });

    for (let i = 0; i < 3; i++) expectProblem(await attempt('limited'), 401);
    const blocked = await attempt('limited');
    expectProblem(blocked, 429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.headers['ratelimit-policy']).toBeDefined();

    // Correct password is also blocked while the window is open (no oracle for attackers).
    const correct = await request(ctx.app)
      .post('/api/v1/auth/login')
      .send({ tenantSlug: 'limited', email: 'owner@limited.test', password: PASSWORD });
    expectProblem(correct, 429);

    // Another tenant from the same IP has its own budget.
    expectProblem(await attempt('other-tenant'), 401);
  });

  it('throttles writes per tenant but leaves reads alone', async () => {
    await registerTenant(ctx.app, 'busy');
    const auth = await bearerHeaders(ctx.app, 'busy', 'owner@busy.test');
    const create = (name: string) => request(ctx.app).post('/api/v1/api-keys').set(auth).send({ name });

    await create('a').expect(201);
    await create('b').expect(201);
    const blocked = await create('c');
    expectProblem(blocked, 429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    await request(ctx.app).get('/api/v1/api-keys').set(auth).expect(200);
  });
});
