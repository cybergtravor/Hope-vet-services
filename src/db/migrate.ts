/**
 * Applies the SQL files in `drizzle/` in order, each once.
 *
 * Databases created before migrations existed already have the baseline tables, so the first
 * migration is recorded as applied instead of being run again.
 */
import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { Pool } from 'pg';
import { databaseConnection } from './connection.ts';

export async function runMigrations(pool: Pool, migrationsFolder = path.resolve('drizzle')): Promise<void> {
  const [baseline] = readMigrationFiles({ migrationsFolder });
  const { rows } = await pool.query<{ existing: boolean; tracked: boolean }>(
    `select to_regclass('public.customers') is not null as existing,
            to_regclass('drizzle.__drizzle_migrations') is not null as tracked`,
  );
  if (rows[0].existing && !rows[0].tracked) {
    await pool.query('create schema if not exists drizzle');
    await pool.query(
      'create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)',
    );
    await pool.query('insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)', [
      baseline.hash,
      baseline.folderMillis,
    ]);
    console.log('Existing database found: baseline recorded as already applied.');
  }
  await migrate(drizzle(pool), { migrationsFolder });

  // When a separate owner applies migrations, the app's own login needs access to new tables.
  const appUser = process.env['SQL_USER'];
  const adminUser = process.env['SQL_ADMIN_USER'];
  if (appUser && adminUser && appUser !== adminUser) {
    const quoted = `"${appUser.replaceAll('"', '""')}"`;
    await pool.query(`grant usage on schema public to ${quoted}`);
    await pool.query(`grant select, insert, update, delete on all tables in schema public to ${quoted}`);
    await pool.query(`grant usage, select on all sequences in schema public to ${quoted}`);
  }
}

const isMain = process.argv[1] && fs.realpathSync(process.argv[1]).match(/migrate\.(ts|js|mjs)$/);
if (isMain) {
  const pool = new Pool(databaseConnection('admin'));
  runMigrations(pool)
    .then(() => console.log('Database is up to date.'))
    .catch((err) => {
      console.error('Migration failed; no partial migration was kept:', err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
