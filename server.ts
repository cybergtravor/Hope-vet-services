/**
 * @fileoverview Hope Veterinary Services Express API server & Vite host entry point.
 *
 * Responsibilities:
 * - Serves all `/api/*` endpoints (inline core routes + phase4–phase11 & portfolio routers).
 * - Serves user-uploaded media from `/uploads` (local filesystem).
 * - Dynamically generates `/robots.txt` and `/sitemap.xml` (including published blog posts).
 * - Runs idempotent startup seeders for RBAC roles, species, product categories, and expense categories.
 * - Handles batch offline-first mutation sync (`POST /api/sync/push`) with idempotency checks.
 * - Mounts Vite dev middleware in development or static `dist/` SPA fallback in production.
 */
import crypto from 'crypto';
import express from 'express';
import { and, desc, eq, ne } from 'drizzle-orm';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { db } from './src/db/index.ts';
import {
  animals,
  blogPosts,
  consultations,
  customers,
  dewormings,
  expenses,
  notificationReads,
  prescriptions,
  products,
  serviceRequests,
  siteSettings,
  surgeries,
  syncLogs,
  testimonials,
  vaccinations,
} from './src/db/schema.ts';
import { createNotification, safeCreateNotification, type DeliveryChannel } from './src/lib/notifications.ts';
import { escapeXml } from './src/lib/upload-security.ts';
import { ensureBuiltinRoles, getFoundationSummary } from './src/db/users.ts';
import { requireAuth, requirePermission, type AuthRequest } from './src/middleware/auth.ts';
import portfolioRouter from './src/routes/portfolio.ts';
import phase4Router from './src/routes/phase4.ts';
import phase5Router from './src/routes/phase5.ts';
import phase6Router from './src/routes/phase6.ts';
import phase7Router, {
  canAuthorizeVetPrescription,
  ensureDefaultSpecies,
  generateAnimalCode,
  recordClinicalAudit,
} from './src/routes/phase7.ts';
import phase8Router, {
  ensureDefaultProductCategories,
  posCheckoutSchema,
  processPosCheckout,
  recordSupplierPayment,
  supplierPaymentSchema,
} from './src/routes/phase8.ts';
import phase9Router, {
  cashMovementSchema,
  createServiceInvoice,
  ensureDefaultExpenseCategories,
  invoiceCreateSchema,
  paymentCreateSchema,
  postCashMovement,
  recordFinancialPayment,
} from './src/routes/phase9.ts';
import phase10Router from './src/routes/phase10.ts';
import customerApprovalRouter from './src/routes/customerApproval.ts';
import notificationsRouter from './src/routes/notifications.ts';
import phase11Router, {
  handleOfflineFarmCreate,
  handleOfflineFarmVisitCreate,
  handleOfflineStaffAppointmentCreate,
  handleOfflineStockTransactionCreate,
  resolveServerIdByMutation,
} from './src/routes/phase11.ts';
import phase12Router, {
  handleOfflineFollowUpCreate,
  handleOfflineHerdEventCreate,
} from './src/routes/phase12.ts';
import { DEFAULT_SERVICE_PAGES } from './src/config/services-catalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PUBLIC_SETTINGS_KEY = 'public_website_settings';

// Zod validation schemas protecting public intake, CMS writes, and offline sync batches.
const serviceRequestSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  requestKind: z.enum(['appointment', 'on_call', 'product_enquiry']).optional().default('appointment'),
  fullName: z.string().trim().min(2, 'Please provide your full name').max(120),
  phone: z.string().trim().min(7, 'Please provide a valid phone number').max(30),
  email: z.string().trim().email().max(160).optional().or(z.literal('')).nullable(),
  location: z.string().trim().min(2, 'Please provide your area or farm location').max(200),
  animalType: z.string().trim().min(2, 'Please specify the animal type').max(80),
  animalName: z.string().trim().max(120).optional().nullable(),
  animalCount: z.number().int().min(1).max(100000).optional().default(1),
  serviceType: z.string().trim().min(2, 'Please choose a service').max(120),
  urgency: z.enum(['routine', 'soon', 'urgent', 'emergency']).optional().default('routine'),
  preferredContactMethod: z.enum(['phone', 'whatsapp']).optional().default('phone'),
  preferredDate: z.string().trim().max(30).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
});

const blogPostInputSchema = z.object({
  title: z.string().trim().min(3).max(160),
  slug: z
    .string()
    .trim()
    .min(3)
    .max(160)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only'),
  excerpt: z.string().trim().min(10).max(400),
  seoDescription: z.string().trim().max(320).optional().default(''),
  content: z.string().trim().min(20).max(20000),
  category: z.string().trim().min(2).max(80).default('Livestock health'),
  coverImageUrl: z.string().trim().max(500).optional().nullable(),
  authorName: z.string().trim().min(2).max(80).default('Mukisa Isa'),
  isPublished: z.boolean().default(false),
});

const testimonialInputSchema = z.object({
  clientName: z.string().trim().min(2).max(120),
  roleOrLocation: z.string().trim().max(120).default(''),
  animalOrService: z.string().trim().max(120).default(''),
  quote: z.string().trim().min(10).max(1000),
  isApproved: z.boolean().default(false),
});

const siteSettingsSchema = z.object({
  openingHours: z.string().trim().max(240).nullable().optional(),
  facebookUrl: z.string().trim().max(300).nullable().optional(),
  instagramUrl: z.string().trim().max(300).nullable().optional(),
  xUrl: z.string().trim().max(300).nullable().optional(),
  linkedinUrl: z.string().trim().max(300).nullable().optional(),
  doctorPortraitUrl: z.string().trim().max(500).nullable().optional(),
  doctorBioOverride: z.string().trim().max(2500).nullable().optional(),
  doctorDesignation: z.string().trim().max(180).nullable().optional(),
  doctorIntro: z.string().trim().max(600).nullable().optional(),
});

const syncMutationSchema = z.object({
  clientMutationId: z.string().min(8).max(128),
  deviceId: z.string().min(1).max(100).optional(),
  entityType: z.enum([
    'service_requests',
    'appointments',
    'customers',
    'expenses',
    'animals',
    'farms',
    'consultations',
    'prescriptions',
    'vaccinations',
    'dewormings',
    'surgeries',
    'stock_transactions',
    'invoices',
    'sales',
    'payments',
    'supplier_payments',
    'cash_movements',
    'farm_visits',
    'herd_events',
    'follow_ups',
    'notification_reads',
    'vet_instructions',
    'customer_feedback',
  ]),
  operation: z.enum(['create', 'update', 'delete']),
  baseVersion: z.number().int().positive().optional(),
  payload: z.record(z.string(), z.unknown()),
});

const syncBatchSchema = z.object({
  mutations: z.array(syncMutationSchema).min(1).max(50),
});

/**
 * Allows only relative paths (`/uploads/...`) or explicit `http:`/`https:` URLs to
 * prevent `javascript:` or `data:` XSS vectors from being stored in CMS settings.
 */
function sanitizeOptionalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/** Bootstraps Express middleware, feature routers, seed data, Vite/static serving, and HTTP listener. */
async function startServer() {
  const app = express();
  const isProd = process.env['NODE_ENV'] === 'production';

  app.use(express.json({ limit: '5mb' }));
  app.use(
    '/uploads',
    express.static(path.resolve(__dirname, 'uploads'), {
      dotfiles: 'ignore',
      index: false,
      setHeaders: (res, filePath) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (filePath.toLowerCase().endsWith('.pdf')) {
          res.setHeader('Content-Disposition', 'attachment');
          res.setHeader('Cache-Control', 'private, max-age=3600');
        }
      },
    }),
  );
  app.use('/api', portfolioRouter);
  app.use('/api', phase4Router);
  app.use('/api', phase5Router);
  app.use('/api', phase6Router);
  app.use('/api', phase7Router);
  app.use('/api', phase8Router);
  app.use('/api', phase9Router);
  app.use('/api', phase10Router);
  app.use('/api', customerApprovalRouter);
  app.use('/api', notificationsRouter);
  app.use('/api', phase11Router);
  app.use('/api', phase12Router);

  ensureBuiltinRoles().catch((err) => console.error('Initial RBAC role seed skipped:', err));
  ensureDefaultSpecies().catch((err) => console.error('Initial species seed skipped:', err));
  ensureDefaultProductCategories().catch((err) => console.error('Initial product categories seed skipped:', err));
  ensureDefaultExpenseCategories().catch((err) => console.error('Initial expense categories seed skipped:', err));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'Hope Veterinary Services API' });
  });

  const resolveSafeBaseUrl = (req: express.Request): string => {
    const configured = process.env['APP_URL']?.trim();
    if (configured) return configured.replace(/\/$/, '');
    const rawHost = (req.get('host') || 'localhost:3000').replace(/[^a-zA-Z0-9.:[\]-]/g, '');
    const proto = req.protocol === 'https' ? 'https' : 'http';
    return `${proto}://${rawHost}`;
  };

  // Dynamic SEO endpoints
  app.get('/robots.txt', (req, res) => {
    const baseUrl = resolveSafeBaseUrl(req);
    res
      .type('text/plain')
      .send(`User-agent: *\nAllow: /\nDisallow: /portal\nDisallow: /customer\nDisallow: /api/\n\nSitemap: ${baseUrl}/sitemap.xml\n`);
  });

  app.get('/sitemap.xml', async (req, res) => {
    const baseUrl = resolveSafeBaseUrl(req);
    const staticRoutes = [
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
    ];
    let blogUrls: string[] = [];
    try {
      const posts = await db
        .select({ slug: blogPosts.slug })
        .from(blogPosts)
        .where(eq(blogPosts.isPublished, true))
        .limit(100);
      blogUrls = posts.map((p) => `/blog/${p.slug}`);
    } catch {
      blogUrls = [];
    }
    const urls = [...staticRoutes, ...blogUrls]
      .map((route) => `  <url><loc>${escapeXml(`${baseUrl}${route}`)}</loc></url>`)
      .join('\n');
    res
      .type('application/xml')
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`);
  });

  // --- Public CMS & Catalogue Routes ---
  app.get('/api/public/catalog', async (req, res) => {
    try {
      const category = typeof req.query['category'] === 'string' ? req.query['category'].trim() : '';
      const todayIso = new Date().toISOString().slice(0, 10);
      const rawRows =
        category && category !== 'all'
          ? await db
              .select({
                id: products.id,
                sku: products.sku,
                name: products.name,
                category: products.category,
                description: products.description,
                imageUrl: products.imageUrl,
                unit: products.unit,
                sellPriceUgx: products.sellPriceUgx,
                priceApproved: products.priceApproved,
                stockQty: products.stockQty,
                requiresPrescription: products.requiresPrescription,
                expiryDate: products.expiryDate,
              })
              .from(products)
              .where(and(eq(products.isActive, true), eq(products.category, category)))
              .orderBy(products.name)
              .limit(150)
          : await db
              .select({
                id: products.id,
                sku: products.sku,
                name: products.name,
                category: products.category,
                description: products.description,
                imageUrl: products.imageUrl,
                unit: products.unit,
                sellPriceUgx: products.sellPriceUgx,
                priceApproved: products.priceApproved,
                stockQty: products.stockQty,
                requiresPrescription: products.requiresPrescription,
                expiryDate: products.expiryDate,
              })
              .from(products)
              .where(eq(products.isActive, true))
              .orderBy(products.category, products.name)
              .limit(150);

      // Never expose expired products as available; hide unapproved prices
      const safeRows = rawRows
        .filter((row) => !row.expiryDate || row.expiryDate >= todayIso)
        .map((row) => ({
          id: row.id,
          sku: row.sku,
          name: row.name,
          category: row.category,
          description: row.description,
          imageUrl: row.imageUrl,
          unit: row.unit,
          sellPriceUgx: row.priceApproved ? row.sellPriceUgx : null,
          priceApproved: row.priceApproved,
          stockQty: row.stockQty,
          requiresPrescription: row.requiresPrescription,
          expiryDate: row.expiryDate,
        }));

      res.json({ products: safeRows });
    } catch (error) {
      console.error('Failed to fetch public product catalogue:', error);
      res.status(500).json({ error: 'Unable to load product catalogue right now.' });
    }
  });

  app.get('/api/public/blog', async (_req, res) => {
    try {
      const rows = await db
        .select()
        .from(blogPosts)
        .where(eq(blogPosts.isPublished, true))
        .orderBy(desc(blogPosts.publishedAt), desc(blogPosts.createdAt))
        .limit(50);
      res.json({ posts: rows });
    } catch (error) {
      console.error('Failed to fetch blog posts:', error);
      res.status(500).json({ error: 'Unable to load animal health articles right now.' });
    }
  });

  app.get('/api/public/blog/:slug', async (req, res) => {
    try {
      const slug = req.params.slug;
      const rows = await db
        .select()
        .from(blogPosts)
        .where(and(eq(blogPosts.slug, slug), eq(blogPosts.isPublished, true)))
        .limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'Article not found.' });
        return;
      }
      const post = rows[0];
      const relatedPosts = await db
        .select()
        .from(blogPosts)
        .where(
          and(
            eq(blogPosts.isPublished, true),
            eq(blogPosts.category, post.category),
            ne(blogPosts.id, post.id),
          ),
        )
        .orderBy(desc(blogPosts.publishedAt), desc(blogPosts.createdAt))
        .limit(3);
      res.json({ post, relatedPosts });
    } catch (error) {
      console.error('Failed to fetch blog article:', error);
      res.status(500).json({ error: 'Unable to load article.' });
    }
  });

  app.get('/api/public/testimonials', async (_req, res) => {
    try {
      const rows = await db
        .select()
        .from(testimonials)
        .where(eq(testimonials.isApproved, true))
        .orderBy(desc(testimonials.createdAt))
        .limit(30);
      res.json({ testimonials: rows });
    } catch (error) {
      console.error('Failed to fetch testimonials:', error);
      res.status(500).json({ error: 'Unable to load testimonials.' });
    }
  });

  app.get('/api/public/settings', async (_req, res) => {
    try {
      const rows = await db
        .select()
        .from(siteSettings)
        .where(eq(siteSettings.key, PUBLIC_SETTINGS_KEY))
        .limit(1);
      const val = (rows[0]?.value ?? {}) as Record<string, string | null>;
      res.json({
        settings: {
          openingHours: val['openingHours'] ?? null,
          facebookUrl: val['facebookUrl'] ?? null,
          instagramUrl: val['instagramUrl'] ?? null,
          xUrl: val['xUrl'] ?? null,
          linkedinUrl: val['linkedinUrl'] ?? null,
          doctorPortraitUrl: val['doctorPortraitUrl'] ?? null,
          doctorBioOverride: val['doctorBioOverride'] ?? null,
          doctorDesignation: val['doctorDesignation'] ?? null,
          doctorIntro: val['doctorIntro'] ?? null,
        },
      });
    } catch (error) {
      console.error('Failed to fetch public settings:', error);
      res.status(500).json({ error: 'Unable to load site settings.' });
    }
  });

  // Public booking / farm-visit / inquiry endpoint
  app.post('/api/service-requests', async (req, res) => {
    const parsed = serviceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Validation failed',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    const data = parsed.data;
    try {
      if (data.clientMutationId) {
        const existing = await db
          .select()
          .from(serviceRequests)
          .where(eq(serviceRequests.clientMutationId, data.clientMutationId))
          .limit(1);
        if (existing.length > 0) {
          res.status(200).json({ request: existing[0], duplicate: true });
          return;
        }
      }

      const compactDate = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const refPrefix = data.requestKind === 'on_call' ? 'HVS-OC' : 'HVS-RQ';
      const bookingRef = `${refPrefix}-${compactDate}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const [created] = await db
        .insert(serviceRequests)
        .values({
          bookingRef,
          clientMutationId: data.clientMutationId ?? null,
          requestKind: data.requestKind,
          fullName: data.fullName,
          phone: data.phone,
          email: data.email ? data.email.trim() : null,
          location: data.location,
          animalType: data.animalType,
          animalName: data.animalName?.trim() || null,
          animalCount: data.animalCount,
          serviceType: data.serviceType,
          urgency: data.urgency,
          preferredContactMethod: data.preferredContactMethod,
          preferredDate: data.preferredDate || null,
          notes: data.notes || null,
          photoUrl: sanitizeOptionalUrl(data.photoUrl),
        })
        .returning();

      res.status(201).json({ request: created, duplicate: false });
    } catch (error) {
      console.error('Failed to save service request:', error);
      res.status(500).json({
        error: 'Unable to submit your request right now. Please call +256766781392 or try again shortly.',
      });
    }
  });

  // --- Authenticated Routes ---
  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: req.appUser });
  });

  app.get(
    '/api/foundation/summary',
    requireAuth,
    requirePermission('dashboard.view'),
    async (_req: AuthRequest, res) => {
      try {
        const summary = await getFoundationSummary();
        res.json({ summary });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : 'Unable to load summary.';
        res.status(500).json({ error: message });
      }
    },
  );

  app.get(
    '/api/service-requests',
    requireAuth,
    requirePermission(['appointments.view', 'appointments.manage']),
    async (_req: AuthRequest, res) => {
      try {
        const rows = await db
          .select()
          .from(serviceRequests)
          .orderBy(desc(serviceRequests.createdAt))
          .limit(50);
        res.json({ requests: rows });
      } catch (error) {
        console.error('Failed to fetch service requests:', error);
        res.status(500).json({ error: 'Unable to load service requests.' });
      }
    },
  );

  // --- Admin CMS Management Endpoints ---
  const requireCmsRead = requirePermission(['cms.view', 'cms.manage']);
  const requireCmsWrite = requirePermission('cms.manage');

  app.get('/api/admin/cms/blog', requireAuth, requireCmsRead, async (_req, res) => {
    try {
      const rows = await db.select().from(blogPosts).orderBy(desc(blogPosts.updatedAt));
      res.json({ posts: rows });
    } catch (error) {
      console.error('Failed to list CMS blog posts:', error);
      res.status(500).json({ error: 'Unable to load blog posts.' });
    }
  });

  app.post('/api/admin/cms/blog', requireAuth, requireCmsWrite, async (req, res) => {
    const parsed = blogPostInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid article fields', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    try {
      const [created] = await db
        .insert(blogPosts)
        .values({
          title: parsed.data.title,
          slug: parsed.data.slug,
          excerpt: parsed.data.excerpt,
          seoDescription: parsed.data.seoDescription || parsed.data.excerpt,
          content: parsed.data.content,
          category: parsed.data.category,
          coverImageUrl: sanitizeOptionalUrl(parsed.data.coverImageUrl),
          authorName: parsed.data.authorName,
          isPublished: parsed.data.isPublished,
          publishedAt: parsed.data.isPublished ? new Date() : null,
        })
        .returning();
      res.status(201).json({ post: created });
    } catch (error) {
      console.error('Failed to create blog post:', error);
      res.status(500).json({ error: 'Unable to create article. Ensure the slug is unique.' });
    }
  });

  app.patch('/api/admin/cms/blog/:id', requireAuth, requireCmsWrite, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid post ID' });
      return;
    }
    const parsed = blogPostInputSchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid article update', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    try {
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (parsed.data.title !== undefined) patch['title'] = parsed.data.title;
      if (parsed.data.slug !== undefined) patch['slug'] = parsed.data.slug;
      if (parsed.data.excerpt !== undefined) patch['excerpt'] = parsed.data.excerpt;
      if (parsed.data.seoDescription !== undefined) patch['seoDescription'] = parsed.data.seoDescription;
      if (parsed.data.content !== undefined) patch['content'] = parsed.data.content;
      if (parsed.data.category !== undefined) patch['category'] = parsed.data.category;
      if (parsed.data.authorName !== undefined) patch['authorName'] = parsed.data.authorName;
      if (parsed.data.coverImageUrl !== undefined) patch['coverImageUrl'] = sanitizeOptionalUrl(parsed.data.coverImageUrl);
      if (parsed.data.isPublished !== undefined) {
        patch['isPublished'] = parsed.data.isPublished;
        patch['publishedAt'] = parsed.data.isPublished ? new Date() : null;
      }
      const [updated] = await db
        .update(blogPosts)
        .set(patch)
        .where(eq(blogPosts.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Article not found' });
        return;
      }
      res.json({ post: updated });
    } catch (error) {
      console.error('Failed to update blog post:', error);
      res.status(500).json({ error: 'Unable to update article.' });
    }
  });

  app.delete('/api/admin/cms/blog/:id', requireAuth, requireCmsWrite, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid post ID' });
      return;
    }
    try {
      await db.delete(blogPosts).where(eq(blogPosts.id, id));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Failed to delete blog post:', error);
      res.status(500).json({ error: 'Unable to delete article.' });
    }
  });

  app.get('/api/admin/cms/testimonials', requireAuth, requireCmsRead, async (_req, res) => {
    try {
      const rows = await db.select().from(testimonials).orderBy(desc(testimonials.createdAt));
      res.json({ testimonials: rows });
    } catch (error) {
      console.error('Failed to list testimonials:', error);
      res.status(500).json({ error: 'Unable to load testimonials.' });
    }
  });

  app.post('/api/admin/cms/testimonials', requireAuth, requireCmsWrite, async (req, res) => {
    const parsed = testimonialInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid testimonial fields', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    try {
      const [created] = await db.insert(testimonials).values(parsed.data).returning();
      res.status(201).json({ testimonial: created });
    } catch (error) {
      console.error('Failed to create testimonial:', error);
      res.status(500).json({ error: 'Unable to save testimonial.' });
    }
  });

  app.patch('/api/admin/cms/testimonials/:id', requireAuth, requireCmsWrite, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid testimonial ID' });
      return;
    }
    const isApproved = Boolean(req.body?.isApproved);
    try {
      const [updated] = await db
        .update(testimonials)
        .set({ isApproved, updatedAt: new Date() })
        .where(eq(testimonials.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Testimonial not found' });
        return;
      }
      res.json({ testimonial: updated });
    } catch (error) {
      console.error('Failed to update testimonial:', error);
      res.status(500).json({ error: 'Unable to update testimonial.' });
    }
  });

  app.delete('/api/admin/cms/testimonials/:id', requireAuth, requireCmsWrite, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid testimonial ID' });
      return;
    }
    try {
      await db.delete(testimonials).where(eq(testimonials.id, id));
      res.json({ deleted: true });
    } catch (error) {
      console.error('Failed to delete testimonial:', error);
      res.status(500).json({ error: 'Unable to delete testimonial.' });
    }
  });

  app.put('/api/admin/cms/settings', requireAuth, requireCmsWrite, async (req, res) => {
    const parsed = siteSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid website settings', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    const sanitized = {
      openingHours: parsed.data.openingHours?.trim() || null,
      facebookUrl: sanitizeOptionalUrl(parsed.data.facebookUrl),
      instagramUrl: sanitizeOptionalUrl(parsed.data.instagramUrl),
      xUrl: sanitizeOptionalUrl(parsed.data.xUrl),
      linkedinUrl: sanitizeOptionalUrl(parsed.data.linkedinUrl),
      doctorPortraitUrl: sanitizeOptionalUrl(parsed.data.doctorPortraitUrl),
      doctorBioOverride: parsed.data.doctorBioOverride?.trim() || null,
      doctorDesignation: parsed.data.doctorDesignation?.trim() || null,
      doctorIntro: parsed.data.doctorIntro?.trim() || null,
    };
    try {
      await db
        .insert(siteSettings)
        .values({ key: PUBLIC_SETTINGS_KEY, value: sanitized, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: siteSettings.key,
          set: { value: sanitized, updatedAt: new Date() },
        });
      res.json({ settings: sanitized });
    } catch (error) {
      console.error('Failed to update site settings:', error);
      res.status(500).json({ error: 'Unable to save website settings.' });
    }
  });

  /**
   * Offline-first batch synchronisation endpoint.
   *
   * Accepts up to 50 queued mutations per request from `src/lib/sync-engine.ts`.
   * Each mutation is processed independently with:
   * - `clientMutationId` uniqueness check to prevent duplicate records on retries.
   * - Role checks (customers may only submit `service_requests` via this endpoint).
   * - Optimistic `baseVersion` conflict detection on mutable clinical records.
   * - Immutable-record protection on signed/completed consultations and financial entries.
   * - Full outcome logging in PostgreSQL `sync_logs` (`applied | duplicate | conflict | error`).
   */
  app.post('/api/sync/push', requireAuth, async (req: AuthRequest, res) => {
    const parsed = syncBatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid sync payload', issues: parsed.error.flatten() });
      return;
    }

    const userId = req.appUser!.id;
    const role = req.appUser!.role;
    const actorName = req.appUser!.fullName || req.appUser!.email;
    const hasPerm = (perm: string | string[]): boolean => {
      if (req.appUser?.roleSlug === 'admin') return true;
      const list = Array.isArray(perm) ? perm : [perm];
      return list.some((p) => req.appUser?.permissions?.includes(p));
    };
    const results: Array<{
      clientMutationId: string;
      status: 'applied' | 'duplicate' | 'conflict' | 'error';
      message?: string;
      serverId?: number;
      reference?: string;
    }> = [];

    for (const mutation of parsed.data.mutations) {
      try {
        const deviceId = mutation.deviceId ?? 'web-client';
        if (mutation.entityType === 'service_requests' && mutation.operation === 'create') {
          const check = await db
            .select({ id: serviceRequests.id })
            .from(serviceRequests)
            .where(eq(serviceRequests.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (check.length > 0) {
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: 'duplicate',
              details: { reason: 'clientMutationId already applied' },
            });
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }

          const body = serviceRequestSchema.safeParse({
            ...mutation.payload,
            clientMutationId: mutation.clientMutationId,
          });
          if (!body.success) {
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: 'error',
              details: { reason: 'validation_failed' },
            });
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Validation failed' });
            continue;
          }

          const compactDate = new Date().toISOString().slice(0, 10).replace(/-/g, '');
          const refPrefix = body.data.requestKind === 'on_call' ? 'HVS-OC' : 'HVS-RQ';
          const bookingRef = `${refPrefix}-${compactDate}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const [createdReq] = await db
            .insert(serviceRequests)
            .values({
              bookingRef,
              clientMutationId: mutation.clientMutationId,
              requestKind: body.data.requestKind,
              fullName: body.data.fullName,
              phone: body.data.phone,
              email: body.data.email ? body.data.email.trim() : null,
              location: body.data.location,
              animalType: body.data.animalType,
              animalName: body.data.animalName?.trim() || null,
              animalCount: body.data.animalCount,
              serviceType: body.data.serviceType,
              urgency: body.data.urgency,
              preferredContactMethod: body.data.preferredContactMethod,
              preferredDate: body.data.preferredDate || null,
              notes: body.data.notes || null,
              photoUrl: sanitizeOptionalUrl(body.data.photoUrl),
            })
            .returning();

          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
            details: { source: 'offline_queue', bookingRef },
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'applied',
            serverId: createdReq.id,
            reference: bookingRef,
          });
          continue;
        }

        if (role === 'customer' || !req.appUser!.isStaff) {
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'error',
            message: 'Insufficient permissions for this entity.',
          });
          continue;
        }

        if (mutation.entityType === 'customers' && mutation.operation === 'create') {
          if (!hasPerm('customers.manage')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires customers.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: customers.id })
            .from(customers)
            .where(eq(customers.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const cSchema = z.object({
            fullName: z.string().min(2).max(120),
            phone: z.string().min(7).max(30),
            email: z.string().email().optional().nullable(),
            location: z.string().max(200).optional(),
            customerType: z.enum(['individual', 'farm', 'commercial']).optional(),
            notes: z.string().max(1000).optional().nullable(),
          });
          const parsedCustomer = cSchema.safeParse(mutation.payload);
          if (!parsedCustomer.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid customer record' });
            continue;
          }
          await db.insert(customers).values({
            clientMutationId: mutation.clientMutationId,
            fullName: parsedCustomer.data.fullName,
            phone: parsedCustomer.data.phone,
            email: parsedCustomer.data.email ?? null,
            location: parsedCustomer.data.location ?? '',
            customerType: parsedCustomer.data.customerType ?? 'individual',
            notes: parsedCustomer.data.notes ?? null,
          });
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({ clientMutationId: mutation.clientMutationId, status: 'applied' });
          continue;
        }

        if (mutation.entityType === 'customers' && mutation.operation === 'update') {
          if (!hasPerm('customers.manage')) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Forbidden: requires customers.manage permission.',
            });
            continue;
          }
          const cUpdSchema = z.object({
            id: z.number().int().positive(),
            fullName: z.string().min(2).max(120).optional(),
            phone: z.string().min(7).max(30).optional(),
            email: z.string().email().optional().nullable(),
            location: z.string().max(200).optional(),
            customerType: z.enum(['individual', 'farm', 'commercial']).optional(),
            notes: z.string().max(1000).optional().nullable(),
          });
          const parsedUpd = cUpdSchema.safeParse(mutation.payload);
          if (!parsedUpd.success) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Invalid customer update payload.',
            });
            continue;
          }
          const [current] = await db
            .select()
            .from(customers)
            .where(eq(customers.id, parsedUpd.data.id))
            .limit(1);
          if (!current) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Customer record not found on server.',
            });
            continue;
          }
          if (mutation.baseVersion !== undefined && current.version > mutation.baseVersion) {
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: 'conflict',
              details: {
                customerId: current.id,
                baseVersion: mutation.baseVersion,
                serverVersion: current.version,
              },
            });
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'conflict',
              serverId: current.id,
              message: `Customer "${current.fullName}" was updated by another device (server v${current.version} vs local v${mutation.baseVersion}). Review before overwriting.`,
            });
            continue;
          }
          const updateFields: Record<string, unknown> = {
            version: current.version + 1,
            updatedAt: new Date(),
          };
          if (parsedUpd.data.fullName !== undefined) updateFields['fullName'] = parsedUpd.data.fullName;
          if (parsedUpd.data.phone !== undefined) updateFields['phone'] = parsedUpd.data.phone;
          if (parsedUpd.data.email !== undefined) updateFields['email'] = parsedUpd.data.email;
          if (parsedUpd.data.location !== undefined) updateFields['location'] = parsedUpd.data.location;
          if (parsedUpd.data.customerType !== undefined) updateFields['customerType'] = parsedUpd.data.customerType;
          if (parsedUpd.data.notes !== undefined) updateFields['notes'] = parsedUpd.data.notes;
          await db.update(customers).set(updateFields).where(eq(customers.id, current.id));
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
            details: { customerId: current.id, newVersion: current.version + 1 },
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'applied',
            serverId: current.id,
          });
          continue;
        }

        if (mutation.entityType === 'expenses' && mutation.operation === 'create') {
          if (!hasPerm(['expenses.manage', 'finance.manage'])) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires expenses.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: expenses.id })
            .from(expenses)
            .where(eq(expenses.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const eSchema = z.object({
            expenseDate: z.string().min(8).max(20),
            category: z.string().min(2).max(80),
            payee: z.string().max(160).nullable().optional(),
            description: z.string().min(2).max(300),
            amountUgx: z.union([z.number().positive(), z.string().min(1)]),
            paymentMethod: z.string().max(40).optional(),
            paymentReference: z.string().max(120).nullable().optional(),
          });
          const parsedExpense = eSchema.safeParse(mutation.payload);
          if (!parsedExpense.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid expense record' });
            continue;
          }
          const pm = parsedExpense.data.paymentMethod ?? 'cash';
          const isElectronic = ['mtn_momo', 'airtel_money', 'bank', 'card'].includes(pm);
          const [createdExpense] = await db
            .insert(expenses)
            .values({
              clientMutationId: mutation.clientMutationId,
              referenceNumber: `EXP-OFF-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
              expenseDate: parsedExpense.data.expenseDate,
              category: parsedExpense.data.category,
              payee: parsedExpense.data.payee ?? null,
              description: parsedExpense.data.description,
              amountUgx: String(parsedExpense.data.amountUgx),
              paymentMethod: pm,
              paymentReference: parsedExpense.data.paymentReference ?? null,
              verificationStatus: isElectronic ? 'unverified' : 'verified',
              isOffline: true,
              recordedByName: req.appUser?.fullName || req.appUser?.email || 'Staff',
              recordedByUserId: userId,
            })
            .returning();
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'applied',
            serverId: createdExpense.id,
            reference: createdExpense.referenceNumber ?? undefined,
          });
          continue;
        }

        if (mutation.entityType === 'animals' && mutation.operation === 'create') {
          if (!hasPerm('patients.manage')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires patients.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: animals.id })
            .from(animals)
            .where(eq(animals.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const aSchema = z.object({
            customerId: z.number().int().positive().optional(),
            customerMutationId: z.string().min(8).max(128).optional(),
            farmId: z.number().int().positive().nullable().optional(),
            farmMutationId: z.string().min(8).max(128).optional(),
            tagOrName: z.string().min(1).max(120),
            species: z.string().min(2).max(60),
            breed: z.string().max(100).nullable().optional(),
            sex: z.string().max(30).optional(),
            dateOfBirth: z.string().max(20).nullable().optional(),
            estimatedAge: z.string().max(60).nullable().optional(),
            weightKg: z.union([z.number().nonnegative(), z.string()]).nullable().optional(),
            colorOrMarkings: z.string().max(120).nullable().optional(),
            identificationMarks: z.string().max(300).nullable().optional(),
            microchipOrTag: z.string().max(80).nullable().optional(),
            registrationDate: z.string().max(20).optional(),
            isGroupOrFlock: z.boolean().optional(),
            headCount: z.number().int().positive().optional(),
            allergies: z.string().max(2000).nullable().optional(),
            medicalWarnings: z.string().max(2000).nullable().optional(),
            medicalHistorySummary: z.string().max(4000).nullable().optional(),
            notes: z.string().max(2000).nullable().optional(),
          });
          const pa = aSchema.safeParse(mutation.payload);
          if (!pa.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid animal record' });
            continue;
          }
          let resolvedCustomerId = pa.data.customerId ?? null;
          if (!resolvedCustomerId && pa.data.customerMutationId) {
            resolvedCustomerId = await resolveServerIdByMutation('customers', pa.data.customerMutationId);
          }
          if (!resolvedCustomerId) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Owner customer record has not synced yet.',
            });
            continue;
          }
          let resolvedFarmId = pa.data.farmId ?? null;
          if (!resolvedFarmId && pa.data.farmMutationId) {
            resolvedFarmId = await resolveServerIdByMutation('farms', pa.data.farmMutationId);
          }
          const animalCode = generateAnimalCode();
          const [createdAnimal] = await db
            .insert(animals)
            .values({
              animalCode,
              clientMutationId: mutation.clientMutationId,
              customerId: resolvedCustomerId,
              farmId: resolvedFarmId,
              tagOrName: pa.data.tagOrName,
              species: pa.data.species,
              breed: pa.data.breed ?? null,
              sex: pa.data.sex ?? 'unknown',
              dateOfBirth: pa.data.dateOfBirth ?? null,
              estimatedAge: pa.data.estimatedAge ?? null,
              weightKg: pa.data.weightKg !== null && pa.data.weightKg !== undefined && String(pa.data.weightKg) !== '' ? String(pa.data.weightKg) : null,
              colorOrMarkings: pa.data.colorOrMarkings ?? null,
              identificationMarks: pa.data.identificationMarks ?? null,
              microchipOrTag: pa.data.microchipOrTag ?? null,
              registrationDate: pa.data.registrationDate ?? new Date().toISOString().slice(0, 10),
              isGroupOrFlock: pa.data.isGroupOrFlock ?? false,
              headCount: pa.data.headCount ?? 1,
              allergies: pa.data.allergies ?? null,
              medicalWarnings: pa.data.medicalWarnings ?? null,
              medicalHistorySummary: pa.data.medicalHistorySummary ?? null,
              notes: pa.data.notes ?? null,
              version: 1,
            })
            .returning();
          await recordClinicalAudit({
            entityType: 'animal',
            entityId: createdAnimal.id,
            animalId: createdAnimal.id,
            action: 'offline_synced',
            newSnapshot: {
              tagOrName: createdAnimal.tagOrName,
              species: createdAnimal.species,
              allergies: createdAnimal.allergies,
              medicalWarnings: createdAnimal.medicalWarnings,
              medicalHistorySummary: createdAnimal.medicalHistorySummary,
            },
            reason: 'Synced from offline device',
            user: req.appUser,
          });
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'applied',
            serverId: createdAnimal.id,
            reference: animalCode,
          });
          continue;
        }

        if (mutation.entityType === 'animals' && mutation.operation === 'update') {
          if (!hasPerm('patients.manage')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires patients.manage permission.' });
            continue;
          }
          const targetId = Number(mutation.payload['id']);
          if (!Number.isInteger(targetId) || targetId <= 0 || !mutation.baseVersion) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Missing animal id or baseVersion' });
            continue;
          }
          const updated = await db
            .update(animals)
            .set({
              tagOrName: typeof mutation.payload['tagOrName'] === 'string' ? mutation.payload['tagOrName'] : undefined,
              weightKg: mutation.payload['weightKg'] !== undefined && mutation.payload['weightKg'] !== null ? String(mutation.payload['weightKg']) : undefined,
              allergies: typeof mutation.payload['allergies'] === 'string' ? mutation.payload['allergies'] : undefined,
              medicalWarnings: typeof mutation.payload['medicalWarnings'] === 'string' ? mutation.payload['medicalWarnings'] : undefined,
              medicalHistorySummary: typeof mutation.payload['medicalHistorySummary'] === 'string' ? mutation.payload['medicalHistorySummary'] : undefined,
              notes: typeof mutation.payload['notes'] === 'string' ? mutation.payload['notes'] : undefined,
              version: mutation.baseVersion + 1,
              updatedAt: new Date(),
            })
            .where(and(eq(animals.id, targetId), eq(animals.version, mutation.baseVersion)))
            .returning();
          if (updated.length === 0) {
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: 'conflict',
              details: { reason: 'version_mismatch' },
            });
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'conflict',
              message: 'Patient record was updated elsewhere; refresh before saving.',
            });
            continue;
          }
          await recordClinicalAudit({
            entityType: 'animal',
            entityId: targetId,
            animalId: targetId,
            action: 'offline_synced',
            newSnapshot: {
              tagOrName: updated[0].tagOrName,
              weightKg: updated[0].weightKg,
              allergies: updated[0].allergies,
              medicalWarnings: updated[0].medicalWarnings,
              medicalHistorySummary: updated[0].medicalHistorySummary,
              version: updated[0].version,
            },
            reason: 'Offline update synced',
            user: req.appUser,
          });
          results.push({ clientMutationId: mutation.clientMutationId, status: 'applied' });
          continue;
        }

        if (mutation.entityType === 'consultations' && mutation.operation === 'create') {
          if (!hasPerm('consultations.manage')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires consultations.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: consultations.id })
            .from(consultations)
            .where(eq(consultations.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const cSchema = z.object({
            animalId: z.number().int().positive().optional(),
            animalMutationId: z.string().min(8).max(128).optional(),
            attendingVetName: z.string().max(120).nullable().optional(),
            visitDate: z.string().min(8).max(20),
            presentingComplaint: z.string().min(2).max(2000),
            symptoms: z.string().max(2500).nullable().optional(),
            medicalHistory: z.string().max(3000).nullable().optional(),
            clinicalFindings: z.string().max(3000).nullable().optional(),
            temperatureC: z.string().max(20).nullable().optional(),
            pulseBpm: z.string().max(20).nullable().optional(),
            respiratoryRateRpm: z.string().max(20).nullable().optional(),
            weightKg: z.union([z.number().nonnegative(), z.string()]).nullable().optional(),
            otherObservations: z.string().max(2000).nullable().optional(),
            diagnosis: z.string().max(2000).nullable().optional(),
            treatmentPlan: z.string().max(3000).nullable().optional(),
            followUpDate: z.string().max(20).nullable().optional(),
            followUpRecommendations: z.string().max(2000).nullable().optional(),
            doctorNotes: z.string().max(3000).nullable().optional(),
            consultationFeeUgx: z.union([z.number().nonnegative(), z.string()]).optional(),
          });
          const pc = cSchema.safeParse(mutation.payload);
          if (!pc.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid consultation record' });
            continue;
          }
          let resolvedAnimalId = pc.data.animalId ?? null;
          if (!resolvedAnimalId && pc.data.animalMutationId) {
            resolvedAnimalId = await resolveServerIdByMutation('animals', pc.data.animalMutationId);
          }
          if (!resolvedAnimalId) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Animal patient has not synced yet.' });
            continue;
          }
          const [createdConsult] = await db
            .insert(consultations)
            .values({
              clientMutationId: mutation.clientMutationId,
              animalId: resolvedAnimalId,
              attendingUserId: userId,
              attendingVetName: pc.data.attendingVetName ?? req.appUser?.fullName ?? req.appUser?.email ?? 'Staff',
              visitDate: pc.data.visitDate,
              presentingComplaint: pc.data.presentingComplaint,
              symptoms: pc.data.symptoms ?? null,
              medicalHistory: pc.data.medicalHistory ?? null,
              clinicalFindings: pc.data.clinicalFindings ?? null,
              temperatureC: pc.data.temperatureC ?? null,
              pulseBpm: pc.data.pulseBpm ?? null,
              respiratoryRateRpm: pc.data.respiratoryRateRpm ?? null,
              weightKg: pc.data.weightKg !== null && pc.data.weightKg !== undefined && String(pc.data.weightKg) !== '' ? String(pc.data.weightKg) : null,
              otherObservations: pc.data.otherObservations ?? null,
              diagnosis: pc.data.diagnosis ?? null,
              treatmentPlan: pc.data.treatmentPlan ?? null,
              followUpDate: pc.data.followUpDate ?? null,
              followUpRecommendations: pc.data.followUpRecommendations ?? null,
              doctorNotes: pc.data.doctorNotes ?? null,
              consultationFeeUgx: String(pc.data.consultationFeeUgx ?? '0'),
              status: 'draft',
              version: 1,
            })
            .returning();
          await recordClinicalAudit({
            entityType: 'consultation',
            entityId: createdConsult.id,
            animalId: createdConsult.animalId,
            action: 'offline_synced',
            newSnapshot: {
              visitDate: createdConsult.visitDate,
              attendingVetName: createdConsult.attendingVetName,
              presentingComplaint: createdConsult.presentingComplaint,
              symptoms: createdConsult.symptoms,
              diagnosis: createdConsult.diagnosis,
              status: createdConsult.status,
            },
            reason: 'Synced from offline device',
            user: req.appUser,
          });
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'applied',
            serverId: createdConsult.id,
          });
          continue;
        }

        if (mutation.entityType === 'consultations' && mutation.operation === 'update') {
          if (!hasPerm('consultations.manage')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires consultations.manage permission.' });
            continue;
          }
          const targetId = Number(mutation.payload['id']);
          if (!Number.isInteger(targetId) || targetId <= 0 || !mutation.baseVersion) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Missing consultation id or baseVersion' });
            continue;
          }
          const [existingConsult] = await db
            .select({ id: consultations.id, status: consultations.status, version: consultations.version })
            .from(consultations)
            .where(eq(consultations.id, targetId))
            .limit(1);
          if (!existingConsult) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Consultation not found.' });
            continue;
          }
          if (existingConsult.status !== 'draft') {
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: 'conflict',
              details: { reason: 'signed_or_completed_immutable' },
            });
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'conflict',
              message: 'Signed or completed consultations cannot be overwritten. Record a follow-up consultation or addendum instead.',
            });
            continue;
          }
          const updated = await db
            .update(consultations)
            .set({
              symptoms: typeof mutation.payload['symptoms'] === 'string' ? mutation.payload['symptoms'] : undefined,
              clinicalFindings: typeof mutation.payload['clinicalFindings'] === 'string' ? mutation.payload['clinicalFindings'] : undefined,
              temperatureC: typeof mutation.payload['temperatureC'] === 'string' ? mutation.payload['temperatureC'] : undefined,
              pulseBpm: typeof mutation.payload['pulseBpm'] === 'string' ? mutation.payload['pulseBpm'] : undefined,
              respiratoryRateRpm: typeof mutation.payload['respiratoryRateRpm'] === 'string' ? mutation.payload['respiratoryRateRpm'] : undefined,
              otherObservations: typeof mutation.payload['otherObservations'] === 'string' ? mutation.payload['otherObservations'] : undefined,
              diagnosis: typeof mutation.payload['diagnosis'] === 'string' ? mutation.payload['diagnosis'] : undefined,
              treatmentPlan: typeof mutation.payload['treatmentPlan'] === 'string' ? mutation.payload['treatmentPlan'] : undefined,
              followUpDate: typeof mutation.payload['followUpDate'] === 'string' ? mutation.payload['followUpDate'] : undefined,
              followUpRecommendations: typeof mutation.payload['followUpRecommendations'] === 'string' ? mutation.payload['followUpRecommendations'] : undefined,
              doctorNotes: typeof mutation.payload['doctorNotes'] === 'string' ? mutation.payload['doctorNotes'] : undefined,
              version: mutation.baseVersion + 1,
              updatedAt: new Date(),
            })
            .where(and(eq(consultations.id, targetId), eq(consultations.version, mutation.baseVersion), eq(consultations.status, 'draft')))
            .returning();
          if (updated.length === 0) {
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: 'conflict',
              details: { reason: 'version_mismatch' },
            });
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'conflict',
              message: 'Consultation was modified by another user; refresh to avoid overwriting.',
            });
            continue;
          }
          await recordClinicalAudit({
            entityType: 'consultation',
            entityId: targetId,
            animalId: updated[0].animalId,
            action: 'offline_synced',
            newSnapshot: {
              symptoms: updated[0].symptoms,
              diagnosis: updated[0].diagnosis,
              treatmentPlan: updated[0].treatmentPlan,
              version: updated[0].version,
            },
            reason: 'Offline draft update synced',
            user: req.appUser,
          });
          results.push({ clientMutationId: mutation.clientMutationId, status: 'applied', serverId: targetId });
          continue;
        }

        if (mutation.entityType === 'vaccinations' && mutation.operation === 'create') {
          if (!hasPerm('vaccinations.manage')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires vaccinations.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: vaccinations.id })
            .from(vaccinations)
            .where(eq(vaccinations.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const vSchema = z.object({
            animalId: z.number().int().positive().optional(),
            animalMutationId: z.string().min(8).max(128).optional(),
            vaccineName: z.string().min(2).max(180),
            batchNumber: z.string().max(80).nullable().optional(),
            dateAdministered: z.string().min(8).max(20),
            nextDueDate: z.string().max(20).nullable().optional(),
            administeredByName: z.string().max(120).nullable().optional(),
            notes: z.string().max(1000).nullable().optional(),
          });
          const pv = vSchema.safeParse(mutation.payload);
          if (!pv.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid vaccination record' });
            continue;
          }
          let resolvedVaxAnimalId = pv.data.animalId ?? null;
          if (!resolvedVaxAnimalId && pv.data.animalMutationId) {
            resolvedVaxAnimalId = await resolveServerIdByMutation('animals', pv.data.animalMutationId);
          }
          if (!resolvedVaxAnimalId) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Animal patient has not synced yet.' });
            continue;
          }
          const [createdVax] = await db
            .insert(vaccinations)
            .values({
              clientMutationId: mutation.clientMutationId,
              animalId: resolvedVaxAnimalId,
              vaccineName: pv.data.vaccineName,
              batchNumber: pv.data.batchNumber ?? null,
              dateAdministered: pv.data.dateAdministered,
              nextDueDate: pv.data.nextDueDate ?? null,
              administeredByUserId: userId,
              administeredByName: pv.data.administeredByName ?? req.appUser?.fullName ?? null,
              notes: pv.data.notes ?? null,
            })
            .returning();
          await recordClinicalAudit({
            entityType: 'vaccination',
            entityId: createdVax.id,
            animalId: createdVax.animalId,
            action: 'offline_synced',
            newSnapshot: { vaccineName: createdVax.vaccineName, dateAdministered: createdVax.dateAdministered, batchNumber: createdVax.batchNumber },
            reason: 'Synced from offline device',
            user: req.appUser,
          });
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({ clientMutationId: mutation.clientMutationId, status: 'applied', serverId: createdVax.id });
          continue;
        }

        if (mutation.entityType === 'dewormings' && mutation.operation === 'create') {
          if (!hasPerm(['vaccinations.manage', 'consultations.manage'])) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires vaccinations.manage or consultations.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: dewormings.id })
            .from(dewormings)
            .where(eq(dewormings.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const dSchema = z.object({
            animalId: z.number().int().positive().optional(),
            animalMutationId: z.string().min(8).max(128).optional(),
            productName: z.string().min(2).max(180),
            batchNumber: z.string().max(80).nullable().optional(),
            dateAdministered: z.string().min(8).max(20),
            nextDueDate: z.string().max(20).nullable().optional(),
            notes: z.string().max(1000).nullable().optional(),
          });
          const pd = dSchema.safeParse(mutation.payload);
          if (!pd.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid deworming record' });
            continue;
          }
          let resolvedDwmAnimalId = pd.data.animalId ?? null;
          if (!resolvedDwmAnimalId && pd.data.animalMutationId) {
            resolvedDwmAnimalId = await resolveServerIdByMutation('animals', pd.data.animalMutationId);
          }
          if (!resolvedDwmAnimalId) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Animal patient has not synced yet.' });
            continue;
          }
          const [createdDwm] = await db
            .insert(dewormings)
            .values({
              clientMutationId: mutation.clientMutationId,
              animalId: resolvedDwmAnimalId,
              productName: pd.data.productName,
              batchNumber: pd.data.batchNumber ?? null,
              dateAdministered: pd.data.dateAdministered,
              nextDueDate: pd.data.nextDueDate ?? null,
              administeredByUserId: userId,
              administeredByName: req.appUser?.fullName ?? null,
              notes: pd.data.notes ?? null,
            })
            .returning();
          await recordClinicalAudit({
            entityType: 'deworming',
            entityId: createdDwm.id,
            animalId: createdDwm.animalId,
            action: 'offline_synced',
            newSnapshot: { productName: createdDwm.productName, dateAdministered: createdDwm.dateAdministered, batchNumber: createdDwm.batchNumber },
            reason: 'Synced from offline device',
            user: req.appUser,
          });
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({ clientMutationId: mutation.clientMutationId, status: 'applied', serverId: createdDwm.id });
          continue;
        }

        if (mutation.entityType === 'prescriptions' && mutation.operation === 'create') {
          if (!hasPerm('prescriptions.manage')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires prescriptions.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: prescriptions.id })
            .from(prescriptions)
            .where(eq(prescriptions.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const rxSchema = z.object({
            consultationId: z.number().int().positive().optional(),
            consultationMutationId: z.string().min(8).max(128).optional(),
            animalId: z.number().int().positive().optional(),
            animalMutationId: z.string().min(8).max(128).optional(),
            productId: z.number().int().positive().nullable().optional(),
            medicationName: z.string().min(2).max(200),
            strength: z.string().max(80).nullable().optional(),
            dosage: z.string().min(1).max(120),
            route: z.string().max(80).nullable().optional(),
            frequency: z.string().min(1).max(120),
            duration: z.string().min(1).max(120),
            quantity: z.number().int().positive().optional(),
            withdrawalPeriod: z.string().max(120).nullable().optional(),
            instructions: z.string().max(1000).nullable().optional(),
            prescriptionDate: z.string().max(20).nullable().optional(),
            requiresVetAuth: z.boolean().optional(),
          });
          const prx = rxSchema.safeParse(mutation.payload);
          if (!prx.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid prescription record' });
            continue;
          }
          let rxConsultId = prx.data.consultationId ?? null;
          if (!rxConsultId && prx.data.consultationMutationId) {
            rxConsultId = await resolveServerIdByMutation('consultations', prx.data.consultationMutationId);
          }
          let rxAnimalId = prx.data.animalId ?? null;
          if (!rxAnimalId && prx.data.animalMutationId) {
            rxAnimalId = await resolveServerIdByMutation('animals', prx.data.animalMutationId);
          }
          if (!rxConsultId || !rxAnimalId) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Parent consultation or animal has not synced yet.',
            });
            continue;
          }
          let rxProductRequires = false;
          if (prx.data.productId) {
            const [prod] = await db
              .select({ requiresPrescription: products.requiresPrescription })
              .from(products)
              .where(eq(products.id, prx.data.productId))
              .limit(1);
            rxProductRequires = Boolean(prod?.requiresPrescription);
          }
          const rxRequiresAuth = Boolean(prx.data.requiresVetAuth || rxProductRequires);
          const rxCallerCanAuth = canAuthorizeVetPrescription(req.appUser);
          const actorFullName = req.appUser?.fullName ?? req.appUser?.email ?? 'Staff';
          const [createdRx] = await db
            .insert(prescriptions)
            .values({
              clientMutationId: mutation.clientMutationId,
              consultationId: rxConsultId,
              animalId: rxAnimalId,
              productId: prx.data.productId ?? null,
              medicationName: prx.data.medicationName,
              strength: prx.data.strength ?? null,
              dosage: prx.data.dosage,
              route: prx.data.route ?? null,
              frequency: prx.data.frequency,
              duration: prx.data.duration,
              quantity: prx.data.quantity ?? 1,
              withdrawalPeriod: prx.data.withdrawalPeriod ?? null,
              instructions: prx.data.instructions ?? null,
              prescriptionDate: prx.data.prescriptionDate ?? new Date().toISOString().slice(0, 10),
              prescribedByUserId: userId,
              prescribedByName: actorFullName,
              requiresVetAuth: rxRequiresAuth,
              authorizedByUserId: rxRequiresAuth && rxCallerCanAuth ? userId : null,
              authorizedByName: rxRequiresAuth && rxCallerCanAuth ? actorFullName : null,
              authorizedAt: rxRequiresAuth && rxCallerCanAuth ? new Date() : null,
              status: 'pending',
              version: 1,
            })
            .returning();
          await recordClinicalAudit({
            entityType: 'prescription',
            entityId: createdRx.id,
            animalId: createdRx.animalId,
            action: 'offline_synced',
            newSnapshot: {
              medicationName: createdRx.medicationName,
              dosage: createdRx.dosage,
              prescribedByName: createdRx.prescribedByName,
              requiresVetAuth: createdRx.requiresVetAuth,
              authorizedByName: createdRx.authorizedByName,
            },
            reason: rxRequiresAuth && !rxCallerCanAuth ? 'Synced pending veterinarian authorisation' : 'Synced from offline device',
            user: req.appUser,
          });
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'applied',
            serverId: createdRx.id,
            message: rxRequiresAuth && !rxCallerCanAuth ? 'Saved pending veterinarian authorisation before dispensing.' : undefined,
          });
          continue;
        }

        if (mutation.entityType === 'surgeries' && mutation.operation === 'create') {
          if (!hasPerm(['consultations.manage', 'patients.manage'])) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires consultations.manage or patients.manage permission.' });
            continue;
          }
          const existing = await db
            .select({ id: surgeries.id })
            .from(surgeries)
            .where(eq(surgeries.clientMutationId, mutation.clientMutationId))
            .limit(1);
          if (existing.length > 0) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'duplicate' });
            continue;
          }
          const sSchema = z.object({
            animalId: z.number().int().positive().optional(),
            animalMutationId: z.string().min(8).max(128).optional(),
            procedureName: z.string().min(2).max(200),
            surgeryDate: z.string().min(8).max(20),
            surgeonName: z.string().max(120).optional(),
            outcome: z.string().max(1500).nullable().optional(),
          });
          const ps = sSchema.safeParse(mutation.payload);
          if (!ps.success) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Invalid surgery record' });
            continue;
          }
          let resolvedSurgAnimalId = ps.data.animalId ?? null;
          if (!resolvedSurgAnimalId && ps.data.animalMutationId) {
            resolvedSurgAnimalId = await resolveServerIdByMutation('animals', ps.data.animalMutationId);
          }
          if (!resolvedSurgAnimalId) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Animal patient has not synced yet.' });
            continue;
          }
          const [createdSurg] = await db
            .insert(surgeries)
            .values({
              clientMutationId: mutation.clientMutationId,
              animalId: resolvedSurgAnimalId,
              procedureName: ps.data.procedureName,
              surgeryDate: ps.data.surgeryDate,
              surgeonName: ps.data.surgeonName ?? 'Mukisa Isa',
              outcome: ps.data.outcome ?? null,
              status: 'scheduled',
              version: 1,
            })
            .returning();
          await recordClinicalAudit({
            entityType: 'surgery',
            entityId: createdSurg.id,
            animalId: createdSurg.animalId,
            action: 'offline_synced',
            newSnapshot: { procedureName: createdSurg.procedureName, surgeryDate: createdSurg.surgeryDate, surgeonName: createdSurg.surgeonName },
            reason: 'Synced from offline device',
            user: req.appUser,
          });
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'applied',
          });
          results.push({ clientMutationId: mutation.clientMutationId, status: 'applied', serverId: createdSurg.id });
          continue;
        }

        if (mutation.entityType === 'invoices' && mutation.operation === 'create') {
          const rawItems = Array.isArray(mutation.payload['items']) ? mutation.payload['items'] : [];
          const isServiceInvoice =
            mutation.payload['invoiceKind'] === 'service' ||
            Boolean(mutation.payload['consultationId']) ||
            Boolean(mutation.payload['consultationMutationId']) ||
            Boolean(mutation.payload['farmVisitId']) ||
            rawItems.some(
              (item) =>
                item &&
                typeof item === 'object' &&
                'revenueStream' in (item as Record<string, unknown>),
            );

          if (isServiceInvoice) {
            if (!hasPerm(['finance.manage', 'pos.transact', 'consultations.manage'])) {
              results.push({
                clientMutationId: mutation.clientMutationId,
                status: 'error',
                message: 'Forbidden: requires finance.manage, pos.transact, or consultations.manage permission.',
              });
              continue;
            }
            const consultMutId =
              typeof mutation.payload['consultationMutationId'] === 'string'
                ? mutation.payload['consultationMutationId']
                : null;
            let resolvedConsultId =
              typeof mutation.payload['consultationId'] === 'number'
                ? mutation.payload['consultationId']
                : null;
            if (!resolvedConsultId && consultMutId) {
              resolvedConsultId = await resolveServerIdByMutation('consultations', consultMutId);
            }
            const parsedInv = invoiceCreateSchema.safeParse({
              ...mutation.payload,
              consultationId: resolvedConsultId ?? undefined,
              clientMutationId: mutation.clientMutationId,
              isOffline: true,
            });
            if (!parsedInv.success) {
              results.push({
                clientMutationId: mutation.clientMutationId,
                status: 'error',
                message: 'Invalid offline service invoice payload.',
              });
              continue;
            }
            const svcOutcome = await createServiceInvoice({
              payload: parsedInv.data,
              user: req.appUser!,
            });
            if ('error' in svcOutcome) {
              await db.insert(syncLogs).values({
                clientMutationId: mutation.clientMutationId,
                deviceId,
                userId,
                entityType: mutation.entityType,
                operation: mutation.operation,
                status: svcOutcome.status === 409 ? 'conflict' : 'error',
                details: { reason: svcOutcome.error },
              });
              results.push({
                clientMutationId: mutation.clientMutationId,
                status: svcOutcome.status === 409 ? 'conflict' : 'error',
                message: svcOutcome.error,
              });
              continue;
            }
            const svcStatus = svcOutcome.duplicate ? 'duplicate' : 'applied';
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: svcStatus,
              details: { invoiceNumber: svcOutcome.invoice.invoiceNumber },
            });
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: svcStatus,
              serverId: svcOutcome.invoice.id,
            });
            continue;
          }

          if (!hasPerm('pos.transact')) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires pos.transact permission.' });
            continue;
          }
          const parsedPos = posCheckoutSchema.safeParse({
            ...mutation.payload,
            clientMutationId: mutation.clientMutationId,
            isOfflineSale: true,
          });
          if (!parsedPos.success) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Invalid offline POS transaction payload.',
            });
            continue;
          }
          const outcome = await processPosCheckout({
            payload: parsedPos.data,
            user: req.appUser!,
            allowNegativeForOfflineSync: true,
          });
          if ('error' in outcome) {
            await db.insert(syncLogs).values({
              clientMutationId: mutation.clientMutationId,
              deviceId,
              userId,
              entityType: mutation.entityType,
              operation: mutation.operation,
              status: 'error',
              details: { reason: outcome.error },
            });
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: outcome.error,
            });
            continue;
          }
          const status = outcome.duplicate
            ? 'duplicate'
            : outcome.reconciliationWarning
              ? 'conflict'
              : 'applied';
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status,
            details: {
              invoiceNumber: outcome.invoice['invoiceNumber'],
              reconciliationWarning: outcome.reconciliationWarning ?? null,
            },
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status,
            message: outcome.reconciliationWarning ?? undefined,
          });
          continue;
        }

        if (mutation.entityType === 'supplier_payments' && mutation.operation === 'create') {
          if (!hasPerm(['suppliers.manage', 'finance.manage'])) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Forbidden: requires suppliers.manage or finance.manage permission.',
            });
            continue;
          }
          const parsedSpay = supplierPaymentSchema.safeParse({
            ...mutation.payload,
            clientMutationId: mutation.clientMutationId,
            isOffline: true,
          });
          if (!parsedSpay.success) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Invalid offline supplier payment payload.',
            });
            continue;
          }
          const spayOutcome = await recordSupplierPayment({
            payload: parsedSpay.data,
            user: req.appUser!,
          });
          if ('error' in spayOutcome) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: spayOutcome.status === 409 ? 'conflict' : 'error',
              message: spayOutcome.error,
            });
            continue;
          }
          const spayStatus = spayOutcome.duplicate ? 'duplicate' : 'applied';
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: spayStatus,
            details: {
              reference: spayOutcome.payment.reference,
              verificationStatus: spayOutcome.payment.verificationStatus,
            },
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: spayStatus,
            serverId: spayOutcome.payment.id,
            message:
              spayOutcome.payment.verificationStatus === 'unverified'
                ? 'Synced as unverified — requires finance verification.'
                : undefined,
          });
          continue;
        }

        if (mutation.entityType === 'payments' && mutation.operation === 'create') {
          if (!hasPerm(['finance.manage', 'pos.transact'])) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires finance.manage or pos.transact permission.' });
            continue;
          }
          const parsedPay = paymentCreateSchema.safeParse({
            ...mutation.payload,
            clientMutationId: mutation.clientMutationId,
            isOffline: true,
          });
          if (!parsedPay.success) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Invalid offline payment payload.',
            });
            continue;
          }
          const outcome = await recordFinancialPayment({
            payload: parsedPay.data,
            user: req.appUser!,
            forceUnverifiedElectronic: true,
          });
          if (!outcome.payment) {
            const errMsg =
              'error' in outcome && typeof outcome.error === 'string'
                ? outcome.error
                : 'Unable to sync offline payment.';
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: errMsg,
            });
            continue;
          }
          const payStatus = outcome.duplicate ? 'duplicate' : 'applied';
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: payStatus,
            details: {
              paymentNumber: outcome.payment.paymentNumber,
              verificationStatus: outcome.payment.verificationStatus,
            },
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: payStatus,
            message:
              outcome.payment.verificationStatus === 'unverified'
                ? 'Synced as unverified — requires finance verification.'
                : undefined,
          });
          continue;
        }

        if (mutation.entityType === 'cash_movements' && mutation.operation === 'create') {
          if (!hasPerm(['finance.manage', 'pos.transact'])) {
            results.push({ clientMutationId: mutation.clientMutationId, status: 'error', message: 'Forbidden: requires finance.manage or pos.transact permission.' });
            continue;
          }
          const parsedMove = cashMovementSchema.safeParse({
            ...mutation.payload,
            clientMutationId: mutation.clientMutationId,
          });
          if (!parsedMove.success) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Invalid offline cash movement payload.',
            });
            continue;
          }
          const outcome = await postCashMovement({
            payload: parsedMove.data,
            user: req.appUser!,
          });
          if ('error' in outcome) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: outcome.error,
            });
            continue;
          }
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: outcome.duplicate ? 'duplicate' : 'applied',
          });
          continue;
        }

        if (mutation.entityType === 'farms' && mutation.operation === 'create') {
          const outcome = await handleOfflineFarmCreate({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            user: req.appUser!,
            payload: mutation.payload,
          });
          results.push({ clientMutationId: mutation.clientMutationId, ...outcome });
          continue;
        }

        if (mutation.entityType === 'farm_visits' && mutation.operation === 'create') {
          const outcome = await handleOfflineFarmVisitCreate({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            user: req.appUser!,
            payload: mutation.payload,
          });
          results.push({ clientMutationId: mutation.clientMutationId, ...outcome });
          continue;
        }

        if (mutation.entityType === 'herd_events' && mutation.operation === 'create') {
          const outcome = await handleOfflineHerdEventCreate({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            user: req.appUser!,
            payload: mutation.payload,
          });
          results.push({ clientMutationId: mutation.clientMutationId, ...outcome });
          continue;
        }

        if (mutation.entityType === 'follow_ups' && mutation.operation === 'create') {
          const outcome = await handleOfflineFollowUpCreate({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            user: req.appUser!,
            payload: mutation.payload,
          });
          results.push({ clientMutationId: mutation.clientMutationId, ...outcome });
          continue;
        }

        if (mutation.entityType === 'stock_transactions' && mutation.operation === 'create') {
          const outcome = await handleOfflineStockTransactionCreate({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            user: req.appUser!,
            payload: mutation.payload,
          });
          results.push({ clientMutationId: mutation.clientMutationId, ...outcome });
          continue;
        }

        if (mutation.entityType === 'appointments' && mutation.operation === 'create') {
          const outcome = await handleOfflineStaffAppointmentCreate({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            user: req.appUser!,
            payload: mutation.payload,
          });
          results.push({ clientMutationId: mutation.clientMutationId, ...outcome });
          continue;
        }

        // Strict immutability rules: financial records cannot be silently updated or deleted
        if (
          (mutation.entityType === 'invoices' ||
            mutation.entityType === 'sales' ||
            mutation.entityType === 'payments' ||
            mutation.entityType === 'expenses') &&
          (mutation.operation === 'update' || mutation.operation === 'delete')
        ) {
          await db.insert(syncLogs).values({
            clientMutationId: mutation.clientMutationId,
            deviceId,
            userId,
            entityType: mutation.entityType,
            operation: mutation.operation,
            status: 'conflict',
            details: { reason: 'financial_immutable_policy' },
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'conflict',
            message: 'Financial records are immutable. Use an official reversal entry instead of editing or deleting.',
          });
          continue;
        }

        // Offline notification read receipt
        if (mutation.entityType === 'notification_reads' && mutation.operation === 'create') {
          const notifId = Number(mutation.payload['notificationId']);
          if (Number.isInteger(notifId) && notifId > 0) {
            await db
              .insert(notificationReads)
              .values({ notificationId: notifId, userId })
              .onConflictDoNothing();
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'applied',
              serverId: notifId,
              message: 'Notification marked read.',
            });
            continue;
          }
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'error',
            message: 'Invalid notificationId for read receipt.',
          });
          continue;
        }

        // Offline important veterinary instruction sent by authorised staff
        if (mutation.entityType === 'vet_instructions' && mutation.operation === 'create') {
          if (
            !hasPerm('consultations.manage') &&
            !hasPerm('patients.manage') &&
            !hasPerm('customers.manage')
          ) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Forbidden: Missing permission to send veterinary instructions.',
            });
            continue;
          }
          const customerId = Number(mutation.payload['customerId']);
          const animalIdRaw = mutation.payload['animalId'];
          const animalId = animalIdRaw ? Number(animalIdRaw) : null;
          const title = String(mutation.payload['title'] ?? '').trim();
          const body = String(mutation.payload['message'] ?? '').trim();
          const severityRaw = String(mutation.payload['severity'] ?? 'warning');
          const severity =
            severityRaw === 'info' || severityRaw === 'urgent' ? severityRaw : 'warning';
          const channelsRaw = Array.isArray(mutation.payload['channels'])
            ? (mutation.payload['channels'] as string[])
            : ['in_app'];
          const allowedChannels = channelsRaw.filter((c): c is DeliveryChannel =>
            c === 'in_app' || c === 'email' || c === 'sms' || c === 'whatsapp',
          );
          if (!Number.isInteger(customerId) || customerId <= 0 || title.length < 3 || body.length < 5) {
            results.push({
              clientMutationId: mutation.clientMutationId,
              status: 'error',
              message: 'Invalid veterinary instruction payload.',
            });
            continue;
          }
          const created = await createNotification({
            clientMutationId: mutation.clientMutationId,
            recipientType: 'customer',
            recipientCustomerId: customerId,
            category: 'vet_instruction',
            severity,
            title,
            body,
            isConfidentialClinical: true,
            entityType: animalId ? 'animal' : 'customer',
            entityId: animalId ?? customerId,
            actionModule: animalId ? 'animals' : 'notifications',
            createdByUserId: userId,
            createdByName: actorName,
            requestedChannels: allowedChannels.length > 0 ? allowedChannels : ['in_app'],
          });
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: created.created ? 'applied' : 'duplicate',
            serverId: created.notificationId ?? undefined,
            message: created.created
              ? 'Veterinary instruction synced and queued for delivery.'
              : 'Veterinary instruction was already synced.',
          });
          continue;
        }

        // Prescriptions cannot be silently overwritten
        if (mutation.entityType === 'prescriptions' && mutation.operation === 'update') {
          results.push({
            clientMutationId: mutation.clientMutationId,
            status: 'conflict',
            message: 'Prescriptions are protected against silent overwrites. Create a formal amendment instead.',
          });
          continue;
        }

        await db.insert(syncLogs).values({
          clientMutationId: mutation.clientMutationId,
          deviceId,
          userId,
          entityType: mutation.entityType,
          operation: mutation.operation,
          status: 'conflict',
          details: { reason: 'Unsupported entity/operation combination' },
        });
        safeCreateNotification({
          dedupeKey: `staff:sync_failed:${mutation.clientMutationId}`,
          recipientType: 'staff_role',
          requiredPermission: 'dashboard.view',
          category: 'sync_failed',
          severity: 'warning',
          title: 'Sync Conflict Needs Review',
          body: `An offline ${mutation.entityType} (${mutation.operation}) record could not be applied automatically. Open Offline & Sync Center to review.`,
          entityType: 'sync_queue',
          actionModule: 'sync',
        });
        results.push({
          clientMutationId: mutation.clientMutationId,
          status: 'conflict',
          message: 'Unsupported offline operation for this entity.',
        });
      } catch (error) {
        console.error('Sync mutation failed:', mutation.clientMutationId, error);
        safeCreateNotification({
          dedupeKey: `staff:sync_error:${mutation.clientMutationId}`,
          recipientType: 'staff_role',
          requiredPermission: 'dashboard.view',
          category: 'sync_failed',
          severity: 'urgent',
          title: 'Failed Synchronisation Operation',
          body: `A ${mutation.entityType} (${mutation.operation}) sync failed on the server. Review in Offline & Sync Center.`,
          entityType: 'sync_queue',
          actionModule: 'sync',
        });
        results.push({
          clientMutationId: mutation.clientMutationId,
          status: 'error',
          message: 'Server error applying mutation',
        });
      }
    }

    res.json({ results });
  });

  app.get(
    '/api/sync/history',
    requireAuth,
    requirePermission(['settings.view', 'devices.manage', 'dashboard.view']),
    async (_req: AuthRequest, res) => {
      try {
        const logs = await db
          .select()
          .from(syncLogs)
          .orderBy(desc(syncLogs.createdAt))
          .limit(50);
        res.json({ logs });
      } catch (error) {
        console.error('Failed to fetch sync history:', error);
        res.status(500).json({ error: 'Unable to load synchronisation history.' });
      }
    },
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env['PORT'] ?? 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Hope Veterinary Services server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
