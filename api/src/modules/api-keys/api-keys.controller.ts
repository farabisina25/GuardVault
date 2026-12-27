import type { Request, Response } from 'express';
import { requireAuth } from '../../lib/request.js';
import { parseBody, parseParams } from '../../lib/validation.js';
import { contextOf } from '../audit/audit.service.js';
import { ApiKeyIdParams, CreateApiKeyBody } from './api-keys.schemas.js';
import * as apiKeys from './api-keys.service.js';

const location = (id: string) => `/api/v1/api-keys/${id}`;

export async function list(req: Request, res: Response) {
  res.json({ data: await apiKeys.listKeys(requireAuth(req).tenantId) });
}

export async function get(req: Request, res: Response) {
  const { id } = parseParams(ApiKeyIdParams, req.params);
  res.json(await apiKeys.getKey(requireAuth(req).tenantId, id));
}

export async function create(req: Request, res: Response) {
  const result = await apiKeys.createKey(contextOf(req), parseBody(CreateApiKeyBody, req.body));
  res.status(201).location(location(result.apiKey.id)).set('Cache-Control', 'no-store').json(result);
}

/** Rotation creates a new resource (the successor key), hence 201 + Location. */
export async function rotate(req: Request, res: Response) {
  const { id } = parseParams(ApiKeyIdParams, req.params);
  const result = await apiKeys.rotateKey(contextOf(req), id);
  res.status(201).location(location(result.apiKey.id)).set('Cache-Control', 'no-store').json(result);
}

export async function revoke(req: Request, res: Response) {
  const { id } = parseParams(ApiKeyIdParams, req.params);
  await apiKeys.revokeKey(contextOf(req), id);
  res.status(204).end();
}
