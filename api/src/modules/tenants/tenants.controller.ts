import type { Request, Response } from 'express';
import { requireAuth } from '../../lib/request.js';
import { parseBody, parseParams } from '../../lib/validation.js';
import { contextOf, requestMetaOf } from '../audit/audit.service.js';
import { RegisterTenantBody, TenantIdParams, UpdateTenantBody } from './tenants.schemas.js';
import * as tenants from './tenants.service.js';

export async function register(req: Request, res: Response) {
  const result = await tenants.registerTenant(parseBody(RegisterTenantBody, req.body), requestMetaOf(req));
  res.status(201).location(`/api/v1/tenants/${result.tenant.id}`).json(result);
}

export async function current(req: Request, res: Response) {
  const auth = requireAuth(req);
  res.json(await tenants.getTenant(auth.tenantId, auth.tenantId));
}

export async function get(req: Request, res: Response) {
  const { id } = parseParams(TenantIdParams, req.params);
  res.json(await tenants.getTenant(requireAuth(req).tenantId, id));
}

export async function rename(req: Request, res: Response) {
  const { name } = parseBody(UpdateTenantBody, req.body);
  res.json(await tenants.renameTenant(contextOf(req), name));
}
