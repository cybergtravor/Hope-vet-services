/**
 * @fileoverview PostgreSQL connection pool and Drizzle ORM instance.
 *
 * Server-side only — NEVER import this module from React components or frontend code.
 * Connection parameters are injected via environment variables (`SQL_HOST`, `SQL_USER`,
 * `SQL_PASSWORD`, `SQL_DB_NAME`) pointing at the hosted Cloud SQL PostgreSQL instance.
 */
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  // Persisted on `global` so hot reloads in development reuse the same pool
  // instead of exhausting PostgreSQL connection slots.
  var _postgresPool: Pool | undefined;
}

/**
 * Returns the singleton `pg.Pool` configured for the clinic PostgreSQL database.
 * Caps pool size at 10 concurrent connections with a 15-second connection timeout.
 */
export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env['SQL_HOST'],
      user: process.env['SQL_USER'],
      password: process.env['SQL_PASSWORD'],
      database: process.env['SQL_DB_NAME'],
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

/** Schema-aware Drizzle ORM client used across all backend route handlers. */
export const db = drizzle(pool, { schema });
