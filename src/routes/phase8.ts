/**
 * @fileoverview Phase 8 API routes: pharmacy inventory, batch/expiry tracking, immutable
 * stock movement ledger, Point of Sale (POS) checkout, returns, suppliers, purchase orders
 * (GRNs), supplier payments, and pharmacy profitability/valuation reports.
 *
 * Data integrity warnings (preserve carefully):
 * - Every stock change MUST write a corresponding row in `stock_transactions` with
 *   `quantity_change` and `balance_after` so inventory audits remain reconstructable.
 * - Offline POS sales (`processPosCheckout`) use `clientMutationId` idempotency and raise
 *   visible `reconciliation_flag` warnings instead of silently rejecting completed field sales.
 * - Near-expiry alerts trigger within `NEAR_EXPIRY_DAYS` (60 days); expired batches are
 *   excluded from normal POS checkout selection.
 */
import crypto from 'crypto';
import express from 'express';
import { and, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { safeCreateNotification } from '../lib/notifications.ts';
import {
  animals,
  customers,
  invoiceItems,
  invoices,
  payments,
  prescriptions,
  productBatches,
  productCategories,
  products,
  purchaseItems,
  purchases,
  saleReturns,
  staffActivityLogs,
  stockTransactions,
  supplierPayments,
  suppliers,
  users,
} from '../db/schema.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import { recordClinicalAudit } from './phase7.ts';
import { inferRevenueStreamFromCategory, recalculateInvoiceTotals } from './phase9.ts';

const router = express.Router();

export const DEFAULT_PRODUCT_CATEGORIES = [
  { slug: 'veterinary_medicines', name: 'Veterinary medicines' },
  { slug: 'vaccines', name: 'Vaccines' },
  { slug: 'dewormers', name: 'Dewormers' },
  { slug: 'antibiotics', name: 'Antibiotics' },
  { slug: 'vitamins', name: 'Vitamins' },
  { slug: 'supplements', name: 'Supplements' },
  { slug: 'animal_feeds', name: 'Animal feeds' },
  { slug: 'poultry_feeds', name: 'Poultry feeds' },
  { slug: 'pet_products', name: 'Pet products' },
  { slug: 'livestock_equipment', name: 'Livestock equipment' },
  { slug: 'poultry_equipment', name: 'Poultry equipment' },
  { slug: 'hygiene_products', name: 'Hygiene products' },
  { slug: 'veterinary_instruments', name: 'Veterinary instruments' },
] as const;

const NEAR_EXPIRY_DAYS = 60;

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function daysBetween(fromIso: string, toIso: string): number {
  const d1 = new Date(`${fromIso}T00:00:00Z`).getTime();
  const d2 = new Date(`${toIso}T00:00:00Z`).getTime();
  return Math.floor((d2 - d1) / 86400000);
}

function parseId(raw: string | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function safeImageUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function actorLabel(req: AuthRequest): string {
  return req.appUser?.fullName?.trim() || req.appUser?.email || 'Staff';
}

function hasUserPerm(req: AuthRequest, perm: string): boolean {
  const perms = req.appUser?.permissions ?? [];
  return perms.includes(perm) || req.appUser?.role === 'admin' || req.appUser?.roleSlug === 'admin';
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function makeCode(prefix: string): string {
  const datePart = todayIso().replace(/-/g, '').slice(2);
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

async function logActivity(entry: {
  userId?: number | null;
  actorName: string;
  action: string;
  entityType: string;
  entityId?: number | string | null;
  summary: string;
}) {
  try {
    await db.insert(staffActivityLogs).values({
      userId: entry.userId ?? null,
      actorName: entry.actorName,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ? String(entry.entityId) : null,
      summary: entry.summary,
    });
  } catch {
    // Non-blocking audit write
  }
}

export async function ensureDefaultProductCategories(): Promise<void> {
  for (const cat of DEFAULT_PRODUCT_CATEGORIES) {
    await db
      .insert(productCategories)
      .values({ slug: cat.slug, name: cat.name, isSystem: true, isActive: true })
      .onConflictDoNothing({ target: productCategories.slug });
  }
}

function isSensitiveExpiryCategory(cat: string): boolean {
  const lower = cat.toLowerCase();
  return (
    lower.includes('medicine') ||
    lower.includes('vaccine') ||
    lower.includes('dewormer') ||
    lower.includes('antibiotic') ||
    lower.includes('vitamin') ||
    lower.includes('supplement')
  );
}

// --- Categories ---
router.get('/pharmacy/categories', requireAuth, requirePermission(['pharmacy.view', 'shop.view', 'pos.view', 'inventory.view']), async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(productCategories)
      .orderBy(productCategories.name);
    res.json({ categories: rows });
  } catch (err) {
    console.error('Failed to list product categories:', err);
    res.status(500).json({ error: 'Unable to load product categories.' });
  }
});

const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
});

router.post('/pharmacy/categories', requireAuth, requirePermission(['pharmacy.manage', 'shop.manage']), async (req: AuthRequest, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a valid category name.' });
    return;
  }
  const slug = slugify(parsed.data.name);
  if (!slug) {
    res.status(400).json({ error: 'Category name must contain letters or numbers.' });
    return;
  }
  try {
    const [created] = await db
      .insert(productCategories)
      .values({ slug, name: parsed.data.name, isSystem: false, isActive: true })
      .onConflictDoNothing({ target: productCategories.slug })
      .returning();
    if (!created) {
      res.status(409).json({ error: 'A category with that name already exists.' });
      return;
    }
    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create',
      entityType: 'product_category',
      entityId: created.id,
      summary: `Created product category "${created.name}"`,
    });
    res.status(201).json({ category: created });
  } catch (err) {
    console.error('Failed to create category:', err);
    res.status(500).json({ error: 'Unable to create category.' });
  }
});

// --- Products Catalogue ---
const productCreateSchema = z.object({
  name: z.string().trim().min(2).max(160),
  sku: z.string().trim().min(2).max(60),
  barcode: z.string().trim().max(80).optional().nullable(),
  category: z.string().trim().min(2).max(80),
  description: z.string().trim().max(2000).optional().default(''),
  unit: z.string().trim().min(1).max(40).default('unit'),
  costPriceUgx: z.union([z.number().nonnegative(), z.string().min(1)]).default('0'),
  sellPriceUgx: z.union([z.number().nonnegative(), z.string().min(1)]).default('0'),
  wholesalePriceUgx: z.union([z.number().nonnegative(), z.string()]).optional().default('0'),
  priceApproved: z.boolean().optional().default(false),
  stockQty: z.number().int().min(0).max(1000000).optional().default(0),
  reorderLevel: z.number().int().min(0).max(100000).optional().default(5),
  expiryDate: z.string().trim().max(20).optional().nullable(),
  batchNumber: z.string().trim().max(80).optional().nullable(),
  imageUrl: z.string().trim().max(500).optional().nullable(),
  requiresPrescription: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
});

router.get('/pharmacy/products', requireAuth, requirePermission(['pharmacy.view', 'shop.view', 'pos.view', 'inventory.view']), async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(products)
      .orderBy(products.category, products.name);
    res.json({ products: rows });
  } catch (err) {
    console.error('Failed to list pharmacy products:', err);
    res.status(500).json({ error: 'Unable to load product catalogue.' });
  }
});

router.post('/pharmacy/products', requireAuth, requirePermission(['pharmacy.manage', 'shop.manage']), async (req: AuthRequest, res) => {
  const parsed = productCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  try {
    const [created] = await db
      .insert(products)
      .values({
        name: d.name,
        sku: d.sku.toUpperCase(),
        barcode: d.barcode?.trim() ? d.barcode.trim() : null,
        category: d.category,
        description: d.description,
        unit: d.unit,
        costPriceUgx: String(Number(d.costPriceUgx) || 0),
        sellPriceUgx: String(Number(d.sellPriceUgx) || 0),
        wholesalePriceUgx: String(Number(d.wholesalePriceUgx) || 0),
        priceApproved: d.priceApproved,
        stockQty: d.stockQty,
        reorderLevel: d.reorderLevel,
        expiryDate: d.expiryDate?.trim() || null,
        batchNumber: d.batchNumber?.trim() || null,
        imageUrl: safeImageUrl(d.imageUrl),
        requiresPrescription: d.requiresPrescription,
        isActive: d.isActive,
      })
      .returning();

    if (d.stockQty > 0) {
      await db.insert(stockTransactions).values({
        productId: created.id,
        transactionType: 'purchase',
        quantityChange: d.stockQty,
        balanceAfter: d.stockQty,
        unitCostUgx: created.costPriceUgx,
        reason: 'Opening stock at product registration',
        reference: `OPEN-${created.sku}`,
        recordedByUserId: req.appUser?.id ?? null,
      });
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create',
      entityType: 'product',
      entityId: created.id,
      summary: `Registered product ${created.name} (${created.sku})`,
    });

    res.status(201).json({ product: created });
  } catch (err) {
    console.error('Failed to create product:', err);
    res.status(500).json({ error: 'Unable to register product. Check that SKU and barcode are unique.' });
  }
});

router.patch('/pharmacy/products/:id', requireAuth, requirePermission(['pharmacy.manage', 'shop.manage']), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  const parsed = productCreateSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid product update', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (d.name !== undefined) patch['name'] = d.name;
  if (d.sku !== undefined) patch['sku'] = d.sku.toUpperCase();
  if (d.barcode !== undefined) patch['barcode'] = d.barcode?.trim() ? d.barcode.trim() : null;
  if (d.category !== undefined) patch['category'] = d.category;
  if (d.description !== undefined) patch['description'] = d.description;
  if (d.unit !== undefined) patch['unit'] = d.unit;
  if (d.costPriceUgx !== undefined) patch['costPriceUgx'] = String(Number(d.costPriceUgx) || 0);
  if (d.sellPriceUgx !== undefined) patch['sellPriceUgx'] = String(Number(d.sellPriceUgx) || 0);
  if (d.wholesalePriceUgx !== undefined) patch['wholesalePriceUgx'] = String(Number(d.wholesalePriceUgx) || 0);
  if (d.priceApproved !== undefined) patch['priceApproved'] = d.priceApproved;
  if (d.reorderLevel !== undefined) patch['reorderLevel'] = d.reorderLevel;
  if (d.expiryDate !== undefined) patch['expiryDate'] = d.expiryDate?.trim() || null;
  if (d.batchNumber !== undefined) patch['batchNumber'] = d.batchNumber?.trim() || null;
  if (d.imageUrl !== undefined) patch['imageUrl'] = safeImageUrl(d.imageUrl);
  if (d.requiresPrescription !== undefined) patch['requiresPrescription'] = d.requiresPrescription;
  if (d.isActive !== undefined) patch['isActive'] = d.isActive;

  try {
    const [updated] = await db
      .update(products)
      .set(patch)
      .where(eq(products.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'update',
      entityType: 'product',
      entityId: updated.id,
      summary: `Updated product ${updated.name} (${updated.sku})`,
    });
    res.json({ product: updated });
  } catch (err) {
    console.error('Failed to update product:', err);
    res.status(500).json({ error: 'Unable to update product. Ensure SKU and barcode remain unique.' });
  }
});

// --- Batch Management ---
function decorateBatch<T extends { expiryDate: string; quantityRemaining: number }>(b: T, today: string) {
  const days = daysBetween(today, b.expiryDate);
  return {
    ...b,
    daysToExpiry: days,
    isExpired: days < 0,
    isNearExpiry: days >= 0 && days <= NEAR_EXPIRY_DAYS,
  };
}

router.get('/pharmacy/batches', requireAuth, requirePermission(['pharmacy.view', 'inventory.view', 'pos.view']), async (req, res) => {
  try {
    const productIdFilter = parseId(typeof req.query['productId'] === 'string' ? req.query['productId'] : undefined);
    const today = todayIso();
    const baseQuery = db
      .select({
        id: productBatches.id,
        productId: productBatches.productId,
        productName: products.name,
        productSku: products.sku,
        productCategory: products.category,
        supplierId: productBatches.supplierId,
        supplierName: suppliers.name,
        batchNumber: productBatches.batchNumber,
        manufacturingDate: productBatches.manufacturingDate,
        expiryDate: productBatches.expiryDate,
        purchasePriceUgx: productBatches.purchasePriceUgx,
        quantityReceived: productBatches.quantityReceived,
        quantityRemaining: productBatches.quantityRemaining,
        location: productBatches.location,
        isActive: productBatches.isActive,
        createdAt: productBatches.createdAt,
      })
      .from(productBatches)
      .leftJoin(products, eq(productBatches.productId, products.id))
      .leftJoin(suppliers, eq(productBatches.supplierId, suppliers.id));

    const rows = productIdFilter
      ? await baseQuery.where(eq(productBatches.productId, productIdFilter)).orderBy(productBatches.expiryDate)
      : await baseQuery.orderBy(productBatches.expiryDate).limit(300);

    res.json({ batches: rows.map((r) => decorateBatch(r, today)) });
  } catch (err) {
    console.error('Failed to list batches:', err);
    res.status(500).json({ error: 'Unable to load product batches.' });
  }
});

router.get('/pharmacy/batches/expiring', requireAuth, requirePermission(['pharmacy.view', 'inventory.view']), async (_req, res) => {
  try {
    const today = todayIso();
    const rows = await db
      .select({
        id: productBatches.id,
        productId: productBatches.productId,
        productName: products.name,
        productSku: products.sku,
        productCategory: products.category,
        supplierId: productBatches.supplierId,
        supplierName: suppliers.name,
        batchNumber: productBatches.batchNumber,
        manufacturingDate: productBatches.manufacturingDate,
        expiryDate: productBatches.expiryDate,
        purchasePriceUgx: productBatches.purchasePriceUgx,
        quantityReceived: productBatches.quantityReceived,
        quantityRemaining: productBatches.quantityRemaining,
        location: productBatches.location,
        isActive: productBatches.isActive,
        createdAt: productBatches.createdAt,
      })
      .from(productBatches)
      .leftJoin(products, eq(productBatches.productId, products.id))
      .leftJoin(suppliers, eq(productBatches.supplierId, suppliers.id))
      .where(sql`${productBatches.quantityRemaining} > 0`)
      .orderBy(productBatches.expiryDate);

    const decorated = rows.map((r) => decorateBatch(r, today));
    res.json({
      expired: decorated.filter((b) => b.isExpired),
      nearExpiry: decorated.filter((b) => b.isNearExpiry),
    });
  } catch (err) {
    console.error('Failed to load expiring batches:', err);
    res.status(500).json({ error: 'Unable to load expiry alerts.' });
  }
});

const batchCreateSchema = z.object({
  productId: z.number().int().positive(),
  supplierId: z.number().int().positive().nullable().optional(),
  batchNumber: z.string().trim().min(1).max(80),
  manufacturingDate: z.string().trim().max(20).nullable().optional(),
  expiryDate: z.string().trim().min(8).max(20),
  purchasePriceUgx: z.union([z.number().nonnegative(), z.string().min(1)]).default('0'),
  quantityReceived: z.number().int().positive().max(1000000),
  location: z.string().trim().min(2).max(80).default('Main Store'),
});

router.post('/pharmacy/batches', requireAuth, requirePermission(['pharmacy.manage', 'inventory.manage']), async (req: AuthRequest, res) => {
  const parsed = batchCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid batch fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  try {
    const result = await db.transaction(async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(eq(products.id, d.productId))
        .for('update')
        .limit(1);
      if (!prod) {
        return { error: 'Product not found.', status: 404 as const };
      }
      const [batch] = await tx
        .insert(productBatches)
        .values({
          productId: d.productId,
          supplierId: d.supplierId ?? null,
          batchNumber: d.batchNumber,
          manufacturingDate: d.manufacturingDate || null,
          expiryDate: d.expiryDate,
          purchasePriceUgx: String(Number(d.purchasePriceUgx) || Number(prod.costPriceUgx) || 0),
          quantityReceived: d.quantityReceived,
          quantityRemaining: d.quantityReceived,
          location: d.location,
        })
        .returning();

      const [updatedProd] = await tx
        .update(products)
        .set({
          stockQty: sql`${products.stockQty} + ${d.quantityReceived}`,
          batchNumber: prod.batchNumber || d.batchNumber,
          expiryDate:
            !prod.expiryDate || (d.expiryDate >= todayIso() && d.expiryDate < prod.expiryDate)
              ? d.expiryDate
              : prod.expiryDate,
          costPriceUgx: Number(d.purchasePriceUgx) > 0 ? String(Number(d.purchasePriceUgx)) : prod.costPriceUgx,
          updatedAt: new Date(),
        })
        .where(eq(products.id, d.productId))
        .returning({ stockQty: products.stockQty });

      const nextQty = updatedProd.stockQty;

      await tx.insert(stockTransactions).values({
        productId: d.productId,
        batchId: batch.id,
        transactionType: 'purchase',
        quantityChange: d.quantityReceived,
        balanceAfter: nextQty,
        unitCostUgx: batch.purchasePriceUgx,
        toLocation: d.location,
        reason: 'Batch stock received',
        reference: `BATCH-${d.batchNumber}`,
        recordedByUserId: req.appUser?.id ?? null,
      });

      return { batch, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'receive_batch',
      entityType: 'product_batch',
      entityId: result.batch.id,
      summary: `Received batch ${d.batchNumber} (${d.quantityReceived} units, exp ${d.expiryDate})`,
    });
    res.status(201).json({ batch: decorateBatch(result.batch, todayIso()) });
  } catch (err) {
    console.error('Failed to create batch:', err);
    res.status(500).json({ error: 'Unable to record product batch.' });
  }
});

// --- Auditable Stock Ledger & Valuation ---
router.get('/pharmacy/stock/ledger', requireAuth, requirePermission(['inventory.view', 'pharmacy.view']), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: stockTransactions.id,
        productId: stockTransactions.productId,
        productName: products.name,
        productSku: products.sku,
        batchId: stockTransactions.batchId,
        batchNumber: productBatches.batchNumber,
        transactionType: stockTransactions.transactionType,
        quantityChange: stockTransactions.quantityChange,
        balanceAfter: stockTransactions.balanceAfter,
        unitCostUgx: stockTransactions.unitCostUgx,
        fromLocation: stockTransactions.fromLocation,
        toLocation: stockTransactions.toLocation,
        reason: stockTransactions.reason,
        reference: stockTransactions.reference,
        notes: stockTransactions.notes,
        recordedByName: users.fullName,
        createdAt: stockTransactions.createdAt,
      })
      .from(stockTransactions)
      .leftJoin(products, eq(stockTransactions.productId, products.id))
      .leftJoin(productBatches, eq(stockTransactions.batchId, productBatches.id))
      .leftJoin(users, eq(stockTransactions.recordedByUserId, users.id))
      .orderBy(desc(stockTransactions.createdAt))
      .limit(200);

    res.json({ movements: rows });
  } catch (err) {
    console.error('Failed to load stock ledger:', err);
    res.status(500).json({ error: 'Unable to load stock movement ledger.' });
  }
});

const stockAdjustSchema = z.object({
  productId: z.number().int().positive(),
  batchId: z.number().int().positive().nullable().optional(),
  transactionType: z.enum([
    'purchase',
    'adjustment',
    'expired',
    'return',
    'transfer',
    'damaged',
    'stocktake',
  ]),
  quantity: z.number().int().refine((n) => n !== 0, 'Quantity must be non-zero'),
  fromLocation: z.string().trim().max(80).nullable().optional(),
  toLocation: z.string().trim().max(80).nullable().optional(),
  reason: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(500).nullable().optional(),
  reference: z.string().trim().max(80).nullable().optional(),
});

router.post('/pharmacy/stock/adjust', requireAuth, requirePermission(['inventory.manage', 'pharmacy.manage']), async (req: AuthRequest, res) => {
  const parsed = stockAdjustSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid stock movement', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  try {
    const result = await db.transaction(async (tx) => {
      const [prod] = await tx
        .select()
        .from(products)
        .where(eq(products.id, d.productId))
        .for('update')
        .limit(1);
      if (!prod) return { error: 'Product not found.', status: 404 as const };

      let delta = d.quantity;
      if (d.transactionType === 'expired' || d.transactionType === 'damaged') {
        delta = -Math.abs(d.quantity);
      } else if (d.transactionType === 'purchase' || d.transactionType === 'return') {
        delta = Math.abs(d.quantity);
      } else if (d.transactionType === 'transfer') {
        delta = 0; // Transfer moves location without changing total company stock
      } else if (d.transactionType === 'stocktake') {
        // quantity passed is counted physical total when >= 0
        if (d.quantity < 0) return { error: 'Counted stock-take quantity cannot be negative.', status: 400 as const };
        delta = d.quantity - prod.stockQty;
      }

      if (prod.stockQty + delta < 0) {
        return { error: `Stock cannot go below 0 (current: ${prod.stockQty}).`, status: 409 as const };
      }

      if (d.batchId) {
        const [batch] = await tx
          .select()
          .from(productBatches)
          .where(and(eq(productBatches.id, d.batchId), eq(productBatches.productId, d.productId)))
          .for('update')
          .limit(1);
        if (!batch) return { error: 'Selected batch does not match product.', status: 400 as const };
        if (d.transactionType === 'transfer') {
          await tx
            .update(productBatches)
            .set({ location: d.toLocation || batch.location, updatedAt: new Date() })
            .where(eq(productBatches.id, batch.id));
        } else if (delta !== 0) {
          const cond =
            delta < 0
              ? and(eq(productBatches.id, batch.id), gte(productBatches.quantityRemaining, Math.abs(delta)))
              : eq(productBatches.id, batch.id);
          const updatedBatch = await tx
            .update(productBatches)
            .set({ quantityRemaining: sql`${productBatches.quantityRemaining} + ${delta}`, updatedAt: new Date() })
            .where(cond)
            .returning({ quantityRemaining: productBatches.quantityRemaining });
          if (updatedBatch.length === 0) {
            return { error: `Batch only has ${batch.quantityRemaining} units remaining.`, status: 409 as const };
          }
        }
      }

      let nextQty = prod.stockQty;
      if (delta !== 0) {
        const cond =
          delta < 0
            ? and(eq(products.id, d.productId), gte(products.stockQty, Math.abs(delta)))
            : eq(products.id, d.productId);
        const updatedProd = await tx
          .update(products)
          .set({ stockQty: sql`${products.stockQty} + ${delta}`, updatedAt: new Date() })
          .where(cond)
          .returning({ stockQty: products.stockQty });
        if (updatedProd.length === 0) {
          return { error: `Stock cannot go below 0 (current: ${prod.stockQty}).`, status: 409 as const };
        }
        nextQty = updatedProd[0].stockQty;
      }

      const [movement] = await tx
        .insert(stockTransactions)
        .values({
          productId: d.productId,
          batchId: d.batchId ?? null,
          transactionType: d.transactionType,
          quantityChange: delta,
          balanceAfter: nextQty,
          unitCostUgx: prod.costPriceUgx,
          fromLocation: d.fromLocation || null,
          toLocation: d.toLocation || null,
          reason: d.reason,
          reference: d.reference || makeCode('STK'),
          notes: d.notes || null,
          recordedByUserId: req.appUser?.id ?? null,
        })
        .returning();

      return { movement, nextQty, productName: prod.name, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: d.transactionType,
      entityType: 'stock_transaction',
      entityId: result.movement.id,
      summary: `${d.transactionType} on ${result.productName}: ${result.movement.quantityChange >= 0 ? '+' : ''}${result.movement.quantityChange} (bal ${result.nextQty})`,
    });

    res.status(201).json({ movement: result.movement, balanceAfter: result.nextQty });
  } catch (err) {
    console.error('Failed to adjust stock:', err);
    res.status(500).json({ error: 'Unable to record stock movement.' });
  }
});

router.get('/pharmacy/stock/valuation', requireAuth, requirePermission(['inventory.view', 'finance.view', 'reports.view']), async (_req, res) => {
  try {
    const prods = await db.select().from(products).where(eq(products.isActive, true)).orderBy(products.name);
    let totalUnits = 0;
    let costValueUgx = 0;
    let retailValueUgx = 0;
    const items = prods.map((p) => {
      const cost = Number(p.costPriceUgx) || 0;
      const sell = Number(p.sellPriceUgx) || 0;
      const cv = Math.max(0, p.stockQty) * cost;
      const rv = Math.max(0, p.stockQty) * sell;
      totalUnits += Math.max(0, p.stockQty);
      costValueUgx += cv;
      retailValueUgx += rv;
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        stockQty: p.stockQty,
        reorderLevel: p.reorderLevel,
        costPriceUgx: cost,
        sellPriceUgx: sell,
        costValueUgx: cv,
        retailValueUgx: rv,
      };
    });
    res.json({
      valuation: {
        totalSkus: prods.length,
        totalUnits,
        costValueUgx,
        retailValueUgx,
        potentialMarginUgx: retailValueUgx - costValueUgx,
        lowStockCount: prods.filter((p) => p.stockQty <= p.reorderLevel).length,
        items,
      },
    });
  } catch (err) {
    console.error('Failed to compute stock valuation:', err);
    res.status(500).json({ error: 'Unable to compute stock valuation.' });
  }
});

// --- Batch-Aware Prescription Dispensing (with strict expiry & RBAC guard) ---
router.get('/pharmacy/prescriptions/pending', requireAuth, requirePermission(['prescriptions.view', 'pharmacy.view']), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: prescriptions.id,
        consultationId: prescriptions.consultationId,
        animalId: prescriptions.animalId,
        animalName: animals.tagOrName,
        animalCode: animals.animalCode,
        ownerName: customers.fullName,
        productId: prescriptions.productId,
        productName: products.name,
        productStockQty: products.stockQty,
        productRequiresPrescription: products.requiresPrescription,
        medicationName: prescriptions.medicationName,
        strength: prescriptions.strength,
        dosage: prescriptions.dosage,
        route: prescriptions.route,
        frequency: prescriptions.frequency,
        duration: prescriptions.duration,
        quantity: prescriptions.quantity,
        dispensedQty: prescriptions.dispensedQty,
        batchId: prescriptions.batchId,
        batchNumber: prescriptions.batchNumber,
        expiryDate: prescriptions.expiryDate,
        instructions: prescriptions.instructions,
        status: prescriptions.status,
        prescribedByName: prescriptions.prescribedByName,
        requiresVetAuth: prescriptions.requiresVetAuth,
        authorizedByUserId: prescriptions.authorizedByUserId,
        authorizedByName: prescriptions.authorizedByName,
        authorizedAt: prescriptions.authorizedAt,
        dispensedByName: prescriptions.dispensedByName,
        dispensedAt: prescriptions.dispensedAt,
        createdAt: prescriptions.createdAt,
      })
      .from(prescriptions)
      .leftJoin(products, eq(prescriptions.productId, products.id))
      .leftJoin(animals, eq(prescriptions.animalId, animals.id))
      .leftJoin(customers, eq(animals.customerId, customers.id))
      .where(inArray(prescriptions.status, ['pending', 'dispensed']))
      .orderBy(desc(prescriptions.createdAt))
      .limit(100);

    res.json({ prescriptions: rows });
  } catch (err) {
    console.error('Failed to load pharmacy prescriptions:', err);
    res.status(500).json({ error: 'Unable to load prescriptions queue.' });
  }
});

const dispenseBatchSchema = z.object({
  batchId: z.number().int().positive().nullable().optional(),
  dispensedQty: z.number().int().positive().max(100000).optional(),
  productId: z.number().int().positive().nullable().optional(),
});

router.post(
  '/pharmacy/prescriptions/:id/dispense-batch',
  requireAuth,
  requirePermission(['prescriptions.manage', 'pharmacy.manage']),
  async (req: AuthRequest, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid prescription ID.' });
      return;
    }
    const parsed = dispenseBatchSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid dispensing payload.' });
      return;
    }
    const today = todayIso();
    const staffName = actorLabel(req);

    try {
      const result = await db.transaction(async (tx) => {
        const [rx] = await tx
          .select()
          .from(prescriptions)
          .where(eq(prescriptions.id, id))
          .for('update')
          .limit(1);
        if (!rx) return { error: 'Prescription not found.', status: 404 as const };
        if (rx.status !== 'pending') {
          return { error: `Prescription cannot be dispensed because its status is ${rx.status}.`, status: 409 as const };
        }
        if (rx.requiresVetAuth && !rx.authorizedAt) {
          return {
            error: 'Blocked: This controlled medication requires veterinary authorisation before it can be dispensed.',
            status: 409 as const,
          };
        }

        const effectiveProductId = parsed.data.productId ?? rx.productId;
        const qty = parsed.data.dispensedQty ?? rx.quantity;
        let usedBatchNumber: string | null = null;
        let usedExpiryDate: string | null = null;
        let usedBatchId: number | null = parsed.data.batchId ?? null;

        if (effectiveProductId) {
          const [prod] = await tx
            .select()
            .from(products)
            .where(eq(products.id, effectiveProductId))
            .for('update')
            .limit(1);
          if (!prod) return { error: 'Linked pharmacy product not found.', status: 404 as const };

          if (prod.requiresPrescription && !rx.authorizedAt) {
            return {
              error: `Blocked: ${prod.name} requires veterinary authorisation before it can be dispensed.`,
              status: 409 as const,
            };
          }

          if (usedBatchId) {
            const [batch] = await tx
              .select()
              .from(productBatches)
              .where(and(eq(productBatches.id, usedBatchId), eq(productBatches.productId, effectiveProductId)))
              .for('update')
              .limit(1);
            if (!batch) return { error: 'Selected batch does not belong to this product.', status: 400 as const };
            if (batch.expiryDate < today) {
              return {
                error: `Blocked: Batch ${batch.batchNumber} expired on ${batch.expiryDate} and cannot be dispensed.`,
                status: 409 as const,
              };
            }
            const updatedBatch = await tx
              .update(productBatches)
              .set({ quantityRemaining: sql`${productBatches.quantityRemaining} - ${qty}`, updatedAt: new Date() })
              .where(and(eq(productBatches.id, batch.id), gte(productBatches.quantityRemaining, qty)))
              .returning({ quantityRemaining: productBatches.quantityRemaining });
            if (updatedBatch.length === 0) {
              return {
                error: `Insufficient quantity in batch ${batch.batchNumber} (${batch.quantityRemaining} available).`,
                status: 409 as const,
              };
            }
            usedBatchNumber = batch.batchNumber;
            usedExpiryDate = batch.expiryDate;
          } else {
            // Check product expiry if no explicit batch selected
            if (prod.expiryDate && prod.expiryDate < today) {
              return {
                error: `Blocked: ${prod.name} expired on ${prod.expiryDate}. Select a non-expired batch or quarantine expired stock.`,
                status: 409 as const,
              };
            }
            usedBatchNumber = prod.batchNumber ?? null;
            usedExpiryDate = prod.expiryDate ?? null;
          }

          const updatedProd = await tx
            .update(products)
            .set({ stockQty: sql`${products.stockQty} - ${qty}`, updatedAt: new Date() })
            .where(and(eq(products.id, effectiveProductId), gte(products.stockQty, qty)))
            .returning();
          if (updatedProd.length === 0) {
            return { error: 'Insufficient total product stock to dispense.', status: 409 as const };
          }

          await tx.insert(stockTransactions).values({
            productId: effectiveProductId,
            batchId: usedBatchId,
            transactionType: 'dispensed',
            quantityChange: -qty,
            balanceAfter: updatedProd[0].stockQty,
            unitCostUgx: prod.costPriceUgx,
            reason: 'Prescription dispensed',
            reference: `RX-${rx.id}`,
            notes: `Dispensed by ${staffName}${usedBatchNumber ? ` (Batch ${usedBatchNumber})` : ''}`,
            recordedByUserId: req.appUser?.id ?? null,
          });
        }

        const [updatedRx] = await tx
          .update(prescriptions)
          .set({
            productId: effectiveProductId ?? null,
            dispensedQty: qty,
            batchId: usedBatchId,
            batchNumber: usedBatchNumber,
            expiryDate: usedExpiryDate,
            dispensedByUserId: req.appUser?.id ?? null,
            dispensedByName: staffName,
            dispensedAt: new Date(),
            status: 'dispensed',
            version: rx.version + 1,
          })
          .where(eq(prescriptions.id, id))
          .returning();

        return { prescription: updatedRx, previousStatus: rx.status, previousDispensedQty: rx.dispensedQty, status: 200 as const };
      });

      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }

      await recordClinicalAudit({
        entityType: 'prescription',
        entityId: id,
        animalId: result.prescription.animalId,
        action: 'dispensed',
        previousSnapshot: { status: result.previousStatus, dispensedQty: result.previousDispensedQty },
        newSnapshot: {
          status: result.prescription.status,
          dispensedQty: result.prescription.dispensedQty,
          batchNumber: result.prescription.batchNumber,
          dispensedByName: result.prescription.dispensedByName,
        },
        reason: 'Dispensed via pharmacy queue',
        user: req.appUser,
      });

      await logActivity({
        userId: req.appUser?.id,
        actorName: staffName,
        action: 'dispense',
        entityType: 'prescription',
        entityId: id,
        summary: `Dispensed ${result.prescription.dispensedQty} of ${result.prescription.medicationName}${result.prescription.batchNumber ? ` (Batch ${result.prescription.batchNumber})` : ''}`,
      });

      res.json({ prescription: result.prescription });
    } catch (err) {
      console.error('Failed to dispense prescription with batch:', err);
      res.status(500).json({ error: 'Unable to dispense prescription.' });
    }
  },
);

// --- POS Catalog & Shared Transactional Checkout ---
router.get('/pos/catalog', requireAuth, requirePermission(['pos.view', 'pharmacy.view', 'shop.view']), async (_req, res) => {
  try {
    const today = todayIso();
    const prods = await db
      .select()
      .from(products)
      .where(eq(products.isActive, true))
      .orderBy(products.category, products.name);

    const batches = await db
      .select()
      .from(productBatches)
      .where(and(eq(productBatches.isActive, true), sql`${productBatches.quantityRemaining} > 0`))
      .orderBy(productBatches.expiryDate);

    const byProduct = new Map<number, typeof batches>();
    for (const b of batches) {
      const list = byProduct.get(b.productId) ?? [];
      list.push(b);
      byProduct.set(b.productId, list);
    }

    const catalog = prods.map((p) => {
      const pBatches = (byProduct.get(p.id) ?? []).map((b) => decorateBatch(b, today));
      const usableBatches = pBatches.filter((b) => !b.isExpired);
      const hasExpiredOnly =
        (pBatches.length > 0 && usableBatches.length === 0) ||
        (pBatches.length === 0 &&
          Boolean(p.expiryDate && p.expiryDate < today) &&
          isSensitiveExpiryCategory(p.category));
      return {
        ...p,
        availableBatches: pBatches.map((b) => ({
          id: b.id,
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate,
          quantityRemaining: b.quantityRemaining,
          location: b.location,
          isExpired: b.isExpired,
          isNearExpiry: b.isNearExpiry,
        })),
        hasExpiredOnly,
      };
    });

    res.json({ products: catalog });
  } catch (err) {
    console.error('Failed to load POS catalog:', err);
    res.status(500).json({ error: 'Unable to load POS product catalogue.' });
  }
});

export const posCheckoutSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  customerId: z.number().int().positive().nullable().optional(),
  paymentMethod: z.enum(['cash', 'mtn_momo', 'airtel_money', 'bank', 'card', 'credit']),
  paymentReference: z.string().trim().max(120).optional().nullable(),
  discountUgx: z.number().min(0).max(100000000).optional().default(0),
  amountTenderedUgx: z.number().min(0).max(1000000000).optional().default(0),
  creditApprovedBy: z.string().trim().max(120).optional().nullable(),
  rxOverrideReason: z.string().trim().max(300).optional().nullable(),
  prescriptionId: z.number().int().positive().nullable().optional(),
  isOfflineSale: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        batchId: z.number().int().positive().nullable().optional(),
        pricingTier: z.enum(['retail', 'wholesale']).optional().default('retail'),
        quantity: z.number().int().positive().max(100000),
        discountUgx: z.number().min(0).max(100000000).optional().default(0),
      }),
    )
    .min(1)
    .max(100),
});

export async function processPosCheckout(params: {
  payload: z.infer<typeof posCheckoutSchema>;
  user: {
    id: number;
    fullName?: string | null;
    email: string;
    role: string;
    roleSlug?: string;
    permissions?: string[];
  };
  allowNegativeForOfflineSync?: boolean;
}): Promise<
  | { status: 200 | 201; duplicate: boolean; pendingVerification?: boolean; invoice: Record<string, unknown>; items: Array<Record<string, unknown>>; reconciliationWarning?: string | null }
  | { status: 400 | 403 | 404 | 409; error: string }
> {
  const { payload, user, allowNegativeForOfflineSync = false } = params;
  const today = todayIso();
  const perms = user.permissions ?? [];
  const isAdmin = user.role === 'admin' || user.roleSlug === 'admin';
  const canDispenseRx =
    isAdmin ||
    perms.includes('prescriptions.manage') ||
    perms.includes('pharmacy.manage') ||
    user.role === 'veterinarian' ||
    user.role === 'pharmacist';
  const canApproveCredit =
    isAdmin ||
    perms.includes('finance.manage') ||
    user.roleSlug === 'accountant' ||
    user.roleSlug === 'veterinarian';

  if (payload.clientMutationId) {
    const existing = await db
      .select()
      .from(invoices)
      .where(eq(invoices.clientMutationId, payload.clientMutationId))
      .limit(1);
    if (existing.length > 0) {
      const existingItems = await db
        .select()
        .from(invoiceItems)
        .where(eq(invoiceItems.invoiceId, existing[0].id));
      return {
        status: 200,
        duplicate: true,
        invoice: existing[0] as unknown as Record<string, unknown>,
        items: existingItems as unknown as Array<Record<string, unknown>>,
      };
    }
  }

  if (payload.paymentMethod === 'credit') {
    if (!payload.customerId) {
      return { status: 400, error: 'Credit sales require selecting a registered customer.' };
    }
    if (!allowNegativeForOfflineSync && !canApproveCredit && !payload.creditApprovedBy?.trim()) {
      return { status: 403, error: 'Credit sales require approval from an administrator, veterinarian, or accountant.' };
    }
  }

  const cashierName = user.fullName?.trim() || user.email;

  return db.transaction(async (tx) => {
    const reconciliationNotes: string[] = [];
    let subtotalUgx = 0;
    const preparedItems: Array<{
      productId: number;
      batchId: number | null;
      batchNumber: string | null;
      revenueStream: string;
      description: string;
      pricingTier: 'retail' | 'wholesale';
      quantity: number;
      costPriceUgx: number;
      unitPriceUgx: number;
      discountUgx: number;
      lineTotalUgx: number;
      nextProductQty: number;
    }> = [];

    // Sort cart items by productId (then batchId) ascending so concurrent multi-item checkouts acquire locks in deterministic order and avoid deadlocks.
    const sortedItems = [...payload.items].sort((a, b) => {
      if (a.productId !== b.productId) return a.productId - b.productId;
      return (a.batchId ?? 0) - (b.batchId ?? 0);
    });

    for (const line of sortedItems) {
      const [prod] = await tx
        .select()
        .from(products)
        .where(eq(products.id, line.productId))
        .for('update')
        .limit(1);
      if (!prod) {
        throw Object.assign(new Error(`Product #${line.productId} was not found.`), { httpStatus: 404 });
      }
      if (!prod.isActive && !allowNegativeForOfflineSync) {
        throw Object.assign(new Error(`${prod.name} is inactive and cannot be sold.`), { httpStatus: 409 });
      }

      if (prod.requiresPrescription) {
        if (!canDispenseRx && !allowNegativeForOfflineSync) {
          throw Object.assign(
            new Error(`Restricted item: ${prod.name} requires a veterinarian or pharmacy attendant to dispense.`),
            { httpStatus: 403 },
          );
        }
        if (payload.prescriptionId) {
          const [rx] = await tx
            .select()
            .from(prescriptions)
            .where(eq(prescriptions.id, payload.prescriptionId))
            .limit(1);
          if (!rx) {
            if (!allowNegativeForOfflineSync) {
              throw Object.assign(new Error(`Prescription #${payload.prescriptionId} was not found.`), { httpStatus: 404 });
            }
          } else if ((rx.requiresVetAuth || prod.requiresPrescription) && !rx.authorizedAt) {
            if (!allowNegativeForOfflineSync) {
              throw Object.assign(
                new Error(`Prescription #${rx.id} requires veterinary authorisation before ${prod.name} can be sold.`),
                { httpStatus: 409 },
              );
            }
            reconciliationNotes.push(`Offline Rx #${rx.id} sold without vet authorisation for ${prod.name}`);
          }
        } else if (!payload.rxOverrideReason || payload.rxOverrideReason.trim().length < 4) {
          if (!allowNegativeForOfflineSync) {
            throw Object.assign(
              new Error(`Prescription-only item (${prod.name}) requires a Prescription ID or clinical authorisation note.`),
              { httpStatus: 400 },
            );
          }
          reconciliationNotes.push(`Offline Rx item sold without linked Rx ID: ${prod.name}`);
        }
      }

      let usedBatchId: number | null = line.batchId ?? null;
      let usedBatchNumber: string | null = prod.batchNumber ?? null;

      if (usedBatchId) {
        const [batch] = await tx
          .select()
          .from(productBatches)
          .where(and(eq(productBatches.id, usedBatchId), eq(productBatches.productId, prod.id)))
          .for('update')
          .limit(1);
        if (!batch) {
          throw Object.assign(new Error(`Batch #${usedBatchId} not found for ${prod.name}.`), { httpStatus: 400 });
        }
        if (batch.expiryDate < today) {
          if (!allowNegativeForOfflineSync) {
            throw Object.assign(
              new Error(`Blocked: Batch ${batch.batchNumber} of ${prod.name} expired on ${batch.expiryDate}.`),
              { httpStatus: 409 },
            );
          }
          reconciliationNotes.push(`Expired batch ${batch.batchNumber} synced from offline sale (${prod.name}).`);
        }
        if (allowNegativeForOfflineSync) {
          if (batch.quantityRemaining < line.quantity) {
            reconciliationNotes.push(`Offline sale exceeded batch ${batch.batchNumber} stock for ${prod.name}.`);
          }
          await tx
            .update(productBatches)
            .set({ quantityRemaining: sql`GREATEST(0, ${productBatches.quantityRemaining} - ${line.quantity})`, updatedAt: new Date() })
            .where(eq(productBatches.id, batch.id));
        } else {
          const updatedBatch = await tx
            .update(productBatches)
            .set({ quantityRemaining: sql`${productBatches.quantityRemaining} - ${line.quantity}`, updatedAt: new Date() })
            .where(and(eq(productBatches.id, batch.id), gte(productBatches.quantityRemaining, line.quantity)))
            .returning({ quantityRemaining: productBatches.quantityRemaining });
          if (updatedBatch.length === 0) {
            throw Object.assign(
              new Error(`Batch ${batch.batchNumber} only has ${batch.quantityRemaining} units remaining.`),
              { httpStatus: 409 },
            );
          }
        }
        usedBatchNumber = batch.batchNumber;
      } else if (isSensitiveExpiryCategory(prod.category) && prod.expiryDate && prod.expiryDate < today) {
        if (!allowNegativeForOfflineSync) {
          throw Object.assign(
            new Error(`Blocked: ${prod.name} is expired (${prod.expiryDate}) and cannot be sold.`),
            { httpStatus: 409 },
          );
        }
        reconciliationNotes.push(`Offline sale included expired product ${prod.name} (${prod.expiryDate}).`);
      }

      const unitPriceUgx =
        line.pricingTier === 'wholesale' && Number(prod.wholesalePriceUgx) > 0
          ? Number(prod.wholesalePriceUgx)
          : Number(prod.sellPriceUgx);
      const costPriceUgx = Number(prod.costPriceUgx) || 0;
      const rawLine = unitPriceUgx * line.quantity;
      const lineDiscount = Math.min(rawLine, Math.max(0, line.discountUgx));
      const lineTotalUgx = Math.max(0, rawLine - lineDiscount);
      subtotalUgx += lineTotalUgx;

      let nextQty = prod.stockQty - line.quantity;
      if (allowNegativeForOfflineSync) {
        if (prod.stockQty < line.quantity) {
          reconciliationNotes.push(
            `Stock discrepancy for ${prod.name}: sold ${line.quantity} offline, only ${prod.stockQty} was on hand.`,
          );
        }
        const [updatedProd] = await tx
          .update(products)
          .set({ stockQty: sql`${products.stockQty} - ${line.quantity}`, updatedAt: new Date() })
          .where(eq(products.id, prod.id))
          .returning({ stockQty: products.stockQty });
        nextQty = updatedProd.stockQty;
      } else {
        const updatedProd = await tx
          .update(products)
          .set({ stockQty: sql`${products.stockQty} - ${line.quantity}`, updatedAt: new Date() })
          .where(and(eq(products.id, prod.id), gte(products.stockQty, line.quantity)))
          .returning({ stockQty: products.stockQty });
        if (updatedProd.length === 0) {
          throw Object.assign(
            new Error(`Insufficient stock for ${prod.name} (available: ${prod.stockQty}).`),
            { httpStatus: 409 },
          );
        }
        nextQty = updatedProd[0].stockQty;
      }

      preparedItems.push({
        productId: prod.id,
        batchId: usedBatchId,
        batchNumber: usedBatchNumber,
        revenueStream: inferRevenueStreamFromCategory(prod.category),
        description: prod.name,
        pricingTier: line.pricingTier,
        quantity: line.quantity,
        costPriceUgx,
        unitPriceUgx,
        discountUgx: lineDiscount,
        lineTotalUgx,
        nextProductQty: nextQty,
      });
    }

    const orderDiscount = Math.min(subtotalUgx, Math.max(0, payload.discountUgx));
    const totalUgx = Math.max(0, subtotalUgx - orderDiscount);
    const isCredit = payload.paymentMethod === 'credit';
    const isElectronic = ['mtn_momo', 'airtel_money', 'bank', 'card'].includes(payload.paymentMethod);
    const tendered = isCredit ? 0 : payload.amountTenderedUgx > 0 ? payload.amountTenderedUgx : totalUgx;
    const changeUgx = isCredit ? 0 : Math.max(0, tendered - totalUgx);
    const paymentAttemptedUgx = isCredit ? 0 : Math.min(totalUgx, tendered);
    // Electronic payments MUST stay unverified until confirmed by provider or authorised staff; do NOT reduce invoice balance or mark invoice paid yet.
    const verifiedPaidUgx = isCredit || isElectronic ? 0 : paymentAttemptedUgx;
    const outstandingUgx = Math.max(0, totalUgx - verifiedPaidUgx);
    const invoiceStatus =
      isCredit || isElectronic || verifiedPaidUgx <= 0
        ? 'unpaid'
        : verifiedPaidUgx >= totalUgx
          ? 'paid'
          : 'partial';
    const pendingVerification = !isCredit && isElectronic && paymentAttemptedUgx > 0;

    const noteParts = [
      payload.notes?.trim() || '',
      payload.prescriptionId ? `Rx #${payload.prescriptionId}` : '',
      payload.rxOverrideReason?.trim() ? `Rx Auth: ${payload.rxOverrideReason.trim()}` : '',
      pendingVerification ? 'Electronic payment pending verification' : '',
    ].filter(Boolean);

    const [createdInvoice] = await tx
      .insert(invoices)
      .values({
        clientMutationId: payload.clientMutationId || null,
        invoiceNumber: makeCode('INV'),
        invoiceType: isCredit ? 'credit_sale' : 'sale',
        customerId: payload.customerId ?? null,
        issuedByUserId: user.id,
        cashierUserId: user.id,
        cashierName,
        issueDate: today,
        subtotalUgx: String(subtotalUgx),
        discountUgx: String(orderDiscount),
        totalUgx: String(totalUgx),
        amountPaidUgx: String(verifiedPaidUgx),
        outstandingUgx: String(outstandingUgx),
        amountTenderedUgx: String(tendered),
        changeUgx: String(changeUgx),
        paymentMethod: payload.paymentMethod,
        creditApprovedBy: isCredit ? payload.creditApprovedBy?.trim() || cashierName : null,
        status: invoiceStatus,
        reconciliationFlag: reconciliationNotes.length > 0,
        reconciliationNote: reconciliationNotes.length > 0 ? reconciliationNotes.join(' | ') : null,
        isOfflineSale: payload.isOfflineSale || allowNegativeForOfflineSync,
        notes: noteParts.length > 0 ? noteParts.join(' · ') : null,
      })
      .returning();

    const createdItems = [];
    for (const item of preparedItems) {
      const [insertedItem] = await tx
        .insert(invoiceItems)
        .values({
          invoiceId: createdInvoice.id,
          productId: item.productId,
          batchId: item.batchId,
          batchNumber: item.batchNumber,
          revenueStream: item.revenueStream,
          description: item.description,
          pricingTier: item.pricingTier,
          quantity: item.quantity,
          costPriceUgx: String(item.costPriceUgx),
          unitPriceUgx: String(item.unitPriceUgx),
          discountUgx: String(item.discountUgx),
          lineTotalUgx: String(item.lineTotalUgx),
        })
        .returning();
      createdItems.push(insertedItem);

      await tx.insert(stockTransactions).values({
        productId: item.productId,
        batchId: item.batchId,
        transactionType: 'sale',
        quantityChange: -item.quantity,
        balanceAfter: item.nextProductQty,
        unitCostUgx: String(item.costPriceUgx),
        reason: payload.isOfflineSale ? 'Offline POS sale synced' : 'POS sale',
        reference: createdInvoice.invoiceNumber,
        notes: `Sold by ${cashierName}`,
        recordedByUserId: user.id,
      });
    }

    if (!isCredit && paymentAttemptedUgx > 0) {
      const isOff = Boolean(payload.isOfflineSale || allowNegativeForOfflineSync);
      const verifyStatus = isElectronic ? 'unverified' : 'verified';
      await tx.insert(payments).values({
        paymentNumber: makeCode('PAY'),
        invoiceId: createdInvoice.id,
        customerId: payload.customerId ?? null,
        paymentDate: today,
        amountUgx: String(paymentAttemptedUgx),
        paymentMethod: payload.paymentMethod,
        reference: payload.paymentReference?.trim() || null,
        verificationStatus: verifyStatus,
        verifiedByUserId: verifyStatus === 'verified' ? user.id : null,
        verifiedByName: verifyStatus === 'verified' ? cashierName : null,
        verifiedAt: verifyStatus === 'verified' ? new Date() : null,
        isOffline: isOff,
        recordedByUserId: user.id,
        recordedByName: cashierName,
        notes: `POS checkout ${createdInvoice.invoiceNumber}${payload.notes?.trim() ? ` · ${payload.notes.trim()}` : ''}`,
      });
    }

    return {
      status: 201 as const,
      duplicate: false,
      pendingVerification,
      invoice: createdInvoice as unknown as Record<string, unknown>,
      items: createdItems as unknown as Array<Record<string, unknown>>,
      reconciliationWarning: reconciliationNotes.length > 0 ? reconciliationNotes.join(' | ') : null,
    };
  }).catch((err: unknown) => {
    const httpErr = err as { httpStatus?: number; message?: string };
    if (httpErr.httpStatus) {
      return {
        status: httpErr.httpStatus as 400 | 403 | 404 | 409,
        error: httpErr.message || 'Unable to complete POS sale.',
      };
    }
    throw err;
  });
}

router.post('/pos/checkout', requireAuth, requirePermission('pos.transact'), async (req: AuthRequest, res) => {
  const parsed = posCheckoutSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid POS checkout payload', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const result = await processPosCheckout({
      payload: parsed.data,
      user: req.appUser!,
      allowNegativeForOfflineSync: false,
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'pos_sale',
      entityType: 'invoice',
      entityId: String(result.invoice['id']),
      summary: `POS sale ${String(result.invoice['invoiceNumber'])} — UGX ${Number(result.invoice['totalUgx']).toLocaleString()}`,
    });
    if (!result.duplicate) {
      const custId = Number(result.invoice['customerId']);
      const invId = Number(result.invoice['id']);
      const invNum = String(result.invoice['invoiceNumber'] ?? '');
      const totalAmt = Number(result.invoice['totalUgx'] ?? 0);
      if (Number.isInteger(custId) && custId > 0) {
        safeCreateNotification({
          dedupeKey: `cust:invoice:${invId}`,
          recipientType: 'customer',
          recipientCustomerId: custId,
          category: 'invoice_created',
          severity: 'info',
          title: `Pharmacy Receipt / Invoice ${invNum}`,
          body: `Your purchase (${invNum}) totalling UGX ${totalAmt.toLocaleString()} has been recorded.${result.pendingVerification ? ' Electronic payment is awaiting staff verification.' : ''}`,
          entityType: 'invoice',
          entityId: invId,
          actionModule: 'finance',
          requestedChannels: ['email', 'sms', 'whatsapp'],
        });
        if (!result.pendingVerification && Number(result.invoice['amountPaidUgx'] ?? 0) > 0) {
          safeCreateNotification({
            dedupeKey: `cust:pos_receipt:${invId}`,
            recipientType: 'customer',
            recipientCustomerId: custId,
            category: 'payment_receipt',
            severity: 'info',
            title: `Payment Receipt (${invNum})`,
            body: `Thank you for your payment of UGX ${Number(result.invoice['amountPaidUgx']).toLocaleString()} for ${invNum}.`,
            entityType: 'invoice',
            entityId: invId,
            actionModule: 'finance',
            requestedChannels: ['email', 'sms', 'whatsapp'],
          });
        }
      }
      // Check sold products immediately for low-stock alerts
      const soldIds = parsed.data.items.map((it) => it.productId).filter((pid) => pid > 0);
      if (soldIds.length > 0) {
        const checkRows = await db
          .select({ id: products.id, name: products.name, stockQty: products.stockQty, reorderLevel: products.reorderLevel })
          .from(products)
          .where(inArray(products.id, soldIds));
        const todayKey = new Date().toISOString().slice(0, 10);
        for (const p of checkRows) {
          if (p.stockQty <= p.reorderLevel) {
            safeCreateNotification({
              dedupeKey: `staff:low_stock:${p.id}:${todayKey}`,
              recipientType: 'staff_role',
              requiredPermission: 'inventory.view',
              category: 'low_inventory',
              severity: p.stockQty <= 0 ? 'urgent' : 'warning',
              title: p.stockQty <= 0 ? `Out of Stock: ${p.name}` : `Low Stock: ${p.name}`,
              body: `${p.name} has ${p.stockQty} unit(s) remaining (reorder threshold: ${p.reorderLevel}).`,
              entityType: 'product',
              entityId: p.id,
              actionModule: 'inventory',
            });
          }
        }
      }
    }
    res.status(result.status).json(result);
  } catch (err) {
    console.error('POS checkout failed:', err);
    res.status(500).json({ error: 'Unable to process POS sale.' });
  }
});

router.get('/pos/invoices', requireAuth, requirePermission(['pos.view', 'finance.view', 'reports.view']), async (req, res) => {
  try {
    const reconciliationOnly = req.query['reconciliationOnly'] === 'true';
    const invRows = reconciliationOnly
      ? await db
          .select({
            id: invoices.id,
            clientMutationId: invoices.clientMutationId,
            invoiceNumber: invoices.invoiceNumber,
            invoiceType: invoices.invoiceType,
            customerId: invoices.customerId,
            customerName: customers.fullName,
            customerPhone: customers.phone,
            cashierUserId: invoices.cashierUserId,
            cashierName: invoices.cashierName,
            issueDate: invoices.issueDate,
            subtotalUgx: invoices.subtotalUgx,
            discountUgx: invoices.discountUgx,
            totalUgx: invoices.totalUgx,
            amountPaidUgx: invoices.amountPaidUgx,
            amountTenderedUgx: invoices.amountTenderedUgx,
            changeUgx: invoices.changeUgx,
            paymentMethod: invoices.paymentMethod,
            creditApprovedBy: invoices.creditApprovedBy,
            status: invoices.status,
            reconciliationFlag: invoices.reconciliationFlag,
            reconciliationNote: invoices.reconciliationNote,
            isOfflineSale: invoices.isOfflineSale,
            notes: invoices.notes,
            createdAt: invoices.createdAt,
          })
          .from(invoices)
          .leftJoin(customers, eq(invoices.customerId, customers.id))
          .where(eq(invoices.reconciliationFlag, true))
          .orderBy(desc(invoices.createdAt))
          .limit(100)
      : await db
          .select({
            id: invoices.id,
            clientMutationId: invoices.clientMutationId,
            invoiceNumber: invoices.invoiceNumber,
            invoiceType: invoices.invoiceType,
            customerId: invoices.customerId,
            customerName: customers.fullName,
            customerPhone: customers.phone,
            cashierUserId: invoices.cashierUserId,
            cashierName: invoices.cashierName,
            issueDate: invoices.issueDate,
            subtotalUgx: invoices.subtotalUgx,
            discountUgx: invoices.discountUgx,
            totalUgx: invoices.totalUgx,
            amountPaidUgx: invoices.amountPaidUgx,
            amountTenderedUgx: invoices.amountTenderedUgx,
            changeUgx: invoices.changeUgx,
            paymentMethod: invoices.paymentMethod,
            creditApprovedBy: invoices.creditApprovedBy,
            status: invoices.status,
            reconciliationFlag: invoices.reconciliationFlag,
            reconciliationNote: invoices.reconciliationNote,
            isOfflineSale: invoices.isOfflineSale,
            notes: invoices.notes,
            createdAt: invoices.createdAt,
          })
          .from(invoices)
          .leftJoin(customers, eq(invoices.customerId, customers.id))
          .orderBy(desc(invoices.createdAt))
          .limit(120);

    const invIds = invRows.map((i) => i.id);
    const items =
      invIds.length > 0
        ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invIds))
        : [];
    const itemsMap = new Map<number, typeof items>();
    for (const item of items) {
      const list = itemsMap.get(item.invoiceId) ?? [];
      list.push(item);
      itemsMap.set(item.invoiceId, list);
    }

    res.json({
      invoices: invRows.map((inv) => ({
        ...inv,
        items: itemsMap.get(inv.id) ?? [],
      })),
    });
  } catch (err) {
    console.error('Failed to list POS invoices:', err);
    res.status(500).json({ error: 'Unable to load invoices.' });
  }
});

router.patch('/pos/invoices/:id/resolve-reconciliation', requireAuth, requirePermission(['inventory.manage', 'finance.manage']), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }
  try {
    const [updated] = await db
      .update(invoices)
      .set({ reconciliationFlag: false, updatedAt: new Date() })
      .where(eq(invoices.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'reconcile',
      entityType: 'invoice',
      entityId: id,
      summary: `Resolved stock reconciliation warning on ${updated.invoiceNumber}`,
    });
    res.json({ invoice: updated });
  } catch (err) {
    console.error('Failed to resolve reconciliation flag:', err);
    res.status(500).json({ error: 'Unable to update reconciliation status.' });
  }
});

// --- Returns & Refunds ---
router.get('/pos/returns', requireAuth, requirePermission(['pos.view', 'finance.view']), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: saleReturns.id,
        invoiceId: saleReturns.invoiceId,
        invoiceNumber: invoices.invoiceNumber,
        returnNumber: saleReturns.returnNumber,
        returnDate: saleReturns.returnDate,
        reason: saleReturns.reason,
        refundMethod: saleReturns.refundMethod,
        refundAmountUgx: saleReturns.refundAmountUgx,
        processedByName: saleReturns.processedByName,
        restocked: saleReturns.restocked,
        itemsJson: saleReturns.itemsJson,
        createdAt: saleReturns.createdAt,
      })
      .from(saleReturns)
      .leftJoin(invoices, eq(saleReturns.invoiceId, invoices.id))
      .orderBy(desc(saleReturns.createdAt))
      .limit(100);
    res.json({ returns: rows });
  } catch (err) {
    console.error('Failed to list returns:', err);
    res.status(500).json({ error: 'Unable to load returns and refunds.' });
  }
});

const saleReturnSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  reason: z.string().trim().min(3).max(300),
  refundMethod: z.enum(['cash', 'mtn_momo', 'airtel_money', 'bank', 'card', 'store_credit']).default('cash'),
  restock: z.boolean().default(true),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive().nullable().optional(),
        batchId: z.number().int().positive().nullable().optional(),
        description: z.string().trim().min(1).max(200),
        quantity: z.number().int().positive().max(100000),
        refundUgx: z.number().min(0).max(100000000),
      }),
    )
    .min(1),
});

router.post('/pos/invoices/:id/return', requireAuth, requirePermission(['pos.transact', 'finance.manage']), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid invoice ID.' });
    return;
  }
  const parsed = saleReturnSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid return payload', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  const staffName = actorLabel(req);

  try {
    if (d.clientMutationId) {
      const existingRet = await db
        .select()
        .from(saleReturns)
        .where(eq(saleReturns.clientMutationId, d.clientMutationId))
        .limit(1);
      if (existingRet.length > 0) {
        res.status(200).json({ saleReturn: existingRet[0], duplicate: true });
        return;
      }
    }

    const result = await db.transaction(async (tx) => {
      const [inv] = await tx
        .select()
        .from(invoices)
        .where(eq(invoices.id, id))
        .for('update')
        .limit(1);
      if (!inv) return { error: 'Invoice not found.', status: 404 as const };
      if (inv.status === 'void' || inv.isReversed) {
        return { error: 'Cannot process a return against a voided or reversed invoice.', status: 409 as const };
      }

      const priorReturns = await tx
        .select({ refundAmountUgx: saleReturns.refundAmountUgx })
        .from(saleReturns)
        .where(eq(saleReturns.invoiceId, id));
      const priorRefunded = priorReturns.reduce((s, r) => s + (Number(r.refundAmountUgx) || 0), 0);
      const refundTotal = d.items.reduce((sum, i) => sum + i.refundUgx, 0);
      const invoiceTotal = Number(inv.totalUgx) || 0;
      if (priorRefunded + refundTotal > invoiceTotal + 0.01) {
        return {
          error: `Refund total (UGX ${refundTotal.toLocaleString()}) exceeds remaining refundable amount (UGX ${Math.max(0, invoiceTotal - priorRefunded).toLocaleString()}).`,
          status: 409 as const,
        };
      }

      const returnNumber = makeCode('RET');

      const [created] = await tx
        .insert(saleReturns)
        .values({
          clientMutationId: d.clientMutationId || null,
          invoiceId: id,
          returnNumber,
          returnDate: todayIso(),
          reason: d.reason,
          refundMethod: d.refundMethod,
          refundAmountUgx: String(refundTotal),
          processedByUserId: req.appUser?.id ?? null,
          processedByName: staffName,
          restocked: d.restock,
          itemsJson: d.items.map((i) => ({
            productId: i.productId ?? null,
            batchId: i.batchId ?? null,
            description: i.description,
            quantity: i.quantity,
            refundUgx: i.refundUgx,
          })),
        })
        .returning();

      if (d.restock) {
        const sortedItems = [...d.items].sort((a, b) => (a.productId ?? 0) - (b.productId ?? 0));
        for (const item of sortedItems) {
          if (!item.productId) continue;
          const [prod] = await tx
            .select()
            .from(products)
            .where(eq(products.id, item.productId))
            .for('update')
            .limit(1);
          if (!prod) continue;
          const [updatedProd] = await tx
            .update(products)
            .set({ stockQty: sql`${products.stockQty} + ${item.quantity}`, updatedAt: new Date() })
            .where(eq(products.id, prod.id))
            .returning({ stockQty: products.stockQty });
          if (item.batchId) {
            await tx
              .update(productBatches)
              .set({ quantityRemaining: sql`${productBatches.quantityRemaining} + ${item.quantity}`, updatedAt: new Date() })
              .where(eq(productBatches.id, item.batchId));
          }
          await tx.insert(stockTransactions).values({
            productId: prod.id,
            batchId: item.batchId ?? null,
            transactionType: 'return',
            quantityChange: item.quantity,
            balanceAfter: updatedProd.stockQty,
            unitCostUgx: prod.costPriceUgx,
            reason: `Customer return (${d.reason})`,
            reference: returnNumber,
            notes: `Refund from ${inv.invoiceNumber}`,
            recordedByUserId: req.appUser?.id ?? null,
          });
        }
      }

      // Record an auditable negative payment reversal when verified payments exist for this invoice
      const currentPaid = Number(inv.amountPaidUgx) || 0;
      const reversibleRefund = Math.min(refundTotal, Math.max(0, currentPaid));
      if (reversibleRefund > 0) {
        const methodForLedger = d.refundMethod === 'store_credit' ? 'credit' : d.refundMethod;
        await tx.insert(payments).values({
          paymentNumber: makeCode('REF'),
          invoiceId: id,
          customerId: inv.customerId,
          paymentDate: todayIso(),
          amountUgx: String(-reversibleRefund),
          paymentMethod: methodForLedger,
          reference: returnNumber,
          verificationStatus: 'verified',
          verifiedByUserId: req.appUser?.id ?? null,
          verifiedByName: staffName,
          verifiedAt: new Date(),
          isReversal: true,
          reversalReason: `Refund ${returnNumber}: ${d.reason}`,
          recordedByUserId: req.appUser?.id ?? null,
          recordedByName: staffName,
          notes: `Return reversal against ${inv.invoiceNumber}`,
        });
        await recalculateInvoiceTotals(tx, id);
      }

      if (priorRefunded + refundTotal >= invoiceTotal) {
        await tx.update(invoices).set({ status: 'void', updatedAt: new Date() }).where(eq(invoices.id, id));
      }

      return { saleReturn: created, invoiceNumber: inv.invoiceNumber, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: staffName,
      action: 'sale_return',
      entityType: 'sale_return',
      entityId: result.saleReturn.id,
      summary: `Return ${result.saleReturn.returnNumber} for ${result.invoiceNumber} (UGX ${Number(result.saleReturn.refundAmountUgx).toLocaleString()})`,
    });

    res.status(201).json({ saleReturn: result.saleReturn });
  } catch (err) {
    console.error('Failed to process return:', err);
    res.status(500).json({ error: 'Unable to process sale return.' });
  }
});

// --- Suppliers, Purchase Orders, GRNs & Supplier Payments ---
const supplierSchema = z.object({
  name: z.string().trim().min(2).max(160),
  contactPerson: z.string().trim().max(120).optional().default(''),
  phone: z.string().trim().min(7).max(40),
  email: z.string().trim().email().max(160).optional().or(z.literal('')).nullable(),
  location: z.string().trim().max(200).optional().default(''),
  category: z.string().trim().max(100).optional().default('Veterinary supplies'),
  creditTerms: z.string().trim().max(100).optional().default('Cash on delivery'),
  notes: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional().default(true),
});

router.get('/pharmacy/suppliers', requireAuth, requirePermission(['suppliers.view', 'purchases.view', 'inventory.view']), async (_req, res) => {
  try {
    const rows = await db.select().from(suppliers).orderBy(suppliers.name);
    res.json({ suppliers: rows });
  } catch (err) {
    console.error('Failed to list suppliers:', err);
    res.status(500).json({ error: 'Unable to load suppliers.' });
  }
});

router.post('/pharmacy/suppliers', requireAuth, requirePermission('suppliers.manage'), async (req: AuthRequest, res) => {
  const parsed = supplierSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid supplier fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const [created] = await db
      .insert(suppliers)
      .values({
        name: parsed.data.name,
        contactPerson: parsed.data.contactPerson,
        phone: parsed.data.phone,
        email: parsed.data.email?.trim() || null,
        location: parsed.data.location,
        category: parsed.data.category,
        creditTerms: parsed.data.creditTerms,
        notes: parsed.data.notes || null,
        isActive: parsed.data.isActive,
      })
      .returning();
    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create',
      entityType: 'supplier',
      entityId: created.id,
      summary: `Added supplier ${created.name}`,
    });
    res.status(201).json({ supplier: created });
  } catch (err) {
    console.error('Failed to create supplier:', err);
    res.status(500).json({ error: 'Unable to save supplier.' });
  }
});

router.get('/pharmacy/purchases', requireAuth, requirePermission(['purchases.view', 'suppliers.view']), async (_req, res) => {
  try {
    const poRows = await db
      .select({
        id: purchases.id,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        referenceNumber: purchases.referenceNumber,
        grnNumber: purchases.grnNumber,
        supplierInvoiceNumber: purchases.supplierInvoiceNumber,
        purchaseDate: purchases.purchaseDate,
        receivedDate: purchases.receivedDate,
        totalUgx: purchases.totalUgx,
        amountPaidUgx: purchases.amountPaidUgx,
        paymentStatus: purchases.paymentStatus,
        status: purchases.status,
        notes: purchases.notes,
        createdAt: purchases.createdAt,
      })
      .from(purchases)
      .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .orderBy(desc(purchases.createdAt))
      .limit(100);

    const poIds = poRows.map((p) => p.id);
    const items =
      poIds.length > 0
        ? await db
            .select({
              id: purchaseItems.id,
              purchaseId: purchaseItems.purchaseId,
              productId: purchaseItems.productId,
              productName: products.name,
              productSku: products.sku,
              batchNumber: purchaseItems.batchNumber,
              manufacturingDate: purchaseItems.manufacturingDate,
              expiryDate: purchaseItems.expiryDate,
              quantityOrdered: purchaseItems.quantityOrdered,
              quantityReceived: purchaseItems.quantityReceived,
              unitCostUgx: purchaseItems.unitCostUgx,
              lineTotalUgx: purchaseItems.lineTotalUgx,
            })
            .from(purchaseItems)
            .leftJoin(products, eq(purchaseItems.productId, products.id))
            .where(inArray(purchaseItems.purchaseId, poIds))
        : [];
    const itemsMap = new Map<number, typeof items>();
    for (const item of items) {
      const list = itemsMap.get(item.purchaseId) ?? [];
      list.push(item);
      itemsMap.set(item.purchaseId, list);
    }

    res.json({
      purchases: poRows.map((po) => ({ ...po, items: itemsMap.get(po.id) ?? [] })),
    });
  } catch (err) {
    console.error('Failed to load purchase orders:', err);
    res.status(500).json({ error: 'Unable to load purchase orders.' });
  }
});

const purchaseCreateSchema = z.object({
  supplierId: z.number().int().positive(),
  supplierInvoiceNumber: z.string().trim().max(80).optional().nullable(),
  purchaseDate: z.string().trim().min(8).max(20).optional(),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.number().int().positive(),
        quantityOrdered: z.number().int().positive().max(1000000),
        unitCostUgx: z.number().nonnegative().max(100000000),
      }),
    )
    .min(1),
});

router.post('/pharmacy/purchases', requireAuth, requirePermission('purchases.manage'), async (req: AuthRequest, res) => {
  const parsed = purchaseCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid purchase order', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  try {
    const result = await db.transaction(async (tx) => {
      const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, d.supplierId)).limit(1);
      if (!sup) return { error: 'Supplier not found.', status: 404 as const };

      const totalUgx = d.items.reduce((sum, i) => sum + i.quantityOrdered * i.unitCostUgx, 0);
      const [po] = await tx
        .insert(purchases)
        .values({
          supplierId: d.supplierId,
          referenceNumber: makeCode('PO'),
          supplierInvoiceNumber: d.supplierInvoiceNumber || null,
          purchaseDate: d.purchaseDate || todayIso(),
          totalUgx: String(totalUgx),
          amountPaidUgx: '0',
          paymentStatus: 'unpaid',
          status: 'ordered',
          notes: d.notes || null,
          recordedByUserId: req.appUser?.id ?? null,
        })
        .returning();

      for (const line of d.items) {
        await tx.insert(purchaseItems).values({
          purchaseId: po.id,
          productId: line.productId,
          quantityOrdered: line.quantityOrdered,
          quantityReceived: 0,
          unitCostUgx: String(line.unitCostUgx),
          lineTotalUgx: String(line.quantityOrdered * line.unitCostUgx),
        });
      }

      return { purchase: po, supplierName: sup.name, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create_po',
      entityType: 'purchase',
      entityId: result.purchase.id,
      summary: `Created PO ${result.purchase.referenceNumber} for ${result.supplierName} (UGX ${Number(result.purchase.totalUgx).toLocaleString()})`,
    });
    res.status(201).json({ purchase: result.purchase });
  } catch (err) {
    console.error('Failed to create purchase order:', err);
    res.status(500).json({ error: 'Unable to create purchase order.' });
  }
});

const grnReceiveSchema = z.object({
  supplierInvoiceNumber: z.string().trim().max(80).optional().nullable(),
  receivedDate: z.string().trim().min(8).max(20).optional(),
  items: z
    .array(
      z.object({
        purchaseItemId: z.number().int().positive(),
        quantityReceived: z.number().int().positive().max(1000000),
        batchNumber: z.string().trim().min(1).max(80),
        manufacturingDate: z.string().trim().max(20).nullable().optional(),
        expiryDate: z.string().trim().min(8).max(20),
        location: z.string().trim().max(80).optional().default('Main Store'),
      }),
    )
    .min(1),
});

router.post('/pharmacy/purchases/:id/receive', requireAuth, requirePermission('purchases.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid purchase ID.' });
    return;
  }
  const parsed = grnReceiveSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid GRN receipt data', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  try {
    const result = await db.transaction(async (tx) => {
      const [po] = await tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, id))
        .for('update')
        .limit(1);
      if (!po) return { error: 'Purchase order not found.', status: 404 as const };
      if (po.status === 'received') return { error: 'Purchase order has already been fully received.', status: 409 as const };

      const grnNumber = po.grnNumber || makeCode('GRN');
      let addedValueUgx = 0;
      const today = todayIso();

      for (const line of d.items) {
        const [pi] = await tx
          .select()
          .from(purchaseItems)
          .where(and(eq(purchaseItems.id, line.purchaseItemId), eq(purchaseItems.purchaseId, id)))
          .for('update')
          .limit(1);
        if (!pi) continue;

        await tx
          .update(purchaseItems)
          .set({
            quantityReceived: pi.quantityReceived + line.quantityReceived,
            batchNumber: line.batchNumber,
            manufacturingDate: line.manufacturingDate || null,
            expiryDate: line.expiryDate,
          })
          .where(eq(purchaseItems.id, pi.id));

        const [batch] = await tx
          .insert(productBatches)
          .values({
            productId: pi.productId,
            supplierId: po.supplierId,
            batchNumber: line.batchNumber,
            manufacturingDate: line.manufacturingDate || null,
            expiryDate: line.expiryDate,
            purchasePriceUgx: pi.unitCostUgx,
            quantityReceived: line.quantityReceived,
            quantityRemaining: line.quantityReceived,
            location: line.location,
          })
          .returning();

        const [prod] = await tx
          .select()
          .from(products)
          .where(eq(products.id, pi.productId))
          .for('update')
          .limit(1);
        if (prod) {
          const nextExpiry =
            !prod.expiryDate || (line.expiryDate >= today && line.expiryDate < prod.expiryDate)
              ? line.expiryDate
              : prod.expiryDate;
          const [updatedProd] = await tx
            .update(products)
            .set({
              stockQty: sql`${products.stockQty} + ${line.quantityReceived}`,
              costPriceUgx: Number(pi.unitCostUgx) > 0 ? pi.unitCostUgx : prod.costPriceUgx,
              batchNumber: prod.batchNumber || line.batchNumber,
              expiryDate: nextExpiry,
              updatedAt: new Date(),
            })
            .where(eq(products.id, prod.id))
            .returning({ stockQty: products.stockQty });

          await tx.insert(stockTransactions).values({
            productId: prod.id,
            batchId: batch.id,
            transactionType: 'purchase',
            quantityChange: line.quantityReceived,
            balanceAfter: updatedProd.stockQty,
            unitCostUgx: pi.unitCostUgx,
            toLocation: line.location,
            reason: `Goods received (${grnNumber})`,
            reference: grnNumber,
            notes: `PO ${po.referenceNumber}`,
            recordedByUserId: req.appUser?.id ?? null,
          });
        }

        addedValueUgx += line.quantityReceived * (Number(pi.unitCostUgx) || 0);
      }

      const [updatedPo] = await tx
        .update(purchases)
        .set({
          grnNumber,
          supplierInvoiceNumber: d.supplierInvoiceNumber || po.supplierInvoiceNumber,
          receivedDate: d.receivedDate || today,
          status: 'received',
        })
        .where(eq(purchases.id, id))
        .returning();

      if (po.supplierId && addedValueUgx > 0) {
        await tx
          .select({ id: suppliers.id })
          .from(suppliers)
          .where(eq(suppliers.id, po.supplierId))
          .for('update')
          .limit(1);
        await tx
          .update(suppliers)
          .set({
            balanceUgx: sql`${suppliers.balanceUgx} + ${addedValueUgx}`,
            updatedAt: new Date(),
          })
          .where(eq(suppliers.id, po.supplierId));
      }

      return { purchase: updatedPo, grnNumber, status: 200 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'receive_grn',
      entityType: 'purchase',
      entityId: id,
      summary: `Received GRN ${result.grnNumber} for PO ${result.purchase.referenceNumber}`,
    });

    res.json({ purchase: result.purchase, grnNumber: result.grnNumber });
  } catch (err) {
    console.error('Failed to receive GRN:', err);
    res.status(500).json({ error: 'Unable to receive goods note.' });
  }
});

router.get('/pharmacy/supplier-payments', requireAuth, requirePermission(['suppliers.view', 'finance.view']), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: supplierPayments.id,
        supplierId: supplierPayments.supplierId,
        supplierName: suppliers.name,
        purchaseId: supplierPayments.purchaseId,
        purchaseRef: purchases.referenceNumber,
        paymentDate: supplierPayments.paymentDate,
        amountUgx: supplierPayments.amountUgx,
        paymentMethod: supplierPayments.paymentMethod,
        reference: supplierPayments.reference,
        verificationStatus: supplierPayments.verificationStatus,
        isReversal: supplierPayments.isReversal,
        reversedSupplierPaymentId: supplierPayments.reversedSupplierPaymentId,
        reversalReason: supplierPayments.reversalReason,
        isOffline: supplierPayments.isOffline,
        notes: supplierPayments.notes,
        recordedByName: supplierPayments.recordedByName,
        createdAt: supplierPayments.createdAt,
      })
      .from(supplierPayments)
      .leftJoin(suppliers, eq(supplierPayments.supplierId, suppliers.id))
      .leftJoin(purchases, eq(supplierPayments.purchaseId, purchases.id))
      .orderBy(desc(supplierPayments.createdAt))
      .limit(100);
    res.json({ payments: rows });
  } catch (err) {
    console.error('Failed to load supplier payments:', err);
    res.status(500).json({ error: 'Unable to load supplier payments.' });
  }
});

export const supplierPaymentSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  supplierId: z.number().int().positive(),
  purchaseId: z.number().int().positive().nullable().optional(),
  paymentDate: z.string().trim().min(8).max(20).optional(),
  amountUgx: z.number().positive().max(1000000000),
  paymentMethod: z.enum(['cash', 'mtn_momo', 'airtel_money', 'bank', 'card']).default('bank'),
  reference: z.string().trim().max(80).optional().nullable(),
  notes: z.string().trim().max(300).optional().nullable(),
  isOffline: z.boolean().optional().default(false),
});

async function recalculateSupplierAndPurchaseBalance(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  supplierId: number,
  purchaseId?: number | null,
) {
  const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, supplierId)).for('update').limit(1);
  if (sup) {
    const receivedPos = await tx
      .select({ totalUgx: purchases.totalUgx })
      .from(purchases)
      .where(and(eq(purchases.supplierId, supplierId), eq(purchases.status, 'received')));
    const totalBilled = receivedPos.reduce((s, p) => s + (Number(p.totalUgx) || 0), 0);
    const verifiedPays = await tx
      .select({ amountUgx: supplierPayments.amountUgx })
      .from(supplierPayments)
      .where(and(eq(supplierPayments.supplierId, supplierId), eq(supplierPayments.verificationStatus, 'verified')));
    const totalPaid = verifiedPays.reduce((s, p) => s + (Number(p.amountUgx) || 0), 0);
    await tx
      .update(suppliers)
      .set({ balanceUgx: String(Math.max(0, totalBilled - totalPaid)), updatedAt: new Date() })
      .where(eq(suppliers.id, supplierId));
  }

  if (purchaseId) {
    const [po] = await tx.select().from(purchases).where(eq(purchases.id, purchaseId)).for('update').limit(1);
    if (po) {
      const poPays = await tx
        .select({ amountUgx: supplierPayments.amountUgx })
        .from(supplierPayments)
        .where(and(eq(supplierPayments.purchaseId, purchaseId), eq(supplierPayments.verificationStatus, 'verified')));
      const paid = Math.max(0, poPays.reduce((s, p) => s + (Number(p.amountUgx) || 0), 0));
      const total = Number(po.totalUgx) || 0;
      await tx
        .update(purchases)
        .set({
          amountPaidUgx: String(paid),
          paymentStatus: paid >= total && total > 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
        })
        .where(eq(purchases.id, po.id));
    }
  }
}

export async function recordSupplierPayment(params: {
  payload: z.infer<typeof supplierPaymentSchema>;
  user: { id: number; fullName?: string | null; email: string };
}): Promise<
  | { status: 200 | 201; duplicate: boolean; payment: typeof supplierPayments.$inferSelect; supplierName: string }
  | { status: 404 | 409; error: string }
> {
  const { payload: d, user } = params;
  const staffName = user.fullName?.trim() || user.email || 'Staff';

  if (d.clientMutationId) {
    const existing = await db
      .select()
      .from(supplierPayments)
      .where(eq(supplierPayments.clientMutationId, d.clientMutationId))
      .limit(1);
    if (existing.length > 0) {
      return { status: 200, duplicate: true, payment: existing[0], supplierName: '' };
    }
  }

  const isElectronic = ['mtn_momo', 'airtel_money', 'bank', 'card'].includes(d.paymentMethod);
  const verificationStatus = isElectronic ? 'unverified' : 'verified';

  return db.transaction(async (tx) => {
    const [sup] = await tx.select().from(suppliers).where(eq(suppliers.id, d.supplierId)).for('update').limit(1);
    if (!sup) return { error: 'Supplier not found.', status: 404 as const };

    if (d.reference?.trim()) {
      const dupRef = await tx
        .select({ id: supplierPayments.id })
        .from(supplierPayments)
        .where(
          and(
            eq(supplierPayments.supplierId, d.supplierId),
            eq(supplierPayments.paymentMethod, d.paymentMethod),
            eq(supplierPayments.reference, d.reference.trim()),
            eq(supplierPayments.isReversal, false),
            sql`${supplierPayments.verificationStatus} <> 'rejected'`,
          ),
        )
        .limit(1);
      if (dupRef.length > 0) {
        return { error: `Duplicate supplier payment reference (${d.reference.trim()}) already recorded.`, status: 409 as const };
      }
    }

    const [payment] = await tx
      .insert(supplierPayments)
      .values({
        clientMutationId: d.clientMutationId || null,
        supplierId: d.supplierId,
        purchaseId: d.purchaseId ?? null,
        paymentDate: d.paymentDate || todayIso(),
        amountUgx: String(d.amountUgx),
        paymentMethod: d.paymentMethod,
        reference: d.reference?.trim() || makeCode('SPAY'),
        verificationStatus,
        isOffline: Boolean(d.isOffline),
        notes: d.notes || null,
        recordedByUserId: user.id,
        recordedByName: staffName,
      })
      .returning();

    if (verificationStatus === 'verified') {
      await recalculateSupplierAndPurchaseBalance(tx, d.supplierId, d.purchaseId);
    }

    return { payment, supplierName: sup.name, duplicate: false, status: 201 as const };
  });
}

router.post('/pharmacy/supplier-payments', requireAuth, requirePermission(['suppliers.manage', 'finance.manage']), async (req: AuthRequest, res) => {
  const parsed = supplierPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid supplier payment', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await recordSupplierPayment({ payload: parsed.data, user: req.appUser! });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    if (!result.duplicate) {
      await logActivity({
        userId: req.appUser?.id,
        actorName: staffName,
        action: 'supplier_payment',
        entityType: 'supplier_payment',
        entityId: result.payment.id,
        summary: `Recorded supplier payment to ${result.supplierName} UGX ${parsed.data.amountUgx.toLocaleString()} (${parsed.data.paymentMethod}, ${result.payment.verificationStatus})`,
      });
    }

    res.status(result.status).json({ payment: result.payment, duplicate: result.duplicate });
  } catch (err) {
    console.error('Failed to record supplier payment:', err);
    res.status(500).json({ error: 'Unable to record supplier payment.' });
  }
});

const verifySupplierPaymentSchema = z.object({
  verificationStatus: z.enum(['verified', 'rejected']),
  notes: z.string().trim().max(300).optional().nullable(),
});

router.patch('/pharmacy/supplier-payments/:id/verify', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid supplier payment ID.' });
    return;
  }
  const parsed = verifySupplierPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Verification status must be verified or rejected.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(supplierPayments)
        .where(eq(supplierPayments.id, id))
        .for('update')
        .limit(1);
      if (!existing) return { error: 'Supplier payment not found.', status: 404 as const };
      if (existing.isReversal) {
        return { error: 'Reversal entries cannot be re-verified.', status: 409 as const };
      }

      const [updated] = await tx
        .update(supplierPayments)
        .set({
          verificationStatus: parsed.data.verificationStatus,
          notes: parsed.data.notes ? [existing.notes, parsed.data.notes].filter(Boolean).join(' · ') : existing.notes,
        })
        .where(eq(supplierPayments.id, id))
        .returning();

      await recalculateSupplierAndPurchaseBalance(tx, existing.supplierId, existing.purchaseId);
      return { payment: updated, status: 200 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: staffName,
      action: `supplier_payment_${parsed.data.verificationStatus}`,
      entityType: 'supplier_payment',
      entityId: id,
      summary: `Marked supplier payment ${result.payment.reference || id} as ${parsed.data.verificationStatus}`,
    });

    res.json({ payment: result.payment });
  } catch (err) {
    console.error('Failed to verify supplier payment:', err);
    res.status(500).json({ error: 'Unable to update supplier payment verification.' });
  }
});

const reverseSupplierPaymentSchema = z.object({
  reason: z.string().trim().min(3).max(300),
});

router.post('/pharmacy/supplier-payments/:id/reverse', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid supplier payment ID.' });
    return;
  }
  const parsed = reverseSupplierPaymentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a reversal reason.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await db.transaction(async (tx) => {
      const [orig] = await tx
        .select()
        .from(supplierPayments)
        .where(eq(supplierPayments.id, id))
        .for('update')
        .limit(1);
      if (!orig) return { error: 'Supplier payment not found.', status: 404 as const };
      if (orig.isReversal) return { error: 'Cannot reverse a reversal entry.', status: 409 as const };

      const already = await tx
        .select({ id: supplierPayments.id })
        .from(supplierPayments)
        .where(eq(supplierPayments.reversedSupplierPaymentId, id))
        .limit(1);
      if (already.length > 0) return { error: 'This supplier payment has already been reversed.', status: 409 as const };

      const [reversal] = await tx
        .insert(supplierPayments)
        .values({
          supplierId: orig.supplierId,
          purchaseId: orig.purchaseId,
          paymentDate: todayIso(),
          amountUgx: String(-Math.abs(Number(orig.amountUgx) || 0)),
          paymentMethod: orig.paymentMethod,
          reference: `${orig.reference || 'SPAY'}-REV`,
          verificationStatus: orig.verificationStatus === 'verified' ? 'verified' : 'rejected',
          isReversal: true,
          reversedSupplierPaymentId: orig.id,
          reversalReason: parsed.data.reason,
          notes: `Reversal of ${orig.reference || `#${orig.id}`}: ${parsed.data.reason}`,
          recordedByUserId: req.appUser?.id ?? null,
          recordedByName: staffName,
        })
        .returning();

      await recalculateSupplierAndPurchaseBalance(tx, orig.supplierId, orig.purchaseId);
      return { reversal, origRef: orig.reference || `#${orig.id}`, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logActivity({
      userId: req.appUser?.id,
      actorName: staffName,
      action: 'supplier_payment_reversal',
      entityType: 'supplier_payment',
      entityId: result.reversal.id,
      summary: `Reversed supplier payment ${result.origRef}: ${parsed.data.reason}`,
    });

    res.status(201).json({ payment: result.reversal });
  } catch (err) {
    console.error('Failed to reverse supplier payment:', err);
    res.status(500).json({ error: 'Unable to reverse supplier payment.' });
  }
});

// --- All 8 Pharmacy & POS Business Reports ---
router.get('/pharmacy/reports', requireAuth, requirePermission(['reports.view', 'finance.view']), async (req, res) => {
  try {
    const today = todayIso();
    const defaultFrom = `${today.slice(0, 7)}-01`;
    const from = typeof req.query['from'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query['from']) ? req.query['from'] : defaultFrom;
    const to = typeof req.query['to'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query['to']) ? req.query['to'] : today;

    const invRows = await db
      .select()
      .from(invoices)
      .where(and(gte(invoices.issueDate, from), lte(invoices.issueDate, to), sql`${invoices.status} <> 'void'`))
      .orderBy(invoices.issueDate);

    const invIds = invRows.map((i) => i.id);
    const invItems =
      invIds.length > 0
        ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invIds))
        : [];

    // 1. Daily Sales
    const dailyMap = new Map<string, { date: string; invoices: number; revenueUgx: number; discountsUgx: number }>();
    // 2. Monthly Sales
    const monthlyMap = new Map<string, { month: string; invoices: number; revenueUgx: number }>();
    // 8. Cashier Report
    const cashierMap = new Map<
      string,
      { cashierName: string; invoices: number; totalUgx: number; cashUgx: number; mobileMoneyUgx: number; cardBankUgx: number; creditUgx: number }
    >();

    for (const inv of invRows) {
      const total = Number(inv.totalUgx) || 0;
      const disc = Number(inv.discountUgx) || 0;
      const d = dailyMap.get(inv.issueDate) ?? { date: inv.issueDate, invoices: 0, revenueUgx: 0, discountsUgx: 0 };
      d.invoices += 1;
      d.revenueUgx += total;
      d.discountsUgx += disc;
      dailyMap.set(inv.issueDate, d);

      const mKey = inv.issueDate.slice(0, 7);
      const m = monthlyMap.get(mKey) ?? { month: mKey, invoices: 0, revenueUgx: 0 };
      m.invoices += 1;
      m.revenueUgx += total;
      monthlyMap.set(mKey, m);

      const cName = inv.cashierName || 'Unassigned';
      const c = cashierMap.get(cName) ?? {
        cashierName: cName,
        invoices: 0,
        totalUgx: 0,
        cashUgx: 0,
        mobileMoneyUgx: 0,
        cardBankUgx: 0,
        creditUgx: 0,
      };
      c.invoices += 1;
      c.totalUgx += total;
      if (inv.paymentMethod === 'cash') c.cashUgx += total;
      else if (inv.paymentMethod === 'mtn_momo' || inv.paymentMethod === 'airtel_money') c.mobileMoneyUgx += total;
      else if (inv.paymentMethod === 'card' || inv.paymentMethod === 'bank') c.cardBankUgx += total;
      else if (inv.paymentMethod === 'credit') c.creditUgx += total;
      cashierMap.set(cName, c);
    }

    // 3. Product Performance & 4. Gross Margins
    const perfMap = new Map<
      string,
      { productId: number | null; name: string; qtySold: number; revenueUgx: number; costUgx: number }
    >();
    let totalRev = 0;
    let totalCost = 0;
    for (const item of invItems) {
      const key = `${item.productId ?? 'x'}-${item.description}`;
      const rev = Number(item.lineTotalUgx) || 0;
      const cost = (Number(item.costPriceUgx) || 0) * item.quantity;
      totalRev += rev;
      totalCost += cost;
      const cur = perfMap.get(key) ?? {
        productId: item.productId,
        name: item.description,
        qtySold: 0,
        revenueUgx: 0,
        costUgx: 0,
      };
      cur.qtySold += item.quantity;
      cur.revenueUgx += rev;
      cur.costUgx += cost;
      perfMap.set(key, cur);
    }
    const productPerformance = Array.from(perfMap.values())
      .map((p) => {
        const grossMarginUgx = p.revenueUgx - p.costUgx;
        const marginPct = p.revenueUgx > 0 ? Math.round((grossMarginUgx / p.revenueUgx) * 1000) / 10 : 0;
        return { ...p, grossMarginUgx, marginPct };
      })
      .sort((a, b) => b.revenueUgx - a.revenueUgx);

    // 5. Stock Valuation
    const allProds = await db.select().from(products).where(eq(products.isActive, true)).orderBy(products.name);
    let totalUnits = 0;
    let costValueUgx = 0;
    let retailValueUgx = 0;
    const valItems = allProds.map((p) => {
      const cost = Number(p.costPriceUgx) || 0;
      const sell = Number(p.sellPriceUgx) || 0;
      const qty = Math.max(0, p.stockQty);
      totalUnits += qty;
      costValueUgx += qty * cost;
      retailValueUgx += qty * sell;
      return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        category: p.category,
        stockQty: p.stockQty,
        costPriceUgx: cost,
        sellPriceUgx: sell,
        costValueUgx: qty * cost,
        retailValueUgx: qty * sell,
      };
    });

    // 6. Expiry Report
    const batchRows = await db
      .select({
        id: productBatches.id,
        productId: productBatches.productId,
        productName: products.name,
        productSku: products.sku,
        productCategory: products.category,
        supplierId: productBatches.supplierId,
        supplierName: suppliers.name,
        batchNumber: productBatches.batchNumber,
        manufacturingDate: productBatches.manufacturingDate,
        expiryDate: productBatches.expiryDate,
        purchasePriceUgx: productBatches.purchasePriceUgx,
        quantityReceived: productBatches.quantityReceived,
        quantityRemaining: productBatches.quantityRemaining,
        location: productBatches.location,
        isActive: productBatches.isActive,
        createdAt: productBatches.createdAt,
      })
      .from(productBatches)
      .leftJoin(products, eq(productBatches.productId, products.id))
      .leftJoin(suppliers, eq(productBatches.supplierId, suppliers.id))
      .where(sql`${productBatches.quantityRemaining} > 0`)
      .orderBy(productBatches.expiryDate);
    const decoratedBatches = batchRows.map((b) => decorateBatch(b, today));
    const alertBatches = decoratedBatches.filter((b) => b.isExpired || b.isNearExpiry);

    // 7. Purchase Report
    const poRows = await db
      .select({
        id: purchases.id,
        supplierId: purchases.supplierId,
        supplierName: suppliers.name,
        referenceNumber: purchases.referenceNumber,
        grnNumber: purchases.grnNumber,
        supplierInvoiceNumber: purchases.supplierInvoiceNumber,
        purchaseDate: purchases.purchaseDate,
        receivedDate: purchases.receivedDate,
        totalUgx: purchases.totalUgx,
        amountPaidUgx: purchases.amountPaidUgx,
        paymentStatus: purchases.paymentStatus,
        status: purchases.status,
        notes: purchases.notes,
        createdAt: purchases.createdAt,
      })
      .from(purchases)
      .leftJoin(suppliers, eq(purchases.supplierId, suppliers.id))
      .where(and(gte(purchases.purchaseDate, from), lte(purchases.purchaseDate, to)))
      .orderBy(desc(purchases.purchaseDate));

    const totalSpentUgx = poRows.reduce((s, p) => s + (Number(p.totalUgx) || 0), 0);
    const totalPaidUgx = poRows.reduce((s, p) => s + (Number(p.amountPaidUgx) || 0), 0);

    res.json({
      reports: {
        from,
        to,
        dailySales: Array.from(dailyMap.values()),
        monthlySales: Array.from(monthlyMap.values()),
        productPerformance,
        grossMarginSummary: {
          revenueUgx: totalRev,
          costUgx: totalCost,
          grossProfitUgx: totalRev - totalCost,
          marginPct: totalRev > 0 ? Math.round(((totalRev - totalCost) / totalRev) * 1000) / 10 : 0,
        },
        stockValuation: {
          totalSkus: allProds.length,
          totalUnits,
          costValueUgx,
          retailValueUgx,
          potentialMarginUgx: retailValueUgx - costValueUgx,
          items: valItems,
        },
        expiryReport: {
          expiredCount: decoratedBatches.filter((b) => b.isExpired).length,
          nearExpiryCount: decoratedBatches.filter((b) => b.isNearExpiry).length,
          batches: alertBatches,
        },
        purchaseReport: {
          totalOrders: poRows.length,
          totalSpentUgx,
          totalPaidUgx,
          totalBalanceUgx: Math.max(0, totalSpentUgx - totalPaidUgx),
          orders: poRows,
        },
        cashierReport: Array.from(cashierMap.values()).sort((a, b) => b.totalUgx - a.totalUgx),
      },
    });
  } catch (err) {
    console.error('Failed to build pharmacy reports:', err);
    res.status(500).json({ error: 'Unable to generate pharmacy reports.' });
  }
});

// Keep explicit helper export used by sync-engine check
export { hasUserPerm };

export default router;
