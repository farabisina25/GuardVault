import { Router } from 'express';
import { requirePermission } from '../../middleware/authorize.js';
import * as controller from './tenants.controller.js';

/** Mounted behind `protect` (see routes.ts). Public signup is wired separately. */
export const tenantsRouter = Router();

tenantsRouter.get('/current', requirePermission('tenant:read'), controller.current);
tenantsRouter.patch('/current', requirePermission('tenant:update'), controller.rename);
tenantsRouter.get('/:id', requirePermission('tenant:read'), controller.get);
