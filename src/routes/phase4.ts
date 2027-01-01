/**
 * @fileoverview Phase 4 API routes: public/admin veterinary service pages (`services_content`),
 * admin product catalogue management (`products`), and rate-limited public request photo uploads.
 *
 * Security notes:
 * - Public photo uploads (`/api/public/uploads/request-photo`) are rate-limited in memory
 *   to 10 uploads per IP per 15 minutes and validate allowed image MIME types.
 * - CMS service edits require `admin` or `veterinarian`; product catalogue edits also permit `pharmacist`.
 */
import { Router } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { products, servicesContent, stockTransactions } from '../db/schema.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import { hasValidFileSignature } from '../lib/upload-security.ts';

const router = Router();
const requireCmsView = requirePermission(['cms.view', 'cms.manage']);
const requireCms = requirePermission('cms.manage');
const requireCatalogView = requirePermission(['shop.view', 'pharmacy.view', 'shop.manage', 'pharmacy.manage']);
const requireCatalogRole = requirePermission(['shop.manage', 'pharmacy.manage']);

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Simple in-memory rate limit for public photo uploads (max 10 per IP per 15 min)
const uploadWindowMs = 15 * 60 * 1000;
const maxPublicUploads = 10;
const publicUploadHits = new Map<string, { count: number; resetAt: number }>();

function safeImageUrl(value: string | null | undefined): string | null {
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

function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const serviceInputSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(3)
    .max(120)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens only'),
  title: z.string().trim().min(2).max(160),
  category: z.string().trim().min(2).max(80).default('Veterinary Care'),
  summary: z.string().trim().min(5).max(500),
  description: z.string().trim().min(10).max(5000),
  animalsCovered: z.string().trim().min(2).max(400),
  whatToExpect: z.array(z.string().trim().min(2).max(300)).max(12).default([]),
  whenToSeekHelp: z.array(z.string().trim().min(2).max(300)).max(12).default([]),
  imageUrl: z.string().trim().min(1).max(500),
  relatedSlugs: z.array(z.string().trim().min(2).max(120)).max(6).default([]),
  isPublished: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const productInputSchema = z.object({
  sku: z.string().trim().min(2).max(60),
  name: z.string().trim().min(2).max(180),
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000).default(''),
  imageUrl: z.string().trim().max(500).nullable().optional(),
  unit: z.string().trim().min(1).max(60).default('unit'),
  costPriceUgx: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).default('0'),
  sellPriceUgx: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).default('0'),
  priceApproved: z.boolean().default(false),
  stockQty: z.number().int().min(0).max(1_000_000).default(0),
  reorderLevel: z.number().int().min(0).max(1_000_000).default(5),
  expiryDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD format')
    .nullable()
    .optional()
    .or(z.literal('')),
  batchNumber: z.string().trim().max(80).nullable().optional(),
  requiresPrescription: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

const requestPhotoUploadSchema = z.object({
  dataUrl: z.string().min(30).max(4_000_000),
});

// --- Public Services Endpoints ---
router.get('/public/services', async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(servicesContent)
      .where(eq(servicesContent.isPublished, true))
      .orderBy(asc(servicesContent.sortOrder), asc(servicesContent.id));
    res.json({ services: rows });
  } catch (error) {
    console.error('Failed to fetch public services:', error);
    res.status(500).json({ error: 'Unable to load veterinary services right now.' });
  }
});

router.get('/public/services/:slug', async (req, res) => {
  try {
    const slug = req.params.slug;
    const rows = await db
      .select()
      .from(servicesContent)
      .where(and(eq(servicesContent.slug, slug), eq(servicesContent.isPublished, true)))
      .limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    res.json({ service: rows[0] });
  } catch (error) {
    console.error('Failed to fetch service:', error);
    res.status(500).json({ error: 'Unable to load service details.' });
  }
});

// --- Public On-Call Photo Upload (JPEG / PNG / WebP, max 2MB, rate-limited) ---
router.post('/public/uploads/request-photo', (req, res) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = publicUploadHits.get(clientIp);
  if (entry && now < entry.resetAt) {
    if (entry.count >= maxPublicUploads) {
      res.status(429).json({ error: 'Too many photo uploads. Please try again later.' });
      return;
    }
    entry.count += 1;
  } else {
    publicUploadHits.set(clientIp, { count: 1, resetAt: now + uploadWindowMs });
  }

  const parsed = requestPhotoUploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid photo upload payload.' });
    return;
  }

  const match = parsed.data.dataUrl.match(
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/,
  );
  if (!match) {
    res.status(400).json({ error: 'Only JPEG, PNG, and WebP photographs are supported.' });
    return;
  }

  const mime = match[1];
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buffer = Buffer.from(match[2], 'base64');

  if (buffer.length > 2 * 1024 * 1024) {
    res.status(400).json({ error: 'Photograph must be 2 MB or smaller.' });
    return;
  }
  if (!hasValidFileSignature(buffer, mime)) {
    res.status(400).json({ error: 'Uploaded file does not match a valid JPEG, PNG, or WebP image.' });
    return;
  }

  const filename = `hv-req-${crypto.randomUUID()}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, path.basename(filename));
  try {
    fs.writeFileSync(fullPath, buffer);
    res.status(201).json({ url: `/uploads/${filename}` });
  } catch (error) {
    console.error('Failed to save request photo:', error);
    res.status(500).json({ error: 'Unable to save photograph.' });
  }
});

// --- Admin Services CRUD ---
router.get('/admin/services', requireAuth, requireCmsView, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(servicesContent)
      .orderBy(asc(servicesContent.sortOrder), asc(servicesContent.id));
    res.json({ services: rows });
  } catch (error) {
    console.error('Failed to list admin services:', error);
    res.status(500).json({ error: 'Unable to load services.' });
  }
});

router.post('/admin/services', requireAuth, requireCms, async (req, res) => {
  const parsed = serviceInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid service fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const cleanImage = safeImageUrl(parsed.data.imageUrl);
  if (!cleanImage) {
    res.status(400).json({ error: 'Please supply a valid image URL.' });
    return;
  }
  try {
    const [created] = await db
      .insert(servicesContent)
      .values({ ...parsed.data, imageUrl: cleanImage })
      .returning();
    res.status(201).json({ service: created });
  } catch (error) {
    console.error('Failed to create service:', error);
    res.status(500).json({ error: 'Unable to create service. Ensure the slug is unique.' });
  }
});

router.patch('/admin/services/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid service ID.' });
    return;
  }
  const parsed = serviceInputSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid service update', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const cleanImage =
      parsed.data.imageUrl !== undefined ? safeImageUrl(parsed.data.imageUrl) : undefined;
    if (parsed.data.imageUrl !== undefined && !cleanImage) {
      res.status(400).json({ error: 'Invalid image URL.' });
      return;
    }
    const [updated] = await db
      .update(servicesContent)
      .set({
        ...parsed.data,
        ...(cleanImage ? { imageUrl: cleanImage } : {}),
        updatedAt: new Date(),
      })
      .where(eq(servicesContent.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Service not found.' });
      return;
    }
    res.json({ service: updated });
  } catch (error) {
    console.error('Failed to update service:', error);
    res.status(500).json({ error: 'Unable to update service.' });
  }
});

router.delete('/admin/services/:id', requireAuth, requireCms, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid service ID.' });
    return;
  }
  try {
    await db.delete(servicesContent).where(eq(servicesContent.id, id));
    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to delete service:', error);
    res.status(500).json({ error: 'Unable to delete service.' });
  }
});

// --- Admin Products CRUD ---
router.get('/admin/products', requireAuth, requireCatalogView, async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(products)
      .orderBy(desc(products.updatedAt), asc(products.name));
    res.json({ products: rows });
  } catch (error) {
    console.error('Failed to list admin products:', error);
    res.status(500).json({ error: 'Unable to load products.' });
  }
});

router.post('/admin/products', requireAuth, requireCatalogRole, async (req: AuthRequest, res) => {
  const parsed = productInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const created = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(products)
        .values({
          sku: parsed.data.sku,
          name: parsed.data.name,
          category: parsed.data.category,
          description: parsed.data.description,
          imageUrl: safeImageUrl(parsed.data.imageUrl),
          unit: parsed.data.unit,
          costPriceUgx: String(parsed.data.costPriceUgx),
          sellPriceUgx: String(parsed.data.sellPriceUgx),
          priceApproved: parsed.data.priceApproved,
          stockQty: parsed.data.stockQty,
          reorderLevel: parsed.data.reorderLevel,
          expiryDate: parsed.data.expiryDate ? parsed.data.expiryDate : null,
          batchNumber: parsed.data.batchNumber?.trim() || null,
          requiresPrescription: parsed.data.requiresPrescription,
          isActive: parsed.data.isActive,
        })
        .returning();

      if (row.stockQty > 0) {
        await tx.insert(stockTransactions).values({
          productId: row.id,
          transactionType: 'adjustment',
          quantityChange: row.stockQty,
          balanceAfter: row.stockQty,
          unitCostUgx: String(parsed.data.costPriceUgx),
          reason: 'Opening stock recorded via CMS product catalogue',
          recordedByUserId: req.appUser?.id ?? null,
        });
      }
      return row;
    });
    res.status(201).json({ product: created });
  } catch (error) {
    console.error('Failed to create product:', error);
    res.status(500).json({ error: 'Unable to save product. Ensure the SKU is unique.' });
  }
});

router.patch('/admin/products/:id', requireAuth, requireCatalogRole, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  const parsed = productInputSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product update', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.sku !== undefined) patch['sku'] = parsed.data.sku;
    if (parsed.data.name !== undefined) patch['name'] = parsed.data.name;
    if (parsed.data.category !== undefined) patch['category'] = parsed.data.category;
    if (parsed.data.description !== undefined) patch['description'] = parsed.data.description;
    if (parsed.data.imageUrl !== undefined) patch['imageUrl'] = safeImageUrl(parsed.data.imageUrl);
    if (parsed.data.unit !== undefined) patch['unit'] = parsed.data.unit;
    if (parsed.data.costPriceUgx !== undefined) patch['costPriceUgx'] = String(parsed.data.costPriceUgx);
    if (parsed.data.sellPriceUgx !== undefined) patch['sellPriceUgx'] = String(parsed.data.sellPriceUgx);
    if (parsed.data.priceApproved !== undefined) patch['priceApproved'] = parsed.data.priceApproved;
    if (parsed.data.stockQty !== undefined) patch['stockQty'] = parsed.data.stockQty;
    if (parsed.data.reorderLevel !== undefined) patch['reorderLevel'] = parsed.data.reorderLevel;
    if (parsed.data.expiryDate !== undefined) patch['expiryDate'] = parsed.data.expiryDate || null;
    if (parsed.data.batchNumber !== undefined) patch['batchNumber'] = parsed.data.batchNumber?.trim() || null;
    if (parsed.data.requiresPrescription !== undefined) patch['requiresPrescription'] = parsed.data.requiresPrescription;
    if (parsed.data.isActive !== undefined) patch['isActive'] = parsed.data.isActive;

    const updated = await db.transaction(async (tx) => {
      const [current] = await tx.select().from(products).where(eq(products.id, id)).limit(1);
      if (!current) return null;

      const [row] = await tx
        .update(products)
        .set(patch)
        .where(eq(products.id, id))
        .returning();

      if (parsed.data.stockQty !== undefined && parsed.data.stockQty !== current.stockQty) {
        const delta = parsed.data.stockQty - current.stockQty;
        await tx.insert(stockTransactions).values({
          productId: id,
          transactionType: 'adjustment',
          quantityChange: delta,
          balanceAfter: parsed.data.stockQty,
          reason: 'Stock updated via CMS product catalogue',
          recordedByUserId: req.appUser?.id ?? null,
        });
      }
      return row;
    });
    if (!updated) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    res.json({ product: updated });
  } catch (error) {
    console.error('Failed to update product:', error);
    res.status(500).json({ error: 'Unable to update product.' });
  }
});

router.delete('/admin/products/:id', requireAuth, requireCatalogRole, async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  try {
    await db.delete(products).where(eq(products.id, id));
    res.json({ deleted: true });
  } catch (error) {
    console.error('Failed to delete product:', error);
    res.status(500).json({ error: 'Unable to delete product.' });
  }
});

export default router;
