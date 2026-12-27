import type { Request } from 'express';
import type { AuthContext } from '../types.js';
import { unauthorized } from './errors.js';

/** Typed accessor for handlers mounted behind `authenticate`. */
export function requireAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
