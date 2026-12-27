/**
 * Environment validation. The process refuses to start with a missing/weak configuration
 * (fail-fast) instead of discovering it on the first request.
 */
import { z } from 'zod';

const secret = z.string().min(32, 'must be at least 32 characters');
const int = (min: number, max: number, fallback: number) => z.coerce.number().int().min(min).max(max).default(fallback);

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: int(1, 65535, 4000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// connection string'),
    TRUST_PROXY: int(0, 10, 0),
    CORS_ORIGINS: z
      .string()
      .transform((s) => s.split(',').map((o) => o.trim()).filter(Boolean))
      .pipe(z.array(z.url()).min(1)),
    JWT_SECRET: secret,
    CSRF_SECRET: secret,
    JWT_ISSUER: z.string().min(1).default('guardvault'),
    ACCESS_TOKEN_TTL_SECONDS: int(60, 3600, 600),
    REFRESH_TOKEN_TTL_DAYS: int(1, 90, 30),
    SESSION_TTL_HOURS: int(1, 168, 12),
    API_KEY_ROTATION_GRACE_HOURS: int(0, 168, 24),
    COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
    RATE_LIMIT_AUTH_MAX: int(1, 10_000, 10),
    RATE_LIMIT_AUTH_WINDOW_SECONDS: int(1, 86_400, 900),
    RATE_LIMIT_WRITE_MAX: int(1, 100_000, 120),
    RATE_LIMIT_WRITE_WINDOW_SECONDS: int(1, 86_400, 60),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['JWT_SECRET', 'CSRF_SECRET'] as const) {
      if (env[key].includes('change-me')) {
        ctx.addIssue({ code: 'custom', path: [key], message: 'placeholder secret is not allowed in production' });
      }
    }
    if (env.JWT_SECRET === env.CSRF_SECRET) {
      ctx.addIssue({ code: 'custom', path: ['CSRF_SECRET'], message: 'must differ from JWT_SECRET' });
    }
    if (!env.COOKIE_SECURE) {
      ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must be true in production' });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    throw new Error(`Invalid environment configuration:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}

export const env = loadEnv();
