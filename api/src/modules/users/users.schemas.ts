import { z } from 'zod';
import { ROLE_NAMES } from '../../types.js';
import { Email, NewPassword } from '../auth/auth.schemas.js';

export const UserIdParams = z.object({ id: z.uuid() });

export const CreateUserBody = z.object({
  email: Email,
  displayName: z.string().trim().min(1).max(100),
  password: NewPassword,
  role: z.enum(ROLE_NAMES).default('viewer'),
});
export type CreateUserBody = z.infer<typeof CreateUserBody>;

export const UpdateUserBody = z
  .object({
    displayName: z.string().trim().min(1).max(100).optional(),
    role: z.enum(ROLE_NAMES).optional(),
    status: z.enum(['active', 'disabled']).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: 'at least one field is required' });
export type UpdateUserBody = z.infer<typeof UpdateUserBody>;

export const User = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string(),
  role: z.enum(ROLE_NAMES),
  status: z.enum(['active', 'disabled']),
  lastLoginAt: z.string().nullable(),
  createdAt: z.string(),
});
export type User = z.infer<typeof User>;
