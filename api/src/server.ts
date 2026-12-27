import { createApp } from './app.js';
import { env } from './config/env.js';
import { createPgDatabase, setDatabase } from './db/index.js';
import { logger } from './lib/logger.js';
import { listRoles } from './modules/roles/roles.service.js';

const database = createPgDatabase(env.DATABASE_URL, (err) => logger.error({ err }, 'idle postgres client error'));
setDatabase(database);

// Warm the RBAC catalogue: fails fast if the database is unreachable or not migrated.
await listRoles();

const server = createApp().listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'GuardVault API listening');
});

let shuttingDown = false;
function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  const force = setTimeout(() => process.exit(1), 10_000).unref();
  server.close(() => {
    database
      .close()
      .catch((err: unknown) => logger.error({ err }, 'error closing database'))
      .finally(() => {
        clearTimeout(force);
        process.exit(0);
      });
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'unhandled promise rejection');
  process.exit(1);
});
