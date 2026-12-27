import type { Request, Response } from 'express';
import { requireAuth } from '../../lib/request.js';
import { parseBody, parseParams } from '../../lib/validation.js';
import { contextOf } from '../audit/audit.service.js';
import { CreateUserBody, UpdateUserBody, UserIdParams } from './users.schemas.js';
import * as users from './users.service.js';

export async function list(req: Request, res: Response) {
  res.json({ data: await users.listUsers(requireAuth(req).tenantId) });
}

export async function get(req: Request, res: Response) {
  const { id } = parseParams(UserIdParams, req.params);
  res.json(await users.getUser(requireAuth(req).tenantId, id));
}

export async function create(req: Request, res: Response) {
  const user = await users.createUser(contextOf(req), parseBody(CreateUserBody, req.body));
  res.status(201).location(`/api/v1/users/${user.id}`).json(user);
}

export async function update(req: Request, res: Response) {
  const { id } = parseParams(UserIdParams, req.params);
  res.json(await users.updateUser(contextOf(req), id, parseBody(UpdateUserBody, req.body)));
}

/** Users are never hard-deleted (audit references); DELETE disables and revokes credentials. */
export async function disable(req: Request, res: Response) {
  const { id } = parseParams(UserIdParams, req.params);
  await users.updateUser(contextOf(req), id, { status: 'disabled' });
  res.status(204).end();
}
