# Deployment Guide — Hope Veterinary Services

## Runtime Environment
- **Node.js**: Runs `tsx server.ts` on `0.0.0.0:3000` (`npm run dev` in dev, `npm run start` in production).
- **Build Command**: `npm run build` (runs `vite build` and copies `/src/assets/` into `dist/src/assets/`).

## Required Environment Variables
Configured securely through the platform secrets / runtime environment (never committed or exposed to frontend):
- `SQL_HOST` — Cloud SQL Auth Proxy Unix socket path (`/app/cloudsql/<project>:<region>:<instance>`).
- `SQL_USER` — Application read/write PostgreSQL user.
- `SQL_PASSWORD` — Password for `SQL_USER`.
- `SQL_DB_NAME` — Target database (`cloud_sql_development_database` in dev; `cloud_sql_production_database` in prod).
- `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` — Development schema migration credentials only (`src/db/drizzle.config.ts`).
- `APP_URL` — Hosted application URL.

## Database Migrations
Apply schema changes using:
```bash
npx drizzle-kit push --config=src/db/drizzle.config.ts --force
```
Verify applied tables with `information_schema.columns`.

## Authentication
`firebase-applet-config.json` provides client Firebase Web config and backend `projectId` for verifying ID tokens against Google public certificates. Only Google Sign-In is enabled by default in this environment.

## PWA Requirements
- Serve over HTTPS in production so Service Worker registration and install prompts function on Android, desktop Chrome/Edge, and iOS Safari.
- Keep `public/pwa-*.png` and `public/apple-touch-icon.png` available at root paths.
