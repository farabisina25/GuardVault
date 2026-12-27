import type { NextFunction, Request, Response } from 'express';
import { forbidden } from '../lib/errors.js';
import { requireAuth } from '../lib/request.js';
import { actorOf, recordDetached, requestMetaOf } from '../modules/audit/audit.service.js';
import type { Permission } from '../types.js';

/** RBAC gate. Denials are audited (they feed the anomaly summary) but never block the response. */
export function requirePermission(permission: Permission) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const auth = requireAuth(req);
    if (auth.permissions.has(permission)) return next();

    recordDetached(auth.tenantId, actorOf(auth), requestMetaOf(req), {
      action: 'authz.denied',
      outcome: 'denied',
      metadata: { permission, role: auth.role, method: req.method, path: req.originalUrl.split('?')[0] },
    });
    throw forbidden(`Missing permission: ${permission}`);
  };
}
