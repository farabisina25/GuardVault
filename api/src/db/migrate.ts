/**
 * Forward-only SQL migration runner. Each file runs in its own transaction and is recorded in
 * schema_migrations; an advisory lock makes concurrent runners (e.g. two replicas) safe.
 *
 *   node dist/db/migrate.js          # migrations
 *   node dist/db/migrate.js --seed   # migrations + demo seed
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createPgDatabase, type Database } from './index.js';

const DB_DIR = path.resolve(import.meta.dirname, '../../db');
const MIGRATION_LOCK_KEY = 7_270_001;

export async function runMigrations(
  database: Database,
  options: { seed?: boolean; log?: (message: string) => void } = {},
): Promise<void> {
  const log = options.log ?? (() => undefined);
  await database.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );

  const groups: Array<{ dir: string; prefix: string }> = [{ dir: 'migrations', prefix: '' }];
  if (options.seed) groups.push({ dir: 'seeds', prefix: 'seed:' });

  for (const { dir, prefix } of groups) {
    const files = (await readdir(path.join(DB_DIR, dir))).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const name = prefix + file;
      const sql = await readFile(path.join(DB_DIR, dir, file), 'utf8');
      await database.transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_KEY]);
        const { rows } = await tx.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
        if (rows.length > 0) return;
        await tx.exec(sql);
        await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        log(`applied ${name}`);
      });
    }
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL is required');
    process.exit(1);
  }
  const database = createPgDatabase(url, (err) => console.error(err));
  runMigrations(database, { seed: process.argv.includes('--seed'), log: (m) => console.log(`[migrate] ${m}`) })
    .then(() => console.log('[migrate] up to date'))
    .catch((err: unknown) => {
      console.error('[migrate] failed', err);
      process.exitCode = 1;
    })
    .finally(() => database.close());
}
