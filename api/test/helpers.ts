/**
 * Integration-test harness: real Postgres semantics (triggers, FOR UPDATE, window functions)
 * via PGlite — Postgres 17 compiled to WASM, in-process, no Docker required.
 * App modules are imported lazily so a test file can tweak process.env first.
 */
import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Express } from 'express';
import request from 'supertest';
import type { Database, Queryable } from '../src/db/index.js';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct-horse-battery-staple';

function wrap(q: PGlite | Transaction): Queryable {
  return {
    async query<T>(text: string, params?: readonly unknown[]) {
      const result = await q.query<T>(text, params as unknown[] | undefined);
      return { rows: result.rows, rowCount: result.affectedRows ?? 0 };
    },
    async exec(sql: string) {
      await q.exec(sql);
    },
  };
}

export interface TestContext {
  app: Express;
  pg: PGlite;
}

export async function createTestApp(options: { seed?: boolean } = {}): Promise<TestContext> {
  const pg = await PGlite.create();
  const database: Database = {
    ...wrap(pg),
    transaction: (fn) => pg.transaction((tx) => fn(wrap(tx))),
    close: () => pg.close(),
  };
  const { setDatabase } = await import('../src/db/index.js');
  const { runMigrations } = await import('../src/db/migrate.js');
  const { listRoles } = await import('../src/modules/roles/roles.service.js');
  const { createApp } = await import('../src/app.js');
  setDatabase(database);
  await runMigrations(database, { seed: options.seed });
  await listRoles();
  return { app: createApp(), pg };
}

export async function registerTenant(app: Express, slug: string) {
  const res = await request(app)
    .post('/api/v1/tenants')
    .send({
      tenant: { slug, name: `${slug} inc` },
      owner: { email: `owner@${slug}.test`, displayName: 'Owner', password: PASSWORD },
    })
    .expect(201);
  return res.body as { tenant: { id: string; slug: string }; owner: { id: string; email: string } };
}

function cookieValue(setCookie: string[], name: string): string {
  const raw = setCookie.find((c) => c.startsWith(`${name}=`));
  if (!raw) throw new Error(`cookie ${name} not set`);
  return raw.split(';')[0]!.slice(name.length + 1);
}

/** Logs in through the portal flow and returns headers a browser would send (cookie + CSRF + Origin). */
export async function sessionHeaders(app: Express, tenantSlug: string, email: string, password = PASSWORD) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ tenantSlug, email, password })
    .expect(200);
  const setCookie = res.get('Set-Cookie') ?? [];
  return {
    Cookie: `gv_session=${cookieValue(setCookie, 'gv_session')}`,
    'X-CSRF-Token': cookieValue(setCookie, 'gv_csrf'),
    Origin: ORIGIN,
  };
}

export async function bearerHeaders(app: Express, tenantSlug: string, email: string, password = PASSWORD) {
  const res = await request(app).post('/api/v1/auth/token').send({ tenantSlug, email, password }).expect(200);
  return { Authorization: `Bearer ${res.body.accessToken as string}` };
}

export async function createUser(
  app: Express,
  headers: Record<string, string>,
  email: string,
  role: 'owner' | 'admin' | 'auditor' | 'viewer',
) {
  const res = await request(app)
    .post('/api/v1/users')
    .set(headers)
    .send({ email, displayName: email, password: PASSWORD, role })
    .expect(201);
  return res.body as { id: string; email: string; role: string };
}

export function expectProblem(res: request.Response, status: number) {
  if (res.status !== status) {
    throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
  }
  if (!res.headers['content-type']?.startsWith('application/problem+json')) {
    throw new Error(`expected problem+json, got ${res.headers['content-type']}`);
  }
  if (res.body.status !== status || typeof res.body.type !== 'string' || 'stack' in res.body) {
    throw new Error(`malformed problem body: ${JSON.stringify(res.body)}`);
  }
}
