import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { requireAuth } from '../../lib/request.js';
import { parseBody } from '../../lib/validation.js';
import { contextOf, requestMetaOf } from '../audit/audit.service.js';
import { LoginBody, RefreshBody } from './auth.schemas.js';
import * as auth from './auth.service.js';

function cookieOptions(httpOnly: boolean, maxAgeMs?: number): CookieOptions {
  return { httpOnly, secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/', maxAge: maxAgeMs };
}

/** Portal login: session cookie is HttpOnly; the CSRF cookie is readable by the SPA (double submit). */
export async function login(req: Request, res: Response) {
  const result = await auth.login(parseBody(LoginBody, req.body), requestMetaOf(req));
  const maxAge = env.SESSION_TTL_HOURS * 3600_000;
  res
    .cookie(auth.SESSION_COOKIE, result.token, cookieOptions(true, maxAge))
    .cookie(auth.CSRF_COOKIE, result.csrfToken, cookieOptions(false, maxAge))
    .set('Cache-Control', 'no-store')
    .json({ user: result.user, tenant: result.tenant, csrfToken: result.csrfToken, expiresAt: result.expiresAt });
}

export async function logout(req: Request, res: Response) {
  await auth.logout(contextOf(req));
  res
    .clearCookie(auth.SESSION_COOKIE, cookieOptions(true))
    .clearCookie(auth.CSRF_COOKIE, cookieOptions(false))
    .status(204)
    .end();
}

export async function me(req: Request, res: Response) {
  res.json(await auth.describePrincipal(requireAuth(req)));
}

export async function issueToken(req: Request, res: Response) {
  const tokens = await auth.issueTokens(parseBody(LoginBody, req.body), requestMetaOf(req));
  res.set('Cache-Control', 'no-store').json(tokens);
}

export async function refresh(req: Request, res: Response) {
  const { refreshToken } = parseBody(RefreshBody, req.body);
  const tokens = await auth.refreshTokens(refreshToken, requestMetaOf(req));
  res.set('Cache-Control', 'no-store').json(tokens);
}

export async function revoke(req: Request, res: Response) {
  const { refreshToken } = parseBody(RefreshBody, req.body);
  await auth.revokeRefreshToken(refreshToken, requestMetaOf(req));
  res.status(204).end();
}
