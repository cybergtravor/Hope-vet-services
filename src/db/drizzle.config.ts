/**
 * @fileoverview Drizzle Kit schema push / migration configuration.
 *
 * Uses elevated admin credentials (`SQL_ADMIN_USER`, `SQL_ADMIN_PASSWORD`) strictly
 * for applying schema changes via:
 *   `npx drizzle-kit push --config=src/db/drizzle.config.ts --force`
 *
 * SECURITY: Do not reuse admin credentials inside `src/db/index.ts` or any runtime
 * request handler; the running app must use least-privilege `SQL_USER` credentials.
 */
import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const sqlHost = process.env['SQL_HOST'];
const sqlDbName = process.env['SQL_DB_NAME'];
const user = process.env['SQL_ADMIN_USER'];
const password = process.env['SQL_ADMIN_PASSWORD'];

// Fail fast if any required migration credential is missing from the environment.
if (!sqlHost) throw new Error('SQL_HOST must be set in environment variables.');
if (!sqlDbName) throw new Error('SQL_DB_NAME must be set in environment variables.');
if (!user) throw new Error('SQL_ADMIN_USER must be set in environment variables.');
if (!password) throw new Error('SQL_ADMIN_PASSWORD must be set in environment variables.');

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: sqlHost,
    user,
    password,
    database: sqlDbName,
    ssl: false,
  },
  verbose: true,
});
