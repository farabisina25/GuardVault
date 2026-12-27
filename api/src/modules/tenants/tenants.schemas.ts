import { z } from 'zod';
import { Email, NewPassword, TenantSlug } from '../auth/auth.schemas.js';

export const TenantName = z.string().trim().min(2).max(100);

export const RegisterTenantBody = z.object({
  tenant: z.object({ slug: TenantSlug, name: TenantName }),
  owner: z.object({ email: Email, displayName: z.string().trim().min(1).max(100), password: NewPassword }),
});
export type RegisterTenantBody = z.infer<typeof RegisterTenantBody>;

export const UpdateTenantBody = z.object({ name: TenantName });

export const TenantIdParams = z.object({ id: z.uuid() });

export const Tenant = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Tenant = z.infer<typeof Tenant>;
