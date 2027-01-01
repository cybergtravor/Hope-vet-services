/**
 * Drizzle Kit configuration, used only to generate migration files from `schema.ts`:
 *   npm run db:generate
 * Apply them with `npm run db:migrate`. Never run `drizzle-kit push` against live data.
 */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
});
