export const ROLE_NAMES = ['owner', 'admin', 'auditor', 'viewer'] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

export const PERMISSIONS = [
  'tenant:read',
  'tenant:update',
  'user:read',
  'user:write',
  'role:read',
  'apikey:read',
  'apikey:write',
  'audit:read',
  'audit:export',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Normalised identity for every auth channel (cookie session, bearer JWT, API key). */
export interface AuthContext {
  method: 'session' | 'access_token' | 'api_key';
  tenantId: string;
  userId: string | null;
  apiKeyId: string | null;
  sessionId: string | null;
  role: RoleName;
  /** Human-readable identity snapshot for audit logs (email or key prefix). */
  label: string;
  permissions: ReadonlySet<Permission>;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}
