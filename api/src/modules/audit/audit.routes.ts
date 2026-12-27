import { Router } from 'express';
import { requirePermission } from '../../middleware/authorize.js';
import * as controller from './audit.controller.js';

export const auditRouter = Router();

// Static paths are registered before any future "/:id" route.
auditRouter.get('/export', requirePermission('audit:export'), controller.exportNdjson);
auditRouter.get('/summary', requirePermission('audit:read'), controller.summary);
auditRouter.get('/verify', requirePermission('audit:read'), controller.verify);
auditRouter.get('/', requirePermission('audit:read'), controller.list);
