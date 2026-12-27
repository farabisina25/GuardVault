/**
 * Resolves the caller from (in order): X-API-Key / "Authorization: ApiKey", "Authorization: Bearer",
 * then the portal session cookie. An explicit but invalid credential is a 401 — we never silently
 * fall back to the cookie, which would make header-authenticated calls ambiguous.
 */
import type { NextFunction, Request, Response } from 'express';
import { unauthorized } from '../lib/errors.js';
import { authenticateKey } from '../modules/api-keys/api-keys.service.js';
import { resolveSession, SESSION_COOKIE, verifyAccessToken } from '../modules/auth/auth.service.js';
import type { AuthContext } from '../types.js';

async function resolve(req: Request): Promise<AuthContext | null> {
  const apiKey = req.get('x-api-key');
  if (apiKey) return authenticateKey(apiKey);

  const authorization = req.get('authorization');
  if (authorization) {
    const [scheme, value] = authorization.split(' ', 2);
    if (!value) return null;
    if (scheme?.toLowerCase() === 'bearer') return verifyAccessToken(value);
    if (scheme?.toLowerCase() === 'apikey') return authenticateKey(value);
    return null;
  }

  const session: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof session === 'string' && session.length > 0) return resolveSession(session);
  return null;
}

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const auth = await resolve(req);
  if (!auth) throw unauthorized();
  req.auth = auth;
  req.log = req.log.child({ tenantId: auth.tenantId, userId: auth.userId ?? undefined, authMethod: auth.method });
  next();
}
