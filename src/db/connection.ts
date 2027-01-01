/**
 * PostgreSQL connection settings from the environment.
 *
 * Use either `DATABASE_URL`, or `SQL_HOST`, `SQL_PORT`, `SQL_USER`, `SQL_PASSWORD` and
 * `SQL_DB_NAME`. `DATABASE_SSL` is `disable` (default without a URL), `require` (encrypted,
 * certificate not checked) or `verify` (encrypted and certificate checked).
 */
import type { PoolConfig } from 'pg';

export function databaseConnection(role: 'app' | 'admin' = 'app'): PoolConfig {
  const env = process.env;
  const url = (role === 'admin' && env['ADMIN_DATABASE_URL']) || env['DATABASE_URL'];
  const mode = env['DATABASE_SSL']?.trim();
  const ssl =
    mode === 'verify' ? { rejectUnauthorized: true } : mode === 'require' ? { rejectUnauthorized: false } : undefined;
  if (url) return { connectionString: url, ...(ssl ? { ssl } : {}) };

  const user = (role === 'admin' && env['SQL_ADMIN_USER']) || env['SQL_USER'];
  const password = (role === 'admin' && env['SQL_ADMIN_PASSWORD']) || env['SQL_PASSWORD'];
  if (!env['SQL_HOST'] || !user || !env['SQL_DB_NAME']) {
    throw new Error('Database settings are missing. Set DATABASE_URL, or SQL_HOST, SQL_USER, SQL_PASSWORD and SQL_DB_NAME.');
  }
  return {
    host: env['SQL_HOST'],
    port: Number(env['SQL_PORT'] ?? 5432),
    user,
    password,
    database: env['SQL_DB_NAME'],
    ssl: ssl ?? false,
  };
}
