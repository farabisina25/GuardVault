import { z } from 'zod';
import { ROLE_NAMES } from '../../types.js';

export const Email = z.email().max(254).transform((s) => s.toLowerCase());
/** Length-based policy (NIST 800-63B); upper bound caps hashing cost. */
export const NewPassword = z.string().min(12, 'must be at least 12 characters').max(128);
export const TenantSlug = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, 'lowercase letters, digits and dashes (3-40 chars)');

export const LoginBody = z.object({
  tenantSlug: TenantSlug,
  email: Email,
  password: z.string().min(1).max(128),
});
export type LoginBody = z.infer<typeof LoginBody>;

export const RefreshBody = z.object({ refreshToken: z.string().min(20).max(256) });

export const TokenResponse = z.object({
  tokenType: z.literal('Bearer'),
  accessToken: z.string(),
  expiresIn: z.number().int().describe('access token lifetime in seconds'),
  refreshToken: z.string(),
});

export const SessionResponse = z.object({
  user: z.object({ id: z.uuid(), email: z.string(), displayName: z.string(), role: z.enum(ROLE_NAMES) }),
  tenant: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }),
  csrfToken: z.string(),
  expiresAt: z.string(),
});

export const MeResponse = z.object({
  authMethod: z.enum(['session', 'access_token', 'api_key']),
  role: z.enum(ROLE_NAMES),
  permissions: z.array(z.string()),
  tenant: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }),
  user: z
    .object({ id: z.uuid(), email: z.string(), displayName: z.string() })
    .nullable()
    .describe('null when authenticated with an API key'),
  csrfToken: z.string().nullable(),
});
