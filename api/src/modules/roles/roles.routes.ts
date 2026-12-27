import { Router } from 'express';
import { requirePermission } from '../../middleware/authorize.js';
import { listRoles } from './roles.service.js';

export const rolesRouter = Router();

rolesRouter.get('/', requirePermission('role:read'), async (_req, res) => {
  const roles = await listRoles();
  res.json({ data: roles.map(({ name, rank, description, permissions }) => ({ name, rank, description, permissions })) });
});
