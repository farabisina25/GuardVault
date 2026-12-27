export type RoleName = 'owner' | 'admin' | 'auditor' | 'viewer';
export type Permission =
  | 'tenant:read'
  | 'tenant:update'
  | 'user:read'
  | 'user:write'
  | 'role:read'
  | 'apikey:read'
  | 'apikey:write'
  | 'audit:read'
  | 'audit:export';

export interface Problem {
  type: string;
  title: string;
  status: number;
  detail: string;
  requestId?: string;
  errors?: Array<{ path: string; message: string }>;
}

export interface Me {
  authMethod: 'session' | 'access_token' | 'api_key';
  role: RoleName;
  permissions: Permission[];
  tenant: { id: string; slug: string; name: string };
  user: { id: string; email: string; displayName: string } | null;
  csrfToken: string | null;
}

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: RoleName;
  status: 'active' | 'disabled';
  lastLoginAt: string | null;
  createdAt: string;
}

export interface Role {
  name: RoleName;
  rank: number;
  description: string;
  permissions: Permission[];
}

export interface ApiKey {
  id: string;
  name: string;
  prefix: string;
  role: Exclude<RoleName, 'owner'>;
  status: 'active' | 'rotating' | 'expired' | 'revoked';
  createdBy: string | null;
  replacedById: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  chainSeq: number;
  actorType: 'user' | 'api_key' | 'system' | 'anonymous';
  actorId: string | null;
  actorLabel: string | null;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  outcome: 'success' | 'failure' | 'denied';
  ip: string | null;
  userAgent: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  prevHash: string | null;
  hash: string;
  createdAt: string;
}

export interface AuditLogPage {
  data: AuditLogEntry[];
  page: { limit: number; hasMore: boolean; nextCursor: string | null };
}

export interface AuditSummary {
  windowHours: number;
  totals: { total: number; success: number; failure: number; denied: number; distinctActors: number; distinctIps: number };
  topActors: Array<{
    rank: number;
    actorType: string;
    actorKey: string;
    actorLabel: string | null;
    total: number;
    failures: number;
    denied: number;
    distinctIps: number;
    errorRatePct: number;
    lastSeenAt: string;
  }>;
  timeline: Array<{ bucket: string; total: number; errors: number; baselineAvg: number; isAnomaly: boolean; topAction: string | null }>;
  anomalies: AuditSummary['timeline'];
}
