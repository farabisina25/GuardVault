import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { csrfProtection, rejectForeignOrigin } from '../../middleware/csrf.js';
import { authRateLimit } from '../../middleware/rate-limit.js';
import * as controller from './auth.controller.js';

export const authRouter = Router();

// Login CSRF: a foreign site must not be able to log the victim into the attacker's account.
authRouter.post('/login', authRateLimit, rejectForeignOrigin, controller.login);
authRouter.post('/logout', authenticate, csrfProtection, controller.logout);
authRouter.get('/me', authenticate, controller.me);

// API clients (no cookies → no CSRF surface).
authRouter.post('/token', authRateLimit, controller.issueToken);
authRouter.post('/token/refresh', authRateLimit, controller.refresh);
authRouter.post('/token/revoke', authRateLimit, controller.revoke);
