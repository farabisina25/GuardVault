import { Router } from 'express';
import { requirePermission } from '../../middleware/authorize.js';
import * as controller from './users.controller.js';

export const usersRouter = Router();

usersRouter.get('/', requirePermission('user:read'), controller.list);
usersRouter.post('/', requirePermission('user:write'), controller.create);
usersRouter.get('/:id', requirePermission('user:read'), controller.get);
usersRouter.patch('/:id', requirePermission('user:write'), controller.update);
usersRouter.delete('/:id', requirePermission('user:write'), controller.disable);
