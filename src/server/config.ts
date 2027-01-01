/** Server-side runtime configuration. Never import this file from browser code. */
import fs from 'fs';
import path from 'path';

export const isProduction = process.env['NODE_ENV'] === 'production';

/**
 * Folder holding uploaded files. Point `UPLOADS_DIR` at a persistent disk in production:
 * on most hosts the application folder is wiped on every deployment.
 */
export const UPLOADS_DIR = path.resolve(process.env['UPLOADS_DIR']?.trim() || 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

/** Email addresses that become administrators on first verified sign-in (`ADMIN_BOOTSTRAP_EMAILS`). */
export function adminBootstrapEmails(): Set<string> {
  return new Set(
    (process.env['ADMIN_BOOTSTRAP_EMAILS'] ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** Upper limit for lists people choose from (clients, animals, products), so nothing is missing. */
export const MAX_PICKER_ROWS = 5000;
