import { Router } from 'express';
import { requirePermission } from '../../middleware/authorize.js';
import * as controller from './api-keys.controller.js';

export const apiKeysRouter = Router();

apiKeysRouter.get('/', requirePermission('apikey:read'), controller.list);
apiKeysRouter.post('/', requirePermission('apikey:write'), controller.create);
apiKeysRouter.get('/:id', requirePermission('apikey:read'), controller.get);
apiKeysRouter.post('/:id/rotate', requirePermission('apikey:write'), controller.rotate);
apiKeysRouter.delete('/:id', requirePermission('apikey:write'), controller.revoke);
