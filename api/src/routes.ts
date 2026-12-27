import { Router } from 'express';
import { authenticate } from './middleware/authenticate.js';
import { csrfProtection, rejectForeignOrigin } from './middleware/csrf.js';
import { authRateLimit, writeRateLimit } from './middleware/rate-limit.js';
import { apiKeysRouter } from './modules/api-keys/api-keys.routes.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { rolesRouter } from './modules/roles/roles.routes.js';
import * as tenantsController from './modules/tenants/tenants.controller.js';
import { tenantsRouter } from './modules/tenants/tenants.routes.js';
import { usersRouter } from './modules/users/users.routes.js';

/** authenticate → CSRF (cookie sessions only) → per-tenant write limit → RBAC (per route). */
const protect = [authenticate, csrfProtection, writeRateLimit];

export function apiV1Router(): Router {
  const v1 = Router();
  v1.use('/auth', authRouter);
  v1.post('/tenants', authRateLimit, rejectForeignOrigin, tenantsController.register);
  v1.use('/tenants', ...protect, tenantsRouter);
  v1.use('/users', ...protect, usersRouter);
  v1.use('/roles', ...protect, rolesRouter);
  v1.use('/api-keys', ...protect, apiKeysRouter);
  v1.use('/audit-logs', ...protect, auditRouter);
  return v1;
}
