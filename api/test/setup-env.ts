// Runs before every test file. Individual files may override values *before* calling createTestApp().
Object.assign(process.env, {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgres://unused-in-tests/pglite',
  CORS_ORIGINS: 'http://localhost:3000',
  JWT_SECRET: 'test-jwt-secret-0123456789abcdef0123456789',
  CSRF_SECRET: 'test-csrf-secret-0123456789abcdef012345678',
  COOKIE_SECURE: 'true',
  RATE_LIMIT_AUTH_MAX: process.env.RATE_LIMIT_AUTH_MAX ?? '100',
  RATE_LIMIT_WRITE_MAX: process.env.RATE_LIMIT_WRITE_MAX ?? '1000',
});
