/**
 * CSRF defence for cookie-authenticated requests (two independent layers):
 *  1. Origin allowlist — browsers always send Origin on cross-site state-changing requests.
 *  2. Session-bound double-submit token: X-CSRF-Token must equal HMAC(secret, sessionId).
 * SameSite=Lax on the session cookie is a third, browser-side layer.
 * Bearer / API-key requests carry no ambient credentials and are exempt.
 */
import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { safeEqual } from '../lib/crypto.js';
import { forbidden } from '../lib/errors.js';
import { csrfTokenFor } from '../modules/auth/auth.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function rejectForeignOrigin(req: Request, _res: Response, next: NextFunction) {
  const origin = req.get('origin');
  if (origin && !env.CORS_ORIGINS.includes(origin)) throw forbidden('Cross-origin request rejected');
  next();
}

export function csrfProtection(req: Request, res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method) || req.auth?.method !== 'session' || !req.auth.sessionId) return next();
  rejectForeignOrigin(req, res, () => undefined);
  const token = req.get('x-csrf-token');
  if (!token || !safeEqual(token, csrfTokenFor(req.auth.sessionId))) {
    throw forbidden('Missing or invalid CSRF token');
  }
  next();
}
