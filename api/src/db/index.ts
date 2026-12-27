/**
 * Minimal database port. Repositories depend on `Queryable` so the same SQL runs on a pooled
 * connection, inside a transaction, or (in tests) on PGlite. Every call takes parameters
 * separately from SQL text — string interpolation of values is never used.
 */
import pg from 'pg';

export interface QueryResult<T> {
  rows: T[];
  rowCount: number;
}

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: readonly unknown[]): Promise<QueryResult<T>>;
  /** Multi-statement script without parameters (migrations only). */
  exec(sql: string): Promise<void>;
}

export interface Database extends Queryable {
  /** BEGIN … COMMIT; ROLLBACK if `fn` throws. Inside `fn` use only `tx`, never `db`. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

function wrapClient(client: pg.Pool | pg.PoolClient): Queryable {
  return {
    async query<T>(text: string, params?: readonly unknown[]) {
      const result = await client.query(text, params as unknown[] | undefined);
      return { rows: result.rows as T[], rowCount: result.rowCount ?? 0 };
    },
    async exec(sql: string) {
      await client.query(sql);
    },
  };
}

export function createPgDatabase(connectionString: string, onError: (err: Error) => void): Database {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
    application_name: 'guardvault-api',
  });
  pool.on('error', onError);

  return {
    ...wrapClient(pool),
    async transaction<T>(fn: (tx: Queryable) => Promise<T>) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(wrapClient(client));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

let current: Database | undefined;

export function setDatabase(database: Database): void {
  current = database;
}

function active(): Database {
  if (!current) throw new Error('Database has not been initialised (call setDatabase first)');
  return current;
}

/** Process-wide handle; delegates to whatever `setDatabase` installed (pg in prod, PGlite in tests). */
export const db: Database = {
  query: <T>(text: string, params?: readonly unknown[]) => active().query<T>(text, params),
  exec: (sql) => active().exec(sql),
  transaction: (fn) => active().transaction(fn),
  close: () => active().close(),
};

/** Postgres SQLSTATE helpers for mapping constraint violations to HTTP semantics. */
export function pgErrorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string' ? err.code : undefined;
}
export const PG_UNIQUE_VIOLATION = '23505';

/** ISO-8601 UTC with microseconds — JS Date would truncate to ms and break keyset cursors. */
export const sqlIsoTimestamp = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
