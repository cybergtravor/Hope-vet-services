/**
 * @fileoverview Public website content, service-request intake, the signed-in
 * profile endpoint and the admin CMS endpoints for blog, testimonials and settings.
 */
import { clinicToday } from '../lib/clinic-date.ts';
import crypto from 'crypto';
import { Router } from 'express';
import { and, desc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { blogPosts, products, serviceRequests, siteSettings, testimonials } from '../db/schema.ts';
import { getFoundationSummary } from '../db/users.ts';
import { issueFileAccessCookie } from '../server/file-access.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';

const router = Router();

const PUBLIC_SETTINGS_KEY = 'public_website_settings';

// Zod validation schemas protecting public intake, CMS writes, and offline sync batches.
export const serviceRequestSchema = z.object({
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

/**
 * Allows only relative paths (`/uploads/...`) or explicit `http:`/`https:` URLs to
 * prevent `javascript:` or `data:` XSS vectors from being stored in CMS settings.
 */
export function sanitizeOptionalUrl(value: string | null | undefined): string | null {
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

// --- Public CMS & Catalogue Routes ---
router.get('/public/catalog', async (req, res) => {
  try {
    const category = typeof req.query['category'] === 'string' ? req.query['category'].trim() : '';
    const todayIso = clinicToday();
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

router.get('/public/blog', async (_req, res) => {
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

router.get('/public/blog/:slug', async (req, res) => {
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

router.get('/public/testimonials', async (_req, res) => {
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

router.get('/public/settings', async (_req, res) => {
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
router.post('/service-requests', async (req, res) => {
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

    const compactDate = clinicToday().replace(/-/g, '');
    const refPrefix = data.requestKind === 'on_call' ? 'HVS-OC' : 'HVS-RQ';
    const bookingRef = `${refPrefix}-${compactDate}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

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
router.get('/auth/me', requireAuth, (req: AuthRequest, res) => {
  issueFileAccessCookie(res, req.appUser!.id);
  res.json({ user: req.appUser });
});

router.get(
  '/foundation/summary',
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

router.get(
  '/service-requests',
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

router.get('/admin/cms/blog', requireAuth, requireCmsRead, async (_req, res) => {
  try {
    const rows = await db.select().from(blogPosts).orderBy(desc(blogPosts.updatedAt));
    res.json({ posts: rows });
  } catch (error) {
    console.error('Failed to list CMS blog posts:', error);
    res.status(500).json({ error: 'Unable to load blog posts.' });
  }
});

router.post('/admin/cms/blog', requireAuth, requireCmsWrite, async (req, res) => {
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

router.patch('/admin/cms/blog/:id', requireAuth, requireCmsWrite, async (req, res) => {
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

router.delete('/admin/cms/blog/:id', requireAuth, requireCmsWrite, async (req, res) => {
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

router.get('/admin/cms/testimonials', requireAuth, requireCmsRead, async (_req, res) => {
  try {
    const rows = await db.select().from(testimonials).orderBy(desc(testimonials.createdAt));
    res.json({ testimonials: rows });
  } catch (error) {
    console.error('Failed to list testimonials:', error);
    res.status(500).json({ error: 'Unable to load testimonials.' });
  }
});

router.post('/admin/cms/testimonials', requireAuth, requireCmsWrite, async (req, res) => {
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

router.patch('/admin/cms/testimonials/:id', requireAuth, requireCmsWrite, async (req, res) => {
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

router.delete('/admin/cms/testimonials/:id', requireAuth, requireCmsWrite, async (req, res) => {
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

router.put('/admin/cms/settings', requireAuth, requireCmsWrite, async (req, res) => {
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

export default router;
