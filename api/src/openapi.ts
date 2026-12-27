/**
 * OpenAPI 3.1 document generated from the same zod schemas the controllers validate with,
 * so docs and runtime validation cannot drift apart.
 */
import { OpenAPIRegistry, OpenApiGeneratorV31, type RouteConfig } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { ApiKey, ApiKeyIdParams, ApiKeyWithSecret, CreateApiKeyBody } from './modules/api-keys/api-keys.schemas.js';
import { AuditExportQuery, AuditListQuery, AuditLogPage, AuditSummaryQuery } from './modules/audit/audit.schemas.js';
import { LoginBody, MeResponse, RefreshBody, SessionResponse, TokenResponse } from './modules/auth/auth.schemas.js';
import { RegisterTenantBody, Tenant, TenantIdParams, UpdateTenantBody } from './modules/tenants/tenants.schemas.js';
import { CreateUserBody, UpdateUserBody, User, UserIdParams } from './modules/users/users.schemas.js';

const Problem = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  instance: z.string(),
  requestId: z.string(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

const json = (schema: z.ZodType, description = 'OK') => ({ description, content: { 'application/json': { schema } } });
const body = (schema: z.ZodType) => ({ body: { required: true, content: { 'application/json': { schema } } } });
const problems = (...codes: number[]) =>
  Object.fromEntries(
    codes.map((code) => [
      String(code),
      { description: 'Problem Details (RFC 9457)', content: { 'application/problem+json': { schema: Problem } } },
    ]),
  );
const created = (schema: z.ZodType) => ({
  description: 'Created',
  headers: { Location: { description: 'URL of the new resource', schema: { type: 'string' as const } } },
  content: { 'application/json': { schema } },
});
const noContent = { description: 'No Content' };
const secured: Array<Record<string, string[]>> = [{ cookieAuth: [] }, { bearerAuth: [] }, { apiKeyAuth: [] }];
const AUTHED = [401, 403, 429];

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();
  registry.registerComponent('securitySchemes', 'cookieAuth', { type: 'apiKey', in: 'cookie', name: 'gv_session' });
  registry.registerComponent('securitySchemes', 'bearerAuth', { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' });
  registry.registerComponent('securitySchemes', 'apiKeyAuth', { type: 'apiKey', in: 'header', name: 'X-API-Key' });

  const route = (config: RouteConfig) => registry.registerPath(config);
  const tag = (tags: string[], secure = true) => ({ tags, ...(secure ? { security: secured } : { security: [] }) });

  // ---- auth ----
  route({ method: 'post', path: '/api/v1/auth/login', ...tag(['auth'], false), summary: 'Portal login (sets HttpOnly session cookie)',
    request: body(LoginBody), responses: { 200: json(SessionResponse), ...problems(401, 403, 422, 429) } });
  route({ method: 'post', path: '/api/v1/auth/logout', ...tag(['auth']), summary: 'Revoke the current session',
    responses: { 204: noContent, ...problems(401, 403) } });
  route({ method: 'get', path: '/api/v1/auth/me', ...tag(['auth']), summary: 'Current principal',
    responses: { 200: json(MeResponse), ...problems(401) } });
  route({ method: 'post', path: '/api/v1/auth/token', ...tag(['auth'], false), summary: 'Issue access + refresh token',
    request: body(LoginBody), responses: { 200: json(TokenResponse), ...problems(401, 422, 429) } });
  route({ method: 'post', path: '/api/v1/auth/token/refresh', ...tag(['auth'], false),
    summary: 'Rotate refresh token (reuse revokes the whole family)',
    request: body(RefreshBody), responses: { 200: json(TokenResponse), ...problems(401, 422, 429) } });
  route({ method: 'post', path: '/api/v1/auth/token/revoke', ...tag(['auth'], false), summary: 'Revoke a refresh token family',
    request: body(RefreshBody), responses: { 204: noContent, ...problems(422, 429) } });

  // ---- tenants ----
  route({ method: 'post', path: '/api/v1/tenants', ...tag(['tenants'], false), summary: 'Register tenant + owner',
    request: body(RegisterTenantBody),
    responses: { 201: created(z.object({ tenant: Tenant, owner: User })), ...problems(409, 422, 429) } });
  route({ method: 'get', path: '/api/v1/tenants/current', ...tag(['tenants']), responses: { 200: json(Tenant), ...problems(...AUTHED) } });
  route({ method: 'patch', path: '/api/v1/tenants/current', ...tag(['tenants']), summary: 'Rename tenant (owner)',
    request: body(UpdateTenantBody), responses: { 200: json(Tenant), ...problems(...AUTHED, 422) } });
  route({ method: 'get', path: '/api/v1/tenants/{id}', ...tag(['tenants']), request: { params: TenantIdParams },
    responses: { 200: json(Tenant), ...problems(...AUTHED, 404) } });

  // ---- users ----
  route({ method: 'get', path: '/api/v1/users', ...tag(['users']),
    responses: { 200: json(z.object({ data: z.array(User) })), ...problems(...AUTHED) } });
  route({ method: 'post', path: '/api/v1/users', ...tag(['users']), request: body(CreateUserBody),
    responses: { 201: created(User), ...problems(...AUTHED, 409, 422) } });
  route({ method: 'get', path: '/api/v1/users/{id}', ...tag(['users']), request: { params: UserIdParams },
    responses: { 200: json(User), ...problems(...AUTHED, 400, 404) } });
  route({ method: 'patch', path: '/api/v1/users/{id}', ...tag(['users']), request: { params: UserIdParams, ...body(UpdateUserBody) },
    responses: { 200: json(User), ...problems(...AUTHED, 404, 409, 422) } });
  route({ method: 'delete', path: '/api/v1/users/{id}', ...tag(['users']), summary: 'Disable user and revoke credentials',
    request: { params: UserIdParams }, responses: { 204: noContent, ...problems(...AUTHED, 404, 409) } });

  // ---- roles ----
  route({ method: 'get', path: '/api/v1/roles', ...tag(['roles']),
    responses: { 200: json(z.object({ data: z.array(z.object({ name: z.string(), rank: z.number(), description: z.string(), permissions: z.array(z.string()) })) })), ...problems(...AUTHED) } });

  // ---- api keys ----
  route({ method: 'get', path: '/api/v1/api-keys', ...tag(['api-keys']),
    responses: { 200: json(z.object({ data: z.array(ApiKey) })), ...problems(...AUTHED) } });
  route({ method: 'post', path: '/api/v1/api-keys', ...tag(['api-keys']), request: body(CreateApiKeyBody),
    responses: { 201: created(ApiKeyWithSecret), ...problems(...AUTHED, 422) } });
  route({ method: 'get', path: '/api/v1/api-keys/{id}', ...tag(['api-keys']), request: { params: ApiKeyIdParams },
    responses: { 200: json(ApiKey), ...problems(...AUTHED, 404) } });
  route({ method: 'post', path: '/api/v1/api-keys/{id}/rotate', ...tag(['api-keys']),
    summary: 'Rotate key (old key valid during grace period)', request: { params: ApiKeyIdParams },
    responses: { 201: created(ApiKeyWithSecret), ...problems(...AUTHED, 404, 409) } });
  route({ method: 'delete', path: '/api/v1/api-keys/{id}', ...tag(['api-keys']), request: { params: ApiKeyIdParams },
    responses: { 204: noContent, ...problems(...AUTHED, 404) } });

  // ---- audit logs ----
  route({ method: 'get', path: '/api/v1/audit-logs', ...tag(['audit']), summary: 'Keyset-paginated audit log (newest first)',
    request: { query: AuditListQuery }, responses: { 200: json(AuditLogPage), ...problems(...AUTHED, 400) } });
  route({ method: 'get', path: '/api/v1/audit-logs/export', ...tag(['audit']), summary: 'Streaming NDJSON export (oldest first)',
    request: { query: AuditExportQuery },
    responses: { 200: { description: 'One JSON object per line', content: { 'application/x-ndjson': { schema: { type: 'string' } } } }, ...problems(...AUTHED, 400) } });
  route({ method: 'get', path: '/api/v1/audit-logs/summary', ...tag(['audit']),
    summary: 'Totals, suspicious actors and hourly anomalies (CTE + window functions)',
    request: { query: AuditSummaryQuery }, responses: { 200: { description: 'OK' }, ...problems(...AUTHED, 400) } });
  route({ method: 'get', path: '/api/v1/audit-logs/verify', ...tag(['audit']), summary: 'Verify the tenant hash chain',
    responses: { 200: { description: 'OK' }, ...problems(...AUTHED) } });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'GuardVault API',
      version: '1.0.0',
      description: 'Multi-tenant IAM, API key lifecycle and immutable audit trail. Errors use RFC 9457 Problem Details.',
    },
    servers: [{ url: '/' }],
  });
}
