/**
 * @fileoverview API routes: financial management, reversal-only expense/invoice/payment
 * ledgers, electronic payment verification, cashier cash register sessions, cash movements,
 * and P&L / cash flow / balance reports across all 12 revenue streams.
 *
 * Critical accounting rules:
 * - Financial records (`expenses`, `invoices`, `payments`) are NEVER hard-deleted;
 *   corrections create linked reversal entries (`is_reversal = true`, `reversal_reason`).
 * - Electronic payment methods (`mtn_momo`, `airtel_money`, `bank`, `card`) start as
 *   `verification_status = 'unverified'` until an authorized staff member confirms receipt.
 */
import {
  BusinessRuleError,
  periodTotals,
  postCashToTill,
  recalculateInvoiceTotals,
  returnedLines,
  returnedValue,
  unwindInvoice,
} from '../services/sales-ledger.ts';
import { clinicToday } from '../lib/clinic-date.ts';
import crypto from 'crypto';
import express, { type Response } from 'express';
import { and, desc, eq, gt, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { safeCreateNotification } from '../lib/notifications.ts';
import {
  animals,
  cashMovements,
  cashRegisters,
  consultations,
  customers,
  expenseCategories,
  expenses,
  invoiceItems,
  invoices,
  payments,
  prescriptions,
  products,
  staffActivityLogs,
  supplierPayments,
  suppliers,
} from '../db/schema.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import { REVENUE_STREAMS } from '../types/domain.ts';

const router = express.Router();

/** Sends an expected business error as its own status; returns false for anything else. */
function sendRuleError(res: Response, err: unknown): boolean {
  if (!(err instanceof BusinessRuleError)) return false;
  res.status(err.httpStatus).json({ error: err.message });
  return true;
}

export const DEFAULT_EXPENSE_CATEGORIES = [
  { slug: 'rent', name: 'Rent' },
  { slug: 'salaries', name: 'Salaries' },
  { slug: 'transport', name: 'Transport' },
  { slug: 'fuel', name: 'Fuel' },
  { slug: 'utilities', name: 'Utilities' },
  { slug: 'medicine_purchases', name: 'Medicine purchases' },
  { slug: 'veterinary_equipment', name: 'Veterinary equipment' },
  { slug: 'maintenance', name: 'Maintenance' },
  { slug: 'general_expenses', name: 'General expenses' },
] as const;

const ELECTRONIC_METHODS = new Set(['mtn_momo', 'airtel_money', 'bank', 'card']);
const REVENUE_STREAM_KEYS = REVENUE_STREAMS.map((r) => r.key) as [string, ...string[]];
const REVENUE_LABEL_MAP = new Map<string, string>(REVENUE_STREAMS.map((r) => [r.key, r.label]));

function todayIso(): string {
  return clinicToday();
}

function parseId(raw: string | string[] | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function actorLabel(req: AuthRequest): string {
  return req.appUser?.fullName?.trim() || req.appUser?.email || 'Staff';
}

function makeCode(prefix: string): string {
  const datePart = todayIso().replace(/-/g, '').slice(2);
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

function isoWeekKey(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr.slice(0, 7);
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

async function logAudit(entry: {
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
    // Non-blocking audit log
  }
}

export async function ensureDefaultExpenseCategories(): Promise<void> {
  for (const cat of DEFAULT_EXPENSE_CATEGORIES) {
    await db
      .insert(expenseCategories)
      .values({ slug: cat.slug, name: cat.name, isSystem: true, isActive: true })
      .onConflictDoNothing({ target: expenseCategories.slug });
  }
}

export function inferRevenueStreamFromCategory(cat: string): string {
  const lower = cat.toLowerCase();
  if (lower.includes('vaccine')) return 'vaccinations';
  if (lower.includes('deworm')) return 'deworming';
  if (lower.includes('medicine') || lower.includes('antibiotic')) return 'medicines';
  if (lower.includes('feed')) return 'animal_feeds';
  if (lower.includes('vitamin') || lower.includes('supplement')) return 'supplements';
  if (lower.includes('equipment') || lower.includes('instrument')) return 'equipment';
  return 'shop_sales';
}

// --- Expense Categories ---
router.get('/finance/expense-categories', requireAuth, requirePermission(['expenses.view', 'finance.view']), async (_req, res) => {
  try {
    const rows = await db.select().from(expenseCategories).orderBy(expenseCategories.name);
    res.json({ categories: rows });
  } catch (err) {
    console.error('Failed to list expense categories:', err);
    res.status(500).json({ error: 'Unable to load expense categories.' });
  }
});

router.post('/finance/expense-categories', requireAuth, requirePermission(['expenses.manage', 'finance.manage']), async (req: AuthRequest, res) => {
  const parsed = z.object({ name: z.string().trim().min(2).max(80) }).safeParse(req.body);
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
      .insert(expenseCategories)
      .values({ slug, name: parsed.data.name, isSystem: false, isActive: true })
      .onConflictDoNothing({ target: expenseCategories.slug })
      .returning();
    if (!created) {
      res.status(409).json({ error: 'An expense category with that name already exists.' });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create',
      entityType: 'expense_category',
      entityId: created.id,
      summary: `Created expense category "${created.name}"`,
    });
    res.status(201).json({ category: created });
  } catch (err) {
    console.error('Failed to create expense category:', err);
    res.status(500).json({ error: 'Unable to create expense category.' });
  }
});

// --- Expenses (Auditable, Reversal-Only) ---
export const financeExpenseSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  expenseDate: z.string().trim().min(8).max(20).optional(),
  category: z.string().trim().min(2).max(80),
  payee: z.string().trim().max(160).optional().nullable(),
  description: z.string().trim().min(2).max(300),
  amountUgx: z.union([z.number().positive(), z.string().min(1)]),
  paymentMethod: z.enum(['cash', 'mtn_momo', 'airtel_money', 'bank', 'card', 'credit']).default('cash'),
  paymentReference: z.string().trim().max(120).optional().nullable(),
  isOffline: z.boolean().optional().default(false),
});

/** Saves an expense; cash paid out also leaves the till. */
export async function recordExpense(values: typeof expenses.$inferInsert) {
  return db.transaction(async (tx) => {
    const [created] = await tx.insert(expenses).values(values).returning();
    if (created.paymentMethod === 'cash' && created.recordedByUserId) {
      await postCashToTill(tx, {
        amountUgx: Number(created.amountUgx),
        direction: 'out',
        movementType: 'expense',
        reference: created.referenceNumber ?? `EXP-${created.id}`,
        reason: created.description,
        actor: { id: created.recordedByUserId, name: created.recordedByName ?? 'Staff' },
      });
    }
    return created;
  });
}

router.get('/finance/expenses', requireAuth, requirePermission(['expenses.view', 'finance.view']), async (_req, res) => {
  try {
    const rows = await db.select().from(expenses).orderBy(desc(expenses.expenseDate), desc(expenses.createdAt)).limit(200);
    res.json({ expenses: rows });
  } catch (err) {
    console.error('Failed to load expenses:', err);
    res.status(500).json({ error: 'Unable to load expenses.' });
  }
});

router.post('/finance/expenses', requireAuth, requirePermission(['expenses.manage', 'finance.manage']), async (req: AuthRequest, res) => {
  const parsed = financeExpenseSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid expense details', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  const amountNum = Number(d.amountUgx);
  if (!Number.isFinite(amountNum) || amountNum <= 0) {
    res.status(400).json({ error: 'Amount must be greater than zero.' });
    return;
  }
  try {
    if (d.clientMutationId) {
      const existing = await db.select().from(expenses).where(eq(expenses.clientMutationId, d.clientMutationId)).limit(1);
      if (existing.length > 0) {
        res.status(200).json({ expense: existing[0], duplicate: true });
        return;
      }
    }
    // Electronic payment methods ALWAYS start unverified until confirmed by provider or authorised staff.
    const verificationStatus = ELECTRONIC_METHODS.has(d.paymentMethod) ? 'unverified' : 'verified';

    const created = await recordExpense({
      clientMutationId: d.clientMutationId || null,
      referenceNumber: makeCode('EXP'),
      expenseDate: d.expenseDate || todayIso(),
      category: d.category,
      payee: d.payee || null,
      description: d.description,
      amountUgx: String(amountNum),
      paymentMethod: d.paymentMethod,
      paymentReference: d.paymentReference || null,
      verificationStatus,
      isOffline: d.isOffline,
      recordedByName: actorLabel(req),
      recordedByUserId: req.appUser?.id ?? null,
      });

    await logAudit({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create_expense',
      entityType: 'expense',
      entityId: created.id,
      summary: `Recorded expense ${created.referenceNumber} (${created.category}) — UGX ${amountNum.toLocaleString()}`,
    });
    res.status(201).json({ expense: created });
  } catch (err) {
    console.error('Failed to record expense:', err);
    res.status(500).json({ error: 'Unable to record expense.' });
  }
});

router.patch('/finance/expenses/:id/verify', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z.object({ status: z.enum(['verified', 'rejected']) }).safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Invalid expense verification request.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const [updated] = await db
      .update(expenses)
      .set({ verificationStatus: parsed.data.status })
      .where(
        and(
          eq(expenses.id, id),
          eq(expenses.isReversal, false),
          sql`not exists (select 1 from expenses r where r.reversed_expense_id = ${id})`,
        ),
      )
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'This expense was not found or has been reversed.' });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: staffName,
      action: `expense_${parsed.data.status}`,
      entityType: 'expense',
      entityId: id,
      summary: `Marked expense ${updated.referenceNumber || `#${id}`} as ${parsed.data.status}`,
    });
    res.json({ expense: updated });
  } catch (err) {
    console.error('Failed to verify expense:', err);
    res.status(500).json({ error: 'Unable to verify expense.' });
  }
});

router.post('/finance/expenses/:id/reverse', requireAuth, requirePermission(['expenses.manage', 'finance.manage']), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z.object({ reason: z.string().trim().min(4).max(300) }).safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Provide a valid expense ID and reversal reason.' });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const [orig] = await tx.select().from(expenses).where(eq(expenses.id, id)).for('update').limit(1);
      if (!orig) return { error: 'Expense not found.', status: 404 as const };
      if (orig.isReversal) return { error: 'Reversal entries cannot be reversed again.', status: 409 as const };
      if (orig.verificationStatus === 'rejected') {
        return { error: 'This expense was rejected, so there is nothing to reverse.', status: 409 as const };
      }
      const already = await tx.select({ id: expenses.id }).from(expenses).where(eq(expenses.reversedExpenseId, id)).limit(1);
      if (already.length > 0) return { error: 'This expense has already been reversed.', status: 409 as const };

      const [rev] = await tx
        .insert(expenses)
        .values({
          referenceNumber: makeCode('EXPREV'),
          expenseDate: todayIso(),
          category: orig.category,
          payee: orig.payee,
          description: `REVERSAL of ${orig.referenceNumber || `#${orig.id}`}: ${orig.description}`,
          amountUgx: String(-Math.abs(Number(orig.amountUgx))),
          paymentMethod: orig.paymentMethod,
          paymentReference: orig.paymentReference,
          verificationStatus: 'verified',
          isReversal: true,
          reversedExpenseId: orig.id,
          reversalReason: parsed.data.reason,
          recordedByName: actorLabel(req),
          recordedByUserId: req.appUser?.id ?? null,
        })
        .returning();
      if (orig.paymentMethod === 'cash') {
        await postCashToTill(tx, {
          amountUgx: Number(orig.amountUgx),
          direction: 'in',
          movementType: 'adjustment',
          reference: rev.referenceNumber ?? `EXPREV-${rev.id}`,
          reason: `Cash returned: ${parsed.data.reason}`,
          actor: { id: req.appUser!.id, name: actorLabel(req) },
        });
      }
      return { reversal: rev, status: 201 as const };
    });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'reverse_expense',
      entityType: 'expense',
      entityId: id,
      summary: `Reversed expense #${id}: ${parsed.data.reason}`,
    });
    res.status(201).json({ reversal: result.reversal });
  } catch (err) {
    console.error('Failed to reverse expense:', err);
    res.status(500).json({ error: 'Unable to reverse expense.' });
  }
});

// --- Branded Service & Sales Invoices (with Taxes, Discounts, Consultation Link & Reversals) ---
export const invoiceCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  customerId: z.number().int().positive().nullable().optional(),
  consultationId: z.number().int().positive().nullable().optional(),
  farmVisitId: z.number().int().positive().nullable().optional(),
  issueDate: z.string().trim().min(8).max(20).optional(),
  dueDate: z.string().trim().max(20).optional().nullable(),
  discountUgx: z.number().min(0).max(100000000).optional().default(0),
  taxRatePct: z.number().min(0).max(50).optional().default(0),
  paymentMethod: z.enum(['cash', 'mtn_momo', 'airtel_money', 'bank', 'card', 'credit']).default('credit'),
  initialPaymentUgx: z.number().min(0).max(1000000000).optional().default(0),
  paymentReference: z.string().trim().max(120).optional().nullable(),
  isOffline: z.boolean().optional().default(false),
  notes: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        revenueStream: z.enum(REVENUE_STREAM_KEYS),
        description: z.string().trim().min(2).max(200),
        quantity: z.number().int().positive().max(100000),
        unitPriceUgx: z.number().min(0).max(100000000),
        discountUgx: z.number().min(0).max(100000000).optional().default(0),
      }),
    )
    .min(1),
});

export async function createServiceInvoice(params: {
  payload: z.infer<typeof invoiceCreateSchema>;
  user: { id: number; fullName?: string | null; email: string };
}) {
  const { payload: d, user } = params;
  const staffName = user.fullName?.trim() || user.email;

  return db.transaction(async (tx) => {
    if (d.clientMutationId) {
      const existing = await tx.select().from(invoices).where(eq(invoices.clientMutationId, d.clientMutationId)).limit(1);
      if (existing.length > 0) return { invoice: existing[0], duplicate: true, status: 200 as const };
    }

    if (d.consultationId) {
      // Lock consultation row to prevent two concurrent clicks from creating duplicate invoices.
      const [consult] = await tx
        .select({ id: consultations.id })
        .from(consultations)
        .where(eq(consultations.id, d.consultationId))
        .for('update')
        .limit(1);
      if (!consult) {
        return { error: 'Linked consultation not found.', status: 404 as const };
      }
      const existingConsultInv = await tx
        .select()
        .from(invoices)
        .where(
          and(
            eq(invoices.consultationId, d.consultationId),
            eq(invoices.isReversed, false),
            sql`${invoices.status} <> 'void'`,
          ),
        )
        .limit(1);
      if (existingConsultInv.length > 0) {
        return {
          error: `An active invoice (${existingConsultInv[0].invoiceNumber}) already exists for this consultation.`,
          existingInvoice: existingConsultInv[0],
          status: 409 as const,
        };
      }
    }

    let subtotal = 0;
    const prepared = d.items.map((item) => {
      const raw = item.quantity * item.unitPriceUgx;
      const disc = Math.min(raw, item.discountUgx);
      const lineTotal = Math.max(0, raw - disc);
      subtotal += lineTotal;
      return { ...item, discountUgx: disc, lineTotal };
    });
    const orderDisc = Math.min(subtotal, d.discountUgx);
    const taxable = Math.max(0, subtotal - orderDisc);
    const taxUgx = Math.round((taxable * d.taxRatePct) / 100);
    const totalUgx = taxable + taxUgx;

    const isCredit = d.paymentMethod === 'credit';
    const isElectronic = ELECTRONIC_METHODS.has(d.paymentMethod);
    const tenderedPay = isCredit ? 0 : Math.min(totalUgx, Math.max(0, d.initialPaymentUgx));
    // Electronic payments MUST stay unverified until verified by payment provider or authorised staff,
    // so invoice balance stays unpaid until verification completes.
    const recognizedPaid = isElectronic ? 0 : tenderedPay;
    const outstanding = Math.max(0, totalUgx - recognizedPaid);
    const invStatus = recognizedPaid >= totalUgx && totalUgx > 0 ? 'paid' : recognizedPaid > 0 ? 'partial' : 'unpaid';

    const [inv] = await tx
      .insert(invoices)
      .values({
        clientMutationId: d.clientMutationId || null,
        invoiceNumber: makeCode('INV'),
        invoiceType: isCredit ? 'credit_sale' : 'sale',
        customerId: d.customerId ?? null,
        consultationId: d.consultationId ?? null,
        farmVisitId: d.farmVisitId ?? null,
        issuedByUserId: user.id,
        cashierUserId: user.id,
        cashierName: staffName,
        issueDate: d.issueDate || todayIso(),
        dueDate: d.dueDate || null,
        subtotalUgx: String(subtotal),
        discountUgx: String(orderDisc),
        taxRatePct: String(d.taxRatePct),
        taxUgx: String(taxUgx),
        totalUgx: String(totalUgx),
        amountPaidUgx: String(recognizedPaid),
        outstandingUgx: String(outstanding),
        amountTenderedUgx: String(tenderedPay),
        changeUgx: '0',
        paymentMethod: d.paymentMethod,
        status: invStatus,
        isOfflineSale: d.isOffline,
        notes: d.notes || null,
      })
      .returning();

    for (const line of prepared) {
      await tx.insert(invoiceItems).values({
        invoiceId: inv.id,
        revenueStream: line.revenueStream,
        description: line.description,
        pricingTier: 'retail',
        quantity: line.quantity,
        costPriceUgx: '0',
        unitPriceUgx: String(line.unitPriceUgx),
        discountUgx: String(line.discountUgx),
        lineTotalUgx: String(line.lineTotal),
      });
    }

    if (tenderedPay > 0) {
      await tx.insert(payments).values({
        paymentNumber: makeCode('PAY'),
        invoiceId: inv.id,
        customerId: d.customerId ?? null,
        paymentDate: d.issueDate || todayIso(),
        amountUgx: String(tenderedPay),
        paymentMethod: d.paymentMethod,
        reference: d.paymentReference || null,
        verificationStatus: isElectronic ? 'unverified' : 'verified',
        verifiedByUserId: isElectronic ? null : user.id,
        verifiedByName: isElectronic ? null : staffName,
        verifiedAt: isElectronic ? null : new Date(),
        isOffline: d.isOffline,
        recordedByUserId: user.id,
        recordedByName: staffName,
        notes: isElectronic
          ? `Pending verification — initial electronic payment for ${inv.invoiceNumber}`
          : `Initial payment for ${inv.invoiceNumber}`,
      });
      if (d.paymentMethod === 'cash') {
        await postCashToTill(tx, {
          amountUgx: tenderedPay,
          direction: 'in',
          movementType: 'cash_in',
          reference: inv.invoiceNumber,
          reason: 'Cash received with invoice',
          actor: { id: user.id, name: staffName },
        });
      }
    }

    return { invoice: inv, duplicate: false, pendingVerification: isElectronic && tenderedPay > 0, status: 201 as const };
  });
}

router.get('/finance/invoices', requireAuth, requirePermission(['finance.view', 'reports.view']), async (_req, res) => {
  try {
    const invRows = await db
      .select({
        id: invoices.id,
        clientMutationId: invoices.clientMutationId,
        invoiceNumber: invoices.invoiceNumber,
        invoiceType: invoices.invoiceType,
        customerId: invoices.customerId,
        consultationId: invoices.consultationId,
        farmVisitId: invoices.farmVisitId,
        customerName: customers.fullName,
        customerPhone: customers.phone,
        cashierUserId: invoices.cashierUserId,
        cashierName: invoices.cashierName,
        issueDate: invoices.issueDate,
        dueDate: invoices.dueDate,
        subtotalUgx: invoices.subtotalUgx,
        discountUgx: invoices.discountUgx,
        taxRatePct: invoices.taxRatePct,
        taxUgx: invoices.taxUgx,
        totalUgx: invoices.totalUgx,
        amountPaidUgx: invoices.amountPaidUgx,
        outstandingUgx: invoices.outstandingUgx,
        amountTenderedUgx: invoices.amountTenderedUgx,
        changeUgx: invoices.changeUgx,
        paymentMethod: invoices.paymentMethod,
        creditApprovedBy: invoices.creditApprovedBy,
        status: invoices.status,
        reconciliationFlag: invoices.reconciliationFlag,
        reconciliationNote: invoices.reconciliationNote,
        isOfflineSale: invoices.isOfflineSale,
        isReversed: invoices.isReversed,
        reversalOfInvoiceId: invoices.reversalOfInvoiceId,
        reversalReason: invoices.reversalReason,
        notes: invoices.notes,
        createdAt: invoices.createdAt,
      })
      .from(invoices)
      .leftJoin(customers, eq(invoices.customerId, customers.id))
      // Every unpaid invoice, however old, and the latest others.
      .where(
        or(
          gt(invoices.outstandingUgx, '0'),
          sql`${invoices.id} in (select id from invoices order by created_at desc limit 300)`,
        ),
      )
      .orderBy(desc(invoices.createdAt));

    const invIds = invRows.map((i) => i.id);
    const items = invIds.length > 0 ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invIds)) : [];
    const itemsMap = new Map<number, typeof items>();
    for (const item of items) {
      const list = itemsMap.get(item.invoiceId) ?? [];
      list.push(item);
      itemsMap.set(item.invoiceId, list);
    }

    res.json({
      invoices: invRows.map((inv) => ({ ...inv, items: itemsMap.get(inv.id) ?? [] })),
    });
  } catch (err) {
    console.error('Failed to load finance invoices:', err);
    res.status(500).json({ error: 'Unable to load invoices.' });
  }
});

router.post('/finance/invoices', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const parsed = invoiceCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid invoice payload', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await createServiceInvoice({ payload: parsed.data, user: req.appUser! });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error, existingInvoice: 'existingInvoice' in result ? result.existingInvoice : undefined });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: staffName,
      action: 'create_invoice',
      entityType: 'invoice',
      entityId: result.invoice.id,
      summary: `Issued invoice ${result.invoice.invoiceNumber} — UGX ${Number(result.invoice.totalUgx).toLocaleString()}`,
    });
    if (!result.duplicate && result.invoice.customerId) {
      safeCreateNotification({
        dedupeKey: `cust:invoice:${result.invoice.id}`,
        recipientType: 'customer',
        recipientCustomerId: result.invoice.customerId,
        category: 'invoice_created',
        severity: 'info',
        title: `New Invoice ${result.invoice.invoiceNumber}`,
        body: `An invoice for UGX ${Number(result.invoice.totalUgx).toLocaleString()} has been issued to your account. View it in your Client Portal.`,
        entityType: 'invoice',
        entityId: result.invoice.id,
        actionModule: 'finance',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
    }
    res.status(result.status).json({
      invoice: result.invoice,
      duplicate: result.duplicate,
      pendingVerification: 'pendingVerification' in result ? result.pendingVerification : false,
    });
  } catch (err) {
    console.error('Failed to create invoice:', err);
    res.status(500).json({ error: 'Unable to create invoice.' });
  }
});

/**
 * End-to-end integration: generates an invoice directly from a consultation,
 * pulling the consultation fee and linked non-cancelled prescriptions.
 * Uses a FOR UPDATE lock on the consultation to prevent duplicate invoices.
 */
router.post(
  '/finance/invoices/from-consultation/:consultationId',
  requireAuth,
  requirePermission(['finance.manage', 'consultations.manage']),
  async (req: AuthRequest, res) => {
    const consultationId = parseId(req.params.consultationId);
    if (!consultationId) {
      res.status(400).json({ error: 'Invalid consultation ID.' });
      return;
    }
    const staffName = actorLabel(req);
    try {
      const outcome = await db.transaction(async (tx) => {
        const [consult] = await tx
          .select()
          .from(consultations)
          .where(eq(consultations.id, consultationId))
          .for('update')
          .limit(1);
        if (!consult) return { error: 'Consultation not found.', status: 404 as const };

        const existing = await tx
          .select()
          .from(invoices)
          .where(
            and(
              eq(invoices.consultationId, consultationId),
              eq(invoices.isReversed, false),
              sql`${invoices.status} <> 'void'`,
            ),
          )
          .limit(1);
        if (existing.length > 0) {
          return { invoice: existing[0], duplicate: true, status: 200 as const };
        }

        const [animal] = await tx
          .select()
          .from(animals)
          .where(eq(animals.id, consult.animalId))
          .limit(1);

        const rxRows = await tx
          .select()
          .from(prescriptions)
          .where(
            and(
              eq(prescriptions.consultationId, consultationId),
              // An amended prescription was replaced by a newer one, and a counter sale is already billed.
              inArray(prescriptions.status, ['pending', 'dispensed']),
              isNull(prescriptions.invoiceId),
            ),
          );

        const lines: Array<{
          productId: number | null;
          revenueStream: string;
          description: string;
          quantity: number;
          costPriceUgx: number;
          unitPriceUgx: number;
        }> = [];

        const fee = Number(consult.consultationFeeUgx) || 0;
        if (fee > 0) {
          lines.push({
            productId: null,
            revenueStream: 'consultations',
            description: `Consultation (${animal?.tagOrName || `Patient #${consult.animalId}`}) — ${consult.presentingComplaint.slice(0, 100)}`,
            quantity: 1,
            costPriceUgx: 0,
            unitPriceUgx: fee,
          });
        }

        for (const rx of rxRows) {
          let unitPrice = 0;
          let costPrice = 0;
          let stream = 'medicines';
          if (rx.productId) {
            const [prod] = await tx.select().from(products).where(eq(products.id, rx.productId)).limit(1);
            if (prod) {
              unitPrice = Number(prod.sellPriceUgx) || 0;
              costPrice = Number(prod.costPriceUgx) || 0;
              stream = inferRevenueStreamFromCategory(prod.category);
            }
          }
          const qty = rx.dispensedQty && rx.dispensedQty > 0 ? rx.dispensedQty : rx.quantity;
          lines.push({
            productId: rx.productId ?? null,
            revenueStream: stream,
            description: `${rx.medicationName}${rx.strength ? ` (${rx.strength})` : ''} [Rx #${rx.id}]`,
            quantity: Math.max(1, qty),
            costPriceUgx: costPrice,
            unitPriceUgx: unitPrice,
          });
        }

        if (lines.length === 0) {
          lines.push({
            productId: null,
            revenueStream: 'consultations',
            description: `Veterinary consultation — ${animal?.tagOrName || `Patient #${consult.animalId}`}`,
            quantity: 1,
            costPriceUgx: 0,
            unitPriceUgx: 0,
          });
        }

        const totalUgx = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceUgx, 0);
        const [inv] = await tx
          .insert(invoices)
          .values({
            invoiceNumber: makeCode('INV'),
            invoiceType: 'credit_sale',
            customerId: animal?.customerId ?? null,
            consultationId,
            issuedByUserId: req.appUser?.id ?? null,
            cashierUserId: req.appUser?.id ?? null,
            cashierName: staffName,
            issueDate: todayIso(),
            subtotalUgx: String(totalUgx),
            discountUgx: '0',
            taxRatePct: '0',
            taxUgx: '0',
            totalUgx: String(totalUgx),
            amountPaidUgx: '0',
            outstandingUgx: String(totalUgx),
            amountTenderedUgx: '0',
            changeUgx: '0',
            paymentMethod: 'credit',
            status: 'unpaid',
            notes: `Generated from consultation #${consultationId} (${consult.visitDate})`,
          })
          .returning();

        for (const l of lines) {
          await tx.insert(invoiceItems).values({
            invoiceId: inv.id,
            productId: l.productId,
            revenueStream: l.revenueStream,
            description: l.description,
            pricingTier: 'retail',
            quantity: l.quantity,
            costPriceUgx: String(l.costPriceUgx),
            unitPriceUgx: String(l.unitPriceUgx),
            discountUgx: '0',
            lineTotalUgx: String(l.quantity * l.unitPriceUgx),
          });
        }

        if (rxRows.length > 0) {
          await tx
            .update(prescriptions)
            .set({ invoiceId: inv.id })
            .where(inArray(prescriptions.id, rxRows.map((rx) => rx.id)));
        }
        return { invoice: inv, duplicate: false, status: 201 as const };
      });

      if ('error' in outcome) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      if (!outcome.duplicate) {
        await logAudit({
          userId: req.appUser?.id,
          actorName: staffName,
          action: 'invoice_from_consultation',
          entityType: 'invoice',
          entityId: outcome.invoice.id,
          summary: `Created invoice ${outcome.invoice.invoiceNumber} from consultation #${consultationId}`,
        });
        if (outcome.invoice.customerId) {
          safeCreateNotification({
            dedupeKey: `cust:invoice:${outcome.invoice.id}`,
            recipientType: 'customer',
            recipientCustomerId: outcome.invoice.customerId,
            category: 'invoice_created',
            severity: 'info',
            title: `New Invoice ${outcome.invoice.invoiceNumber}`,
            body: `An invoice for UGX ${Number(outcome.invoice.totalUgx).toLocaleString()} has been created from your veterinary consultation. View details in your Client Portal.`,
            entityType: 'invoice',
            entityId: outcome.invoice.id,
            actionModule: 'finance',
            requestedChannels: ['email', 'sms', 'whatsapp'],
          });
        }
      }

      res.status(outcome.status).json({ invoice: outcome.invoice, duplicate: outcome.duplicate });
    } catch (err) {
      console.error('Failed to create invoice from consultation:', err);
      res.status(500).json({ error: 'Unable to create invoice from consultation.' });
    }
  },
);

router.post('/finance/invoices/:id/reverse', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z.object({ reason: z.string().trim().min(4).max(300) }).safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Provide a valid invoice ID and reversal reason.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await db.transaction(async (tx) => {
      const [orig] = await tx.select().from(invoices).where(eq(invoices.id, id)).for('update').limit(1);
      if (!orig) return { error: 'Invoice not found.', status: 404 as const };
      if (orig.isReversed) return { error: 'Invoice is already reversed.', status: 409 as const };
      if (orig.status === 'void') {
        return { error: 'Every item on this invoice has already been returned.', status: 409 as const };
      }

      await unwindInvoice(tx, orig, {
        reason: parsed.data.reason,
        actor: { id: req.appUser!.id, name: staffName },
        makeCode,
      });
      await tx
        .update(invoices)
        .set({
          isReversed: true,
          status: 'void',
          outstandingUgx: '0',
          reversalReason: parsed.data.reason,
          updatedAt: new Date(),
        })
        .where(eq(invoices.id, id));

      const [creditNote] = await tx
        .insert(invoices)
        .values({
          invoiceNumber: makeCode('REV'),
          invoiceType: 'refund',
          customerId: orig.customerId,
          issuedByUserId: req.appUser?.id ?? null,
          cashierUserId: req.appUser?.id ?? null,
          cashierName: staffName,
          issueDate: todayIso(),
          subtotalUgx: String(-Math.abs(Number(orig.subtotalUgx))),
          discountUgx: '0',
          taxRatePct: orig.taxRatePct,
          taxUgx: String(-Math.abs(Number(orig.taxUgx))),
          totalUgx: String(-Math.abs(Number(orig.totalUgx))),
          amountPaidUgx: '0',
          outstandingUgx: '0',
          paymentMethod: orig.paymentMethod,
          status: 'void',
          isReversed: true,
          reversalOfInvoiceId: orig.id,
          reversalReason: parsed.data.reason,
          notes: `Reversal credit note for ${orig.invoiceNumber}`,
        })
        .returning();
      await recalculateInvoiceTotals(tx, id);

      return { reversal: creditNote, invoiceNumber: orig.invoiceNumber, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: staffName,
      action: 'reverse_invoice',
      entityType: 'invoice',
      entityId: id,
      summary: `Reversed invoice ${result.invoiceNumber}: ${parsed.data.reason}`,
    });
    res.status(201).json({ reversal: result.reversal });
  } catch (err) {
    console.error('Failed to reverse invoice:', err);
    res.status(500).json({ error: 'Unable to reverse invoice.' });
  }
});

// --- Payments (Verification & Reversals) ---
export const paymentCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  invoiceId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  paymentDate: z.string().trim().min(8).max(20).optional(),
  amountUgx: z.number().positive().max(1000000000),
  // Owing money is not a payment, so credit is not accepted here.
  paymentMethod: z.enum(['cash', 'mtn_momo', 'airtel_money', 'bank', 'card']),
  reference: z.string().trim().max(120).optional().nullable(),
  isOffline: z.boolean().optional().default(false),
  notes: z.string().trim().max(400).optional().nullable(),
});

export async function recordFinancialPayment(params: {
  payload: z.infer<typeof paymentCreateSchema>;
  user: { id: number; fullName?: string | null; email: string };
  forceUnverifiedElectronic?: boolean;
}) {
  const { payload: d, user } = params;
  const staffName = user.fullName?.trim() || user.email;
  const isElectronic = ELECTRONIC_METHODS.has(d.paymentMethod);
  // Strict rule: electronic payments ALWAYS start unverified until verified by payment provider or authorised staff.
  const verificationStatus = isElectronic ? 'unverified' : 'verified';

  return db.transaction(async (tx) => {
    if (d.clientMutationId) {
      const existing = await tx.select().from(payments).where(eq(payments.clientMutationId, d.clientMutationId)).limit(1);
      if (existing.length > 0) return { payment: existing[0], duplicate: true, status: 200 as const };
    }

    let customerId = d.customerId ?? null;
    if (d.invoiceId) {
      const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, d.invoiceId)).for('update').limit(1);
      if (!invoice) return { error: 'That invoice was not found.', status: 404 as const };
      if (invoice.status === 'void' || invoice.isReversed) {
        return { error: `Invoice ${invoice.invoiceNumber} was cancelled and cannot be paid.`, status: 409 as const };
      }
      const owed = Number(invoice.totalUgx) - (await returnedValue(tx, invoice.id)) - Number(invoice.amountPaidUgx);
      if (d.amountUgx > owed + 0.01) {
        return {
          error: `Invoice ${invoice.invoiceNumber} only has UGX ${Math.max(0, owed).toLocaleString()} left to pay.`,
          status: 409 as const,
        };
      }
      customerId = invoice.customerId ?? customerId;
    }

    // Prevent accidental duplicate active payment with same invoice + method + transaction reference.
    if (d.invoiceId && d.reference?.trim()) {
      const dupRef = await tx
        .select({ id: payments.id, paymentNumber: payments.paymentNumber })
        .from(payments)
        .where(
          and(
            eq(payments.invoiceId, d.invoiceId),
            eq(payments.paymentMethod, d.paymentMethod),
            eq(payments.reference, d.reference.trim()),
            eq(payments.isReversal, false),
            sql`${payments.verificationStatus} <> 'rejected'`,
          ),
        )
        .limit(1);
      if (dupRef.length > 0) {
        return {
          error: `Duplicate payment reference "${d.reference.trim()}" already recorded as ${dupRef[0].paymentNumber}.`,
          status: 409 as const,
        };
      }
    }

    const [created] = await tx
      .insert(payments)
      .values({
        clientMutationId: d.clientMutationId || null,
        paymentNumber: makeCode('PAY'),
        invoiceId: d.invoiceId ?? null,
        customerId,
        paymentDate: d.paymentDate || todayIso(),
        amountUgx: String(d.amountUgx),
        paymentMethod: d.paymentMethod,
        reference: d.reference?.trim() || null,
        verificationStatus,
        verifiedByUserId: verificationStatus === 'verified' ? user.id : null,
        verifiedByName: verificationStatus === 'verified' ? staffName : null,
        verifiedAt: verificationStatus === 'verified' ? new Date() : null,
        isOffline: d.isOffline,
        recordedByUserId: user.id,
        recordedByName: staffName,
        notes: d.notes || null,
      })
      .returning();

    // Only verified payments reduce the invoice balance; unverified electronic payments stay pending.
    if (d.invoiceId && verificationStatus === 'verified') {
      await recalculateInvoiceTotals(tx, d.invoiceId);
    }
    if (created.paymentMethod === 'cash') {
      await postCashToTill(tx, {
        amountUgx: d.amountUgx,
        direction: 'in',
        movementType: 'cash_in',
        reference: created.paymentNumber,
        reason: 'Customer payment',
        actor: { id: user.id, name: staffName },
      });
    }

    return { payment: created, duplicate: false, status: 201 as const };
  });
}

router.get('/finance/payments', requireAuth, requirePermission(['finance.view', 'pos.view']), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: payments.id,
        clientMutationId: payments.clientMutationId,
        paymentNumber: payments.paymentNumber,
        invoiceId: payments.invoiceId,
        invoiceNumber: invoices.invoiceNumber,
        customerId: payments.customerId,
        customerName: customers.fullName,
        paymentDate: payments.paymentDate,
        amountUgx: payments.amountUgx,
        paymentMethod: payments.paymentMethod,
        reference: payments.reference,
        verificationStatus: payments.verificationStatus,
        verifiedByName: payments.verifiedByName,
        verifiedAt: payments.verifiedAt,
        isReversal: payments.isReversal,
        reversedPaymentId: payments.reversedPaymentId,
        reversalReason: payments.reversalReason,
        isOffline: payments.isOffline,
        recordedByName: payments.recordedByName,
        notes: payments.notes,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .leftJoin(invoices, eq(payments.invoiceId, invoices.id))
      .leftJoin(customers, eq(payments.customerId, customers.id))
      .orderBy(desc(payments.createdAt))
      .limit(200);
    res.json({ payments: rows });
  } catch (err) {
    console.error('Failed to load payments:', err);
    res.status(500).json({ error: 'Unable to load payments.' });
  }
});

router.post('/finance/payments', requireAuth, requirePermission(['finance.manage', 'pos.transact']), async (req: AuthRequest, res) => {
  const parsed = paymentCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const result = await recordFinancialPayment({ payload: parsed.data, user: req.appUser! });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'record_payment',
      entityType: 'payment',
      entityId: result.payment.id,
      summary: `Payment ${result.payment.paymentNumber}: UGX ${Number(result.payment.amountUgx).toLocaleString()} (${result.payment.paymentMethod}, ${result.payment.verificationStatus})`,
    });
    if (
      result.payment.customerId &&
      result.payment.verificationStatus === 'verified' &&
      !result.payment.isReversal
    ) {
      safeCreateNotification({
        dedupeKey: `cust:receipt:${result.payment.id}`,
        recipientType: 'customer',
        recipientCustomerId: result.payment.customerId,
        category: 'payment_receipt',
        severity: 'info',
        title: `Payment Receipt ${result.payment.paymentNumber}`,
        body: `Thank you! We confirmed your payment of UGX ${Number(result.payment.amountUgx).toLocaleString()} via ${result.payment.paymentMethod}.`,
        entityType: 'payment',
        entityId: result.payment.id,
        actionModule: 'finance',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
    }
    res.status(result.status).json({ payment: result.payment });
  } catch (err) {
    console.error('Failed to record payment:', err);
    res.status(500).json({ error: 'Unable to record payment.' });
  }
});

router.patch('/finance/payments/:id/verify', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z.object({ status: z.enum(['verified', 'rejected']) }).safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Invalid payment verification request.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const outcome = await db.transaction(async (tx) => {
      const [orig] = await tx.select().from(payments).where(eq(payments.id, id)).for('update').limit(1);
      if (!orig) return { error: 'Payment not found.', status: 404 as const };
      if (orig.isReversal) return { error: 'Reversal entries cannot be modified.', status: 409 as const };
      const [reversal] = await tx
        .select({ id: payments.id })
        .from(payments)
        .where(eq(payments.reversedPaymentId, id))
        .limit(1);
      if (reversal) return { error: 'This payment has already been reversed.', status: 409 as const };

      const [updated] = await tx
        .update(payments)
        .set({
          verificationStatus: parsed.data.status,
          verifiedByUserId: req.appUser?.id ?? null,
          verifiedByName: staffName,
          verifiedAt: new Date(),
        })
        .where(eq(payments.id, id))
        .returning();

      if (updated.invoiceId) {
        await recalculateInvoiceTotals(tx, updated.invoiceId);
      }
      return { payment: updated, status: 200 as const };
    });

    if ('error' in outcome) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    await logAudit({
      userId: req.appUser?.id,
      actorName: staffName,
      action: `payment_${parsed.data.status}`,
      entityType: 'payment',
      entityId: id,
      summary: `Marked payment ${outcome.payment.paymentNumber} as ${parsed.data.status}`,
    });
    if (
      outcome.payment.customerId &&
      parsed.data.status === 'verified' &&
      !outcome.payment.isReversal
    ) {
      safeCreateNotification({
        dedupeKey: `cust:receipt:${outcome.payment.id}`,
        recipientType: 'customer',
        recipientCustomerId: outcome.payment.customerId,
        category: 'payment_receipt',
        severity: 'info',
        title: `Payment Verified — Receipt ${outcome.payment.paymentNumber}`,
        body: `Your payment of UGX ${Number(outcome.payment.amountUgx).toLocaleString()} (${outcome.payment.paymentMethod}) has been verified. Receipt available in your Client Portal.`,
        entityType: 'payment',
        entityId: outcome.payment.id,
        actionModule: 'finance',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
    }
    res.json({ payment: outcome.payment });
  } catch (err) {
    console.error('Failed to verify payment:', err);
    res.status(500).json({ error: 'Unable to verify payment.' });
  }
});

router.post('/finance/payments/:id/reverse', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z.object({ reason: z.string().trim().min(4).max(300) }).safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Provide a valid payment ID and reversal reason.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await db.transaction(async (tx) => {
      const [orig] = await tx.select().from(payments).where(eq(payments.id, id)).for('update').limit(1);
      if (!orig) return { error: 'Payment not found.', status: 404 as const };
      if (orig.isReversal) return { error: 'Reversal payments cannot be reversed again.', status: 409 as const };
      const dup = await tx.select({ id: payments.id }).from(payments).where(eq(payments.reversedPaymentId, id)).limit(1);
      if (dup.length > 0) return { error: 'This payment has already been reversed.', status: 409 as const };
      if (orig.verificationStatus !== 'verified') {
        return { error: 'Only a verified payment can be reversed. Reject this one instead.', status: 409 as const };
      }

      const [rev] = await tx
        .insert(payments)
        .values({
          paymentNumber: makeCode('PAYREV'),
          invoiceId: orig.invoiceId,
          customerId: orig.customerId,
          paymentDate: todayIso(),
          amountUgx: String(-Math.abs(Number(orig.amountUgx))),
          paymentMethod: orig.paymentMethod,
          reference: orig.reference,
          verificationStatus: 'verified',
          verifiedByUserId: req.appUser?.id ?? null,
          verifiedByName: staffName,
          verifiedAt: new Date(),
          isReversal: true,
          reversedPaymentId: orig.id,
          reversalReason: parsed.data.reason,
          recordedByUserId: req.appUser?.id ?? null,
          recordedByName: staffName,
          notes: `REVERSAL of ${orig.paymentNumber}: ${parsed.data.reason}`,
        })
        .returning();

      if (orig.invoiceId) {
        await recalculateInvoiceTotals(tx, orig.invoiceId);
      }

      if (orig.paymentMethod === 'cash') {
        await postCashToTill(tx, {
          amountUgx: Number(orig.amountUgx),
          direction: 'out',
          movementType: 'refund',
          reference: rev.paymentNumber,
          reason: `Payment reversed: ${parsed.data.reason}`,
          actor: { id: req.appUser!.id, name: staffName },
        });
      }

      return { reversal: rev, paymentNumber: orig.paymentNumber, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: staffName,
      action: 'reverse_payment',
      entityType: 'payment',
      entityId: id,
      summary: `Reversed payment ${result.paymentNumber}: ${parsed.data.reason}`,
    });
    res.status(201).json({ reversal: result.reversal });
  } catch (err) {
    console.error('Failed to reverse payment:', err);
    res.status(500).json({ error: 'Unable to reverse payment.' });
  }
});

// --- Cash Registers, Movements & Reconciliation ---
router.get('/finance/cash-registers', requireAuth, requirePermission(['finance.view', 'pos.view']), async (_req, res) => {
  try {
    const regs = await db.select().from(cashRegisters).orderBy(desc(cashRegisters.openedAt)).limit(50);
    const ids = regs.map((r) => r.id);
    const moves =
      ids.length > 0
        ? await db.select().from(cashMovements).where(inArray(cashMovements.registerId, ids)).orderBy(desc(cashMovements.createdAt))
        : [];
    const byReg = new Map<number, typeof moves>();
    for (const m of moves) {
      const list = byReg.get(m.registerId) ?? [];
      list.push(m);
      byReg.set(m.registerId, list);
    }
    res.json({
      registers: regs.map((r) => ({ ...r, movements: byReg.get(r.id) ?? [] })),
    });
  } catch (err) {
    console.error('Failed to load cash registers:', err);
    res.status(500).json({ error: 'Unable to load cash registers.' });
  }
});

router.post('/finance/cash-registers/open', requireAuth, requirePermission(['finance.manage', 'pos.transact']), async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      registerName: z.string().trim().min(2).max(100).default('Main Front Desk Register'),
      openingBalanceUgx: z.number().min(0).max(1000000000),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid register opening payload.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await db.transaction(async (tx) => {
      const [alreadyOpen] = await tx
        .select({ sessionCode: cashRegisters.sessionCode })
        .from(cashRegisters)
        .where(and(eq(cashRegisters.status, 'open'), eq(cashRegisters.cashierUserId, req.appUser!.id)))
        .limit(1);
      if (alreadyOpen) {
        throw new BusinessRuleError(`You already have register ${alreadyOpen.sessionCode} open. Close it first.`);
      }
      const [reg] = await tx
        .insert(cashRegisters)
        .values({
          registerName: parsed.data.registerName,
          sessionCode: makeCode('REG'),
          cashierUserId: req.appUser?.id ?? null,
          cashierName: staffName,
          openingBalanceUgx: String(parsed.data.openingBalanceUgx),
          expectedClosingUgx: String(parsed.data.openingBalanceUgx),
          status: 'open',
        })
        .returning();

      await tx.insert(cashMovements).values({
        registerId: reg.id,
        movementType: 'opening',
        direction: 'in',
        amountUgx: String(parsed.data.openingBalanceUgx),
        reference: reg.sessionCode,
        reason: 'Cashier opening balance',
        recordedByUserId: req.appUser?.id ?? null,
        recordedByName: staffName,
      });

      return reg;
    });
    await logAudit({
      userId: req.appUser?.id,
      actorName: staffName,
      action: 'open_register',
      entityType: 'cash_register',
      entityId: result.id,
      summary: `Opened register ${result.sessionCode} with UGX ${parsed.data.openingBalanceUgx.toLocaleString()}`,
    });
    res.status(201).json({ register: result });
  } catch (err) {
    if (sendRuleError(res, err)) return;
    console.error('Failed to open cash register:', err);
    res.status(500).json({ error: 'Unable to open cash register.' });
  }
});

export const cashMovementSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  registerId: z.number().int().positive(),
  movementType: z.enum(['cash_in', 'cash_out', 'float_in', 'bank_drop', 'expense', 'refund', 'adjustment']),
  direction: z.enum(['in', 'out']),
  amountUgx: z.number().positive().max(1000000000),
  reference: z.string().trim().max(80).optional().nullable(),
  reason: z.string().trim().min(2).max(250),
});

export async function postCashMovement(params: {
  payload: z.infer<typeof cashMovementSchema>;
  user: { id: number; fullName?: string | null; email: string };
}) {
  const { payload: d, user } = params;
  const staffName = user.fullName?.trim() || user.email;
  return db.transaction(async (tx) => {
    if (d.clientMutationId) {
      const existing = await tx
        .select()
        .from(cashMovements)
        .where(eq(cashMovements.clientMutationId, d.clientMutationId))
        .limit(1);
      if (existing.length > 0) return { movement: existing[0], duplicate: true, status: 200 as const };
    }
    const [reg] = await tx.select().from(cashRegisters).where(eq(cashRegisters.id, d.registerId)).for('update').limit(1);
    if (!reg) return { error: 'Cash register not found.', status: 404 as const };
    if (reg.status !== 'open') return { error: 'Cash register session is already closed.', status: 409 as const };

    const [move] = await tx
      .insert(cashMovements)
      .values({
        clientMutationId: d.clientMutationId || null,
        registerId: d.registerId,
        movementType: d.movementType,
        direction: d.direction,
        amountUgx: String(d.amountUgx),
        reference: d.reference || null,
        reason: d.reason,
        recordedByUserId: user.id,
        recordedByName: staffName,
      })
      .returning();

    const delta = d.direction === 'in' ? d.amountUgx : -d.amountUgx;
    const nextExpected = Number(reg.expectedClosingUgx) + delta;
    await tx
      .update(cashRegisters)
      .set({ expectedClosingUgx: String(nextExpected) })
      .where(eq(cashRegisters.id, reg.id));

    return { movement: move, expectedClosingUgx: nextExpected, duplicate: false, status: 201 as const };
  });
}

router.post('/finance/cash-registers/:id/movement', requireAuth, requirePermission(['finance.manage', 'pos.transact']), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = cashMovementSchema.safeParse({ ...req.body, registerId: id });
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Invalid cash movement payload.' });
    return;
  }
  try {
    const result = await postCashMovement({ payload: parsed.data, user: req.appUser! });
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(result.status).json(result);
  } catch (err) {
    console.error('Failed to record cash movement:', err);
    res.status(500).json({ error: 'Unable to record cash movement.' });
  }
});

router.post('/finance/cash-registers/:id/close', requireAuth, requirePermission(['finance.manage', 'pos.transact']), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z
    .object({
      actualClosingUgx: z.number().min(0).max(1000000000),
      varianceNote: z.string().trim().max(300).optional().nullable(),
    })
    .safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Invalid register closing payload.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const result = await db.transaction(async (tx) => {
      const [reg] = await tx.select().from(cashRegisters).where(eq(cashRegisters.id, id)).for('update').limit(1);
      if (!reg) return { error: 'Register not found.', status: 404 as const };
      if (reg.status !== 'open') return { error: 'Register is already closed.', status: 409 as const };

      const expected = Number(reg.expectedClosingUgx);
      const variance = parsed.data.actualClosingUgx - expected;
      if (variance !== 0 && (!parsed.data.varianceNote || parsed.data.varianceNote.trim().length < 3)) {
        return {
          error: `Variance detected (${variance > 0 ? 'Overage' : 'Shortage'} UGX ${Math.abs(variance).toLocaleString()}). Provide an explanation note.`,
          status: 400 as const,
        };
      }

      const [updated] = await tx
        .update(cashRegisters)
        .set({
          actualClosingUgx: String(parsed.data.actualClosingUgx),
          varianceUgx: String(variance),
          varianceNote: parsed.data.varianceNote || null,
          closedAt: new Date(),
          status: variance === 0 ? 'reconciled' : 'closed',
          reconciledByName: variance === 0 ? staffName : null,
          reconciledAt: variance === 0 ? new Date() : null,
        })
        .where(eq(cashRegisters.id, id))
        .returning();

      await tx.insert(cashMovements).values({
        registerId: id,
        movementType: 'closing',
        direction: 'out',
        amountUgx: String(parsed.data.actualClosingUgx),
        reference: reg.sessionCode,
        reason: variance === 0 ? 'Balanced cashier close' : `Closed with variance (${variance > 0 ? '+' : ''}${variance})`,
        recordedByUserId: req.appUser?.id ?? null,
        recordedByName: staffName,
      });

      return { register: updated, status: 200 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    await logAudit({
      userId: req.appUser?.id,
      actorName: staffName,
      action: 'close_register',
      entityType: 'cash_register',
      entityId: id,
      summary: `Closed register ${result.register.sessionCode} — variance UGX ${Number(result.register.varianceUgx).toLocaleString()}`,
    });
    res.json({ register: result.register });
  } catch (err) {
    console.error('Failed to close register:', err);
    res.status(500).json({ error: 'Unable to close register.' });
  }
});

router.patch('/finance/cash-registers/:id/reconcile', requireAuth, requirePermission('finance.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid register ID.' });
    return;
  }
  const staffName = actorLabel(req);
  try {
    const [updated] = await db
      .update(cashRegisters)
      .set({
        status: 'reconciled',
        reconciledByName: staffName,
        reconciledAt: new Date(),
      })
      .where(and(eq(cashRegisters.id, id), eq(cashRegisters.status, 'closed')))
      .returning();
    if (!updated) {
      res.status(409).json({ error: 'Only a closed register can be reconciled.' });
      return;
    }
    res.json({ register: updated });
  } catch (err) {
    console.error('Failed to reconcile register:', err);
    res.status(500).json({ error: 'Unable to reconcile register.' });
  }
});

// --- All 12 Financial Reports ---
router.get('/finance/reports', requireAuth, requirePermission(['reports.view', 'finance.view']), async (req, res) => {
  try {
    const today = todayIso();
    const defaultFrom = `${today.slice(0, 7)}-01`;
    const from =
      typeof req.query['from'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query['from'])
        ? req.query['from']
        : defaultFrom;
    const to =
      typeof req.query['to'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query['to'])
        ? req.query['to']
        : today;

    const [totals, returned, invRows, expRows, payRows, supPayRows, custRows, supRows] = await Promise.all([
      periodTotals(from, to),
      returnedLines(from, to),
      db
        .select({
          id: invoices.id,
          invoiceNumber: invoices.invoiceNumber,
          customerId: invoices.customerId,
          customerName: customers.fullName,
          issueDate: invoices.issueDate,
          subtotalUgx: invoices.subtotalUgx,
          discountUgx: invoices.discountUgx,
          taxUgx: invoices.taxUgx,
          totalUgx: invoices.totalUgx,
          amountPaidUgx: invoices.amountPaidUgx,
          outstandingUgx: invoices.outstandingUgx,
          status: invoices.status,
          isReversed: invoices.isReversed,
        })
        .from(invoices)
        .leftJoin(customers, eq(invoices.customerId, customers.id))
        .where(and(gte(invoices.issueDate, from), lte(invoices.issueDate, to), sql`${invoices.isReversed} = false`, sql`${invoices.status} <> 'void'`))
        .orderBy(invoices.issueDate),
      db
        .select()
        .from(expenses)
        .where(and(gte(expenses.expenseDate, from), lte(expenses.expenseDate, to)))
        .orderBy(desc(expenses.expenseDate)),
      db
        .select()
        .from(payments)
        .where(and(gte(payments.paymentDate, from), lte(payments.paymentDate, to)))
        .orderBy(desc(payments.paymentDate)),
      db
        .select()
        .from(supplierPayments)
        .where(and(gte(supplierPayments.paymentDate, from), lte(supplierPayments.paymentDate, to))),
      db.select().from(customers).orderBy(customers.fullName),
      db.select().from(suppliers).orderBy(suppliers.name),
    ]);

    const invIds = invRows.map((i) => i.id);
    const invItems = invIds.length > 0 ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invIds)) : [];

    // Daily, Weekly, Monthly, Annual revenue
    const dailyMap = new Map<string, { date: string; invoices: number; revenueUgx: number }>();
    const weeklyMap = new Map<string, { week: string; invoices: number; revenueUgx: number }>();
    const monthlyMap = new Map<string, { month: string; invoices: number; revenueUgx: number }>();
    const annualMap = new Map<string, { year: string; invoices: number; revenueUgx: number }>();

    // Sales exclude tax, which is owed to the revenue authority, and returns made in the period.
    const totalRevenueUgx = totals.netSalesUgx;
    for (const inv of invRows) {
      const total = (Number(inv.totalUgx) || 0) - (Number(inv.taxUgx) || 0);

      const d = dailyMap.get(inv.issueDate) ?? { date: inv.issueDate, invoices: 0, revenueUgx: 0 };
      d.invoices += 1; d.revenueUgx += total; dailyMap.set(inv.issueDate, d);

      const wk = isoWeekKey(inv.issueDate);
      const w = weeklyMap.get(wk) ?? { week: wk, invoices: 0, revenueUgx: 0 };
      w.invoices += 1; w.revenueUgx += total; weeklyMap.set(wk, w);

      const mk = inv.issueDate.slice(0, 7);
      const m = monthlyMap.get(mk) ?? { month: mk, invoices: 0, revenueUgx: 0 };
      m.invoices += 1; m.revenueUgx += total; monthlyMap.set(mk, m);

      const yk = inv.issueDate.slice(0, 4);
      const y = annualMap.get(yk) ?? { year: yk, invoices: 0, revenueUgx: 0 };
      y.invoices += 1; y.revenueUgx += total; annualMap.set(yk, y);
    }

    // Revenue by 12 streams + Cost of Goods Sold (COGS) from line items
    const streamMap = new Map<string, number>();
    for (const s of REVENUE_STREAMS) streamMap.set(s.key, 0);
    let cogsUgx = 0;
    // Share each invoice's order discount across its lines so the streams add up to the total.
    const shareKept = new Map(
      invRows.map((i) => {
        const subtotal = Number(i.subtotalUgx) || 0;
        return [i.id, subtotal > 0 ? (Number(i.totalUgx) - Number(i.taxUgx)) / subtotal : 1] as const;
      }),
    );
    for (const item of invItems) {
      const key = item.revenueStream || 'shop_sales';
      const value = (Number(item.lineTotalUgx) || 0) * (shareKept.get(item.invoiceId) ?? 1);
      streamMap.set(key, (streamMap.get(key) ?? 0) + value);
      cogsUgx += (Number(item.costPriceUgx) || 0) * (Number(item.quantity) || 0);
    }
    for (const line of returned) {
      streamMap.set(line.stream, (streamMap.get(line.stream) ?? 0) - line.valueUgx);
      cogsUgx -= line.costUgx;
    }
    const revenueByStream = REVENUE_STREAMS.map((s) => ({
      stream: s.key,
      label: s.label,
      revenueUgx: Math.round(streamMap.get(s.key) ?? 0),
    }));
    const grossProfitUgx = totalRevenueUgx - cogsUgx;

    // Expenses by category (exclude rejected electronic expenses from net operating costs)
    const expCatMap = new Map<string, { category: string; amountUgx: number; count: number }>();
    let totalExpensesUgx = 0;
    for (const exp of expRows) {
      if (exp.verificationStatus === 'rejected') continue;
      const amt = Number(exp.amountUgx) || 0;
      totalExpensesUgx += amt;
      const cur = expCatMap.get(exp.category) ?? { category: exp.category, amountUgx: 0, count: 0 };
      cur.amountUgx += amt; cur.count += 1; expCatMap.set(exp.category, cur);
    }
    const expensesByCategory = Array.from(expCatMap.values()).sort((a, b) => b.amountUgx - a.amountUgx);

    // Payments & Cash flow inflows — strictly separate verified vs unverified vs rejected
    const payMap = new Map<string, { method: string; count: number; verifiedUgx: number; unverifiedUgx: number; totalUgx: number }>();
    let totalCollectedUgx = 0;
    let unverifiedPaymentsUgx = 0;
    let rejectedPaymentsUgx = 0;
    let refundsTotal = 0;
    for (const p of payRows) {
      const amt = Number(p.amountUgx) || 0;
      if (p.verificationStatus === 'rejected') {
        rejectedPaymentsUgx += amt;
        continue;
      }
      // "Credit" rows are store credit, not money.
      if (p.paymentMethod === 'credit') continue;
      if (p.isReversal && p.verificationStatus === 'verified') refundsTotal += -amt;
      const cur = payMap.get(p.paymentMethod) ?? { method: p.paymentMethod, count: 0, verifiedUgx: 0, unverifiedUgx: 0, totalUgx: 0 };
      cur.count += 1;
      cur.totalUgx += amt;
      if (p.verificationStatus === 'verified') {
        cur.verifiedUgx += amt;
        totalCollectedUgx += amt;
      } else if (p.verificationStatus === 'unverified') {
        cur.unverifiedUgx += amt;
        unverifiedPaymentsUgx += amt;
      }
      payMap.set(p.paymentMethod, cur);
    }
    const supPaidTotal = supPayRows
      .filter((r) => r.verificationStatus !== 'rejected')
      .reduce((s, r) => s + (Number(r.amountUgx) || 0), 0);
    // Collections are already net of refunds, so refunds are shown but not subtracted again.
    const totalOutUgx = totalExpensesUgx + supPaidTotal;

    // Customer balances (all-time receivables per customer)
    const allCustInvs = await db
      .select({
        customerId: invoices.customerId,
        totalUgx: invoices.totalUgx,
        amountPaidUgx: invoices.amountPaidUgx,
        outstandingUgx: invoices.outstandingUgx,
        status: invoices.status,
        isReversed: invoices.isReversed,
      })
      .from(invoices)
      .where(and(sql`${invoices.customerId} IS NOT NULL`, sql`${invoices.isReversed} = false`, sql`${invoices.status} <> 'void'`));

    const custAgg = new Map<number, { invoicedUgx: number; paidUgx: number; outstandingUgx: number }>();
    for (const inv of allCustInvs) {
      if (!inv.customerId) continue;
      const cur = custAgg.get(inv.customerId) ?? { invoicedUgx: 0, paidUgx: 0, outstandingUgx: 0 };
      cur.invoicedUgx += Number(inv.totalUgx) || 0;
      cur.paidUgx += Number(inv.amountPaidUgx) || 0;
      cur.outstandingUgx += Number(inv.outstandingUgx) || 0;
      custAgg.set(inv.customerId, cur);
    }
    const customerBalances = custRows
      .map((c) => {
        const agg = custAgg.get(c.id) ?? { invoicedUgx: 0, paidUgx: 0, outstandingUgx: 0 };
        return {
          customerId: c.id,
          customerName: c.fullName,
          phone: c.phone,
          invoicedUgx: agg.invoicedUgx,
          paidUgx: agg.paidUgx,
          outstandingUgx: agg.outstandingUgx,
        };
      })
      .filter((c) => c.invoicedUgx > 0)
      .sort((a, b) => b.outstandingUgx - a.outstandingUgx);

    const customerReceivablesUgx = customerBalances.reduce((s, c) => s + c.outstandingUgx, 0);
    const supplierBalances = supRows.map((s) => ({
      supplierId: s.id,
      supplierName: s.name,
      phone: s.phone,
      creditTerms: s.creditTerms,
      balanceUgx: Number(s.balanceUgx) || 0,
    }));
    const supplierPayablesUgx = supplierBalances.reduce((s, r) => s + r.balanceUgx, 0);
    const netProfitUgx = grossProfitUgx - totalExpensesUgx;

    res.json({
      reports: {
        from,
        to,
        summary: {
          totalRevenueUgx,
          taxCollectedUgx: totals.taxUgx,
          returnsUgx: totals.returnsUgx,
          cogsUgx,
          grossProfitUgx,
          totalExpensesUgx,
          netProfitUgx,
          totalCollectedUgx,
          unverifiedPaymentsUgx,
          rejectedPaymentsUgx,
          customerReceivablesUgx,
          supplierPayablesUgx,
          invoiceCount: invRows.length,
        },
        dailyRevenue: Array.from(dailyMap.values()),
        weeklyRevenue: Array.from(weeklyMap.values()),
        monthlyRevenue: Array.from(monthlyMap.values()),
        annualRevenue: Array.from(annualMap.values()),
        revenueByStream,
        expensesByCategory,
        expensesList: expRows,
        profitAndLoss: {
          revenueTotalUgx: totalRevenueUgx,
          cogsUgx,
          grossProfitUgx,
          expenseTotalUgx: totalExpensesUgx,
          netProfitUgx,
          streams: revenueByStream,
          expenseCategories: expensesByCategory.map((e) => ({ category: e.category, amountUgx: e.amountUgx })),
        },
        cashFlow: {
          inflowsByMethod: Array.from(payMap.values()).map((p) => ({
            method: p.method,
            verifiedUgx: p.verifiedUgx,
            unverifiedUgx: p.unverifiedUgx,
            totalUgx: p.totalUgx,
          })),
          outflows: {
            expensesUgx: totalExpensesUgx,
            supplierPaymentsUgx: supPaidTotal,
            refundsUgx: refundsTotal,
            totalOutUgx,
          },
          netCashFlowUgx: totalCollectedUgx - totalOutUgx,
        },
        customerBalances,
        supplierBalances,
        paymentReport: Array.from(payMap.values()),
        salesReport: invRows.map((i) => ({
          invoiceNumber: i.invoiceNumber,
          date: i.issueDate,
          customerName: i.customerName || 'Walk-in',
          status: i.status,
          subtotalUgx: Number(i.subtotalUgx) || 0,
          discountUgx: Number(i.discountUgx) || 0,
          taxUgx: Number(i.taxUgx) || 0,
          totalUgx: Number(i.totalUgx) || 0,
          paidUgx: Number(i.amountPaidUgx) || 0,
          outstandingUgx: Number(i.outstandingUgx) || 0,
        })),
      },
    });
  } catch (err) {
    console.error('Failed to generate financial reports:', err);
    res.status(500).json({ error: 'Unable to generate financial reports.' });
  }
});

export { REVENUE_LABEL_MAP };
export default router;
