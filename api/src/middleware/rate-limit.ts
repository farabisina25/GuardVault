/**
 * Fixed-window rate limits with RFC-draft RateLimit headers and Retry-After on 429.
 * In-memory store = single instance; swap in a Redis store for horizontal scaling.
 */
import type { NextFunction, Request, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import { env } from '../config/env.js';
import { tooManyRequests } from '../lib/errors.js';

function problemHandler(req: Request, _res: Response, next: NextFunction, options: Options) {
  const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
  const retryAfter = resetTime
    ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
    : Math.ceil(options.windowMs / 1000);
  next(tooManyRequests(retryAfter));
}

const clientIp = (req: Request) => ipKeyGenerator(req.ip ?? 'unknown');

/** Credential endpoints: per IP + tenant, so one tenant under attack doesn't lock out the others. */
export const authRateLimit = rateLimit({
  windowMs: env.RATE_LIMIT_AUTH_WINDOW_SECONDS * 1000,
  limit: env.RATE_LIMIT_AUTH_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => {
    const body: unknown = req.body;
    const slug =
      typeof body === 'object' && body !== null && 'tenantSlug' in body && typeof body.tenantSlug === 'string'
        ? body.tenantSlug.toLowerCase().slice(0, 40)
        : '-';
    return `auth:${clientIp(req)}:${slug}`;
  },
  handler: problemHandler,
});

/** Mutations: per tenant when authenticated (fair share), per IP otherwise. */
export const writeRateLimit = rateLimit({
  windowMs: env.RATE_LIMIT_WRITE_WINDOW_SECONDS * 1000,
  limit: env.RATE_LIMIT_WRITE_MAX,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS',
  keyGenerator: (req) => (req.auth ? `write:tenant:${req.auth.tenantId}` : `write:ip:${clientIp(req)}`),
  handler: problemHandler,
});
