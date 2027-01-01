/** Builds the Express application: middleware, API routers and SEO endpoints. No listening here. */
import compression from 'compression';
import express from 'express';
import { eq, sql } from 'drizzle-orm';
import { DEFAULT_SERVICE_PAGES } from '../config/services-catalog.ts';
import { db } from '../db/index.ts';
import { blogPosts } from '../db/schema.ts';
import { escapeXml } from '../lib/upload-security.ts';
import appointmentsRouter from '../routes/appointments.ts';
import clinicalRouter from '../routes/clinical.ts';
import customerApprovalRouter from '../routes/customer-approval.ts';
import customerPortalRouter from '../routes/customer-portal.ts';
import farmsSyncRouter from '../routes/farms-sync.ts';
import financeRouter from '../routes/finance.ts';
import reportsRouter from '../routes/reports.ts';
import herdInsightsRouter from '../routes/herd-insights.ts';
import notificationsRouter from '../routes/notifications.ts';
import pharmacyPosRouter from '../routes/pharmacy-pos.ts';
import portfolioRouter from '../routes/portfolio.ts';
import publicSiteRouter from '../routes/public-site.ts';
import servicesCatalogRouter from '../routes/services-catalog.ts';
import staffAdminRouter from '../routes/staff-admin.ts';
import syncPushRouter from '../routes/sync-push.ts';
import { uploadsRouter } from './file-access.ts';
import { apiErrorHandler, rateLimit, securityHeaders } from './http-security.ts';

const MINUTE = 60_000;

function siteBaseUrl(req: express.Request): string {
  const configured = process.env['APP_URL']?.trim();
  if (configured) return configured.replace(/\/$/, '');
  const host = (req.get('host') || 'localhost:3000').replace(/[^a-zA-Z0-9.:[\]-]/g, '');
  return `${req.protocol === 'https' ? 'https' : 'http'}://${host}`;
}

export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // Number of reverse proxies in front of the app (1 on most hosts), so `req.ip` is the visitor.
  app.set('trust proxy', Number(process.env['TRUST_PROXY_HOPS'] ?? 1));

  app.use(securityHeaders);
  app.use(compression());
  app.use(express.json({ limit: '5mb' }));
  app.use((req, _res, next) => {
    req.body ??= {};
    next();
  });
  app.use('/uploads', uploadsRouter);

  app.use(
    '/api',
    rateLimit({ windowMs: MINUTE, max: 600, message: 'Too many requests. Please wait a moment.' }),
  );
  const publicWriteLimit = rateLimit({
    windowMs: 10 * MINUTE,
    max: 20,
    message: 'Too many submissions from this connection. Please wait a few minutes or call the clinic.',
    skip: (req) => req.method !== 'POST',
  });
  app.use(['/api/public', '/api/service-requests'], publicWriteLimit);
  app.use(
    '/api/public/appointments/lookup',
    rateLimit({
      windowMs: 10 * MINUTE,
      max: 30,
      message: 'Too many booking searches. Please wait a few minutes.',
    }),
  );

  app.get('/api/health', async (_req, res) => {
    try {
      await db.execute(sql`select 1`);
      res.json({ status: 'ok', service: 'Hope Veterinary Services API', database: 'ok' });
    } catch {
      res.status(503).json({ status: 'unavailable', service: 'Hope Veterinary Services API', database: 'unreachable' });
    }
  });

  for (const router of [
    publicSiteRouter,
    portfolioRouter,
    servicesCatalogRouter,
    appointmentsRouter,
    staffAdminRouter,
    clinicalRouter,
    pharmacyPosRouter,
    financeRouter,
    customerPortalRouter,
    customerApprovalRouter,
    notificationsRouter,
    farmsSyncRouter,
    herdInsightsRouter,
    reportsRouter,
    syncPushRouter,
  ]) {
    app.use('/api', router);
  }
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  app.get('/robots.txt', (req, res) => {
    res
      .type('text/plain')
      .send(
        `User-agent: *\nAllow: /\nDisallow: /portal\nDisallow: /customer\nDisallow: /api/\n\nSitemap: ${siteBaseUrl(req)}/sitemap.xml\n`,
      );
  });

  app.get('/sitemap.xml', async (req, res) => {
    const baseUrl = siteBaseUrl(req);
    const posts = await db
      .select({ slug: blogPosts.slug })
      .from(blogPosts)
      .where(eq(blogPosts.isPublished, true))
      .limit(500)
      .catch(() => []);
    const routes = [
      '/',
      '/about',
      '/veterinarian',
      '/services',
      ...DEFAULT_SERVICE_PAGES.map((s) => `/services/${s.slug}`),
      '/on-call',
      '/shop',
      '/blog',
      '/book',
      '/contact',
      '/privacy',
      '/terms',
      ...posts.map((p) => `/blog/${p.slug}`),
    ];
    const urls = routes.map((r) => `  <url><loc>${escapeXml(`${baseUrl}${r}`)}</loc></url>`).join('\n');
    res
      .type('application/xml')
      .send(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`,
      );
  });

  app.use(apiErrorHandler);
  return app;
}
