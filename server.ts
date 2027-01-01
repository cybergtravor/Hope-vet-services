/**
 * Server entry point: seeds reference data, serves the website (Vite in development, `dist/` in
 * production) and shuts down cleanly. The API itself is assembled in `src/server/app.ts`.
 */
import 'dotenv/config';
import fs from 'node:fs';
import path from 'path';
import express from 'express';
import { createPool } from './src/db/index.ts';
import { ensureBuiltinRoles, warnIfNoAdministrator } from './src/db/users.ts';
import { ensureDefaultSpecies } from './src/routes/clinical.ts';
import { ensureDefaultExpenseCategories } from './src/routes/finance.ts';
import { ensureDefaultProductCategories } from './src/routes/pharmacy-pos.ts';
import { createApp } from './src/server/app.ts';
import { isProduction } from './src/server/config.ts';

async function seedReferenceData() {
  const seeders = {
    roles: ensureBuiltinRoles,
    species: ensureDefaultSpecies,
    'product categories': ensureDefaultProductCategories,
    'expense categories': ensureDefaultExpenseCategories,
    'administrator check': warnIfNoAdministrator,
  };
  for (const [name, seed] of Object.entries(seeders)) {
    await seed().catch((err: unknown) => console.error(`Start-up step "${name}" failed:`, err));
  }
}

async function startServer() {
  const app = createApp();
  const port = Number(process.env['PORT'] ?? 3000);

  if (isProduction) {
    const dist = path.resolve('dist');
    app.use(
      express.static(dist, {
        index: false,
        setHeaders: (res, file) => {
          // Hashed bundles never change; the page and service worker must always be revalidated.
          const hashed = file.includes(`${path.sep}assets${path.sep}`);
          res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      }),
    );
    // Link previews need an absolute image address.
    const siteUrl = process.env['APP_URL']?.trim().replace(/\/+$/, '') ?? '';
    const indexHtml = fs
      .readFileSync(path.join(dist, 'index.html'), 'utf8')
      .replace('content="/images/share-card.jpg"', `content="${siteUrl}/images/share-card.jpg"`);
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      // A missing file must be a 404, not the web page, or stale bundles fail confusingly.
      if (path.extname(req.path)) {
        res.status(404).type('text/plain').send('Not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.type('html').send(indexHtml);
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Hope Veterinary Services listening on port ${port}`);
    void seedReferenceData();
  });

  const shutdown = (signal: string) => {
    console.log(`${signal} received, finishing open requests.`);
    server.close(() => {
      void createPool()
        .end()
        .finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
