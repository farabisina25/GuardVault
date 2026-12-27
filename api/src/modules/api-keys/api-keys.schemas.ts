import { z } from 'zod';

/** API keys can never be owners: tenant ownership is a human responsibility. */
export const ApiKeyRole = z.enum(['admin', 'auditor', 'viewer']);

export const ApiKeyIdParams = z.object({ id: z.uuid() });

export const CreateApiKeyBody = z.object({
  name: z.string().trim().min(1).max(100),
  role: ApiKeyRole.default('viewer'),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});
export type CreateApiKeyBody = z.infer<typeof CreateApiKeyBody>;

export const ApiKey = z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string().describe('public identifier, safe to display'),
  role: ApiKeyRole,
  status: z.enum(['active', 'rotating', 'expired', 'revoked']),
  createdBy: z.uuid().nullable(),
  replacedById: z.uuid().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ApiKey = z.infer<typeof ApiKey>;

export const ApiKeyWithSecret = z.object({
  apiKey: ApiKey,
  secret: z.string().describe('full key, shown exactly once'),
});
