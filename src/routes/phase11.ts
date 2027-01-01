/**
 * @fileoverview Phase 11 API routes: offline-first snapshot download (`GET /api/sync/pull`),
 * queued binary file upload (`POST /api/sync/upload-file`), farm/farm-visit CRUD, and
 * offline mutation handlers invoked by `POST /api/sync/push` in `server.ts`.
 *
 * Security notes:
 * - `/api/sync/pull` filters returned datasets strictly by the caller's RBAC permissions
 *   so devices never cache unauthorized clinical, pharmacy, or financial records.
 * - Queued file uploads allow only JPEG/PNG/WebP/PDF up to 2 MB (`MAX_UPLOAD_BYTES`).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Router } from 'express';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  animals,
  appointments,
  consultations,
  customers,
  dewormings,
  expenses,
  farms,
  farmVisits,
  followUpVisits,
  herdEvents,
  invoices,
  patientAttachments,
  payments,
  prescriptions,
  productBatches,
  products,
  serviceRequests,
  stockTransactions,
  surgeries,
  syncLogs,
  vaccinations,
} from '../db/schema.ts';
import { requireAuth, requirePermission, type AuthRequest, type AuthUserRecord } from '../middleware/auth.ts';
import { hasValidFileSignature } from '../lib/upload-security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_ROOT = path.resolve(__dirname, '..', '..', 'uploads');

const router = Router();

const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const ACTIVE_APPOINTMENT_STATUSES = ['pending', 'approved', 'confirmed', 'rescheduled', 'in_progress'] as const;

function hasPerm(user: AuthUserRecord, perm: string | string[]): boolean {
  if (user.roleSlug === 'admin') return true;
  const list = Array.isArray(perm) ? perm : [perm];
  return list.some((p) => user.permissions.includes(p));
}

function generateBookingRef(prefix: string): string {
  const compact = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${prefix}-${compact}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export async function resolveServerIdByMutation(
  entity: 'customers' | 'farms' | 'animals' | 'consultations' | 'service_requests',
  mutationId?: string | null,
): Promise<number | null> {
  if (!mutationId || mutationId.length < 8) return null;
  if (entity === 'customers') {
    const [row] = await db
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.clientMutationId, mutationId))
      .limit(1);
    return row?.id ?? null;
  }
  if (entity === 'farms') {
    const [row] = await db
      .select({ id: farms.id })
      .from(farms)
      .where(eq(farms.clientMutationId, mutationId))
      .limit(1);
    return row?.id ?? null;
  }
  if (entity === 'animals') {
    const [row] = await db
      .select({ id: animals.id })
      .from(animals)
      .where(eq(animals.clientMutationId, mutationId))
      .limit(1);
    return row?.id ?? null;
  }
  if (entity === 'consultations') {
    const [row] = await db
      .select({ id: consultations.id })
      .from(consultations)
      .where(eq(consultations.clientMutationId, mutationId))
      .limit(1);
    return row?.id ?? null;
  }
  const [row] = await db
    .select({ id: serviceRequests.id })
    .from(serviceRequests)
    .where(eq(serviceRequests.clientMutationId, mutationId))
    .limit(1);
  return row?.id ?? null;
}

// --- Farm & Farm Visit Sync Handlers (called by /api/sync/push) ---
const farmSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customerMutationId: z.string().min(8).max(128).optional(),
  farmName: z.string().trim().min(2).max(160),
  location: z.string().trim().min(2).max(200),
  primarySpecies: z.string().trim().min(2).max(80).default('cattle'),
  sizeDescription: z.string().trim().max(200).nullable().optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
});

export async function handleOfflineFarmCreate(params: {
  clientMutationId: string;
  deviceId: string;
  user: AuthUserRecord;
  payload: Record<string, unknown>;
}): Promise<{ status: 'applied' | 'duplicate' | 'conflict' | 'error'; message?: string; serverId?: number }> {
  if (!hasPerm(params.user, ['farms.manage', 'customers.manage'])) {
    return { status: 'error', message: 'Insufficient permission to register farms.' };
  }
  const existing = await db
    .select({ id: farms.id })
    .from(farms)
    .where(eq(farms.clientMutationId, params.clientMutationId))
    .limit(1);
  if (existing.length > 0) {
    return { status: 'duplicate', serverId: existing[0].id };
  }
  const parsed = farmSchema.safeParse(params.payload);
  if (!parsed.success) {
    return { status: 'error', message: 'Invalid farm record payload.' };
  }
  let customerId = parsed.data.customerId ?? null;
  if (!customerId && parsed.data.customerMutationId) {
    customerId = await resolveServerIdByMutation('customers', parsed.data.customerMutationId);
  }
  if (!customerId) {
    return { status: 'error', message: 'Farm owner (customer) not synced yet.' };
  }
  const [created] = await db
    .insert(farms)
    .values({
      clientMutationId: params.clientMutationId,
      customerId,
      farmName: parsed.data.farmName,
      location: parsed.data.location,
      primarySpecies: parsed.data.primarySpecies,
      sizeDescription: parsed.data.sizeDescription ?? null,
      notes: parsed.data.notes ?? null,
      version: 1,
    })
    .returning();
  await db.insert(syncLogs).values({
    clientMutationId: params.clientMutationId,
    deviceId: params.deviceId,
    userId: params.user.id,
    entityType: 'farms',
    operation: 'create',
    status: 'applied',
    details: { farmId: created.id },
  });
  return { status: 'applied', serverId: created.id };
}

const farmVisitSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customerMutationId: z.string().min(8).max(128).optional(),
  farmId: z.number().int().positive().nullable().optional(),
  farmMutationId: z.string().min(8).max(128).optional(),
  visitDate: z.string().trim().min(8).max(20),
  purpose: z.string().trim().min(2).max(240),
  location: z.string().trim().min(2).max(200),
  findings: z.string().trim().max(3000).nullable().optional(),
  recommendations: z.string().trim().max(3000).nullable().optional(),
  herdSizeSeen: z.number().int().nonnegative().max(1000000).nullable().optional(),
  sickCount: z.number().int().nonnegative().max(1000000).nullable().optional(),
  mortalityCount: z.number().int().nonnegative().max(1000000).nullable().optional(),
  treatmentsSummary: z.string().trim().max(3000).nullable().optional(),
  nextVisitDueDate: z.string().trim().max(20).nullable().optional(),
  vetSignatureName: z.string().trim().max(120).nullable().optional(),
  status: z.enum(['pending', 'scheduled', 'completed', 'cancelled']).default('scheduled'),
  feeUgx: z.union([z.number().nonnegative(), z.string()]).optional().default('0'),
});

export async function handleOfflineFarmVisitCreate(params: {
  clientMutationId: string;
  deviceId: string;
  user: AuthUserRecord;
  payload: Record<string, unknown>;
}): Promise<{ status: 'applied' | 'duplicate' | 'conflict' | 'error'; message?: string; serverId?: number }> {
  if (!hasPerm(params.user, ['farms.manage', 'consultations.manage'])) {
    return { status: 'error', message: 'Insufficient permission to record farm visits.' };
  }
  const existing = await db
    .select({ id: farmVisits.id })
    .from(farmVisits)
    .where(eq(farmVisits.clientMutationId, params.clientMutationId))
    .limit(1);
  if (existing.length > 0) {
    return { status: 'duplicate', serverId: existing[0].id };
  }
  const parsed = farmVisitSchema.safeParse(params.payload);
  if (!parsed.success) {
    return { status: 'error', message: 'Invalid farm visit payload.' };
  }
  let customerId = parsed.data.customerId ?? null;
  if (!customerId && parsed.data.customerMutationId) {
    customerId = await resolveServerIdByMutation('customers', parsed.data.customerMutationId);
  }
  if (!customerId) {
    return { status: 'error', message: 'Customer for farm visit has not synced yet.' };
  }
  let farmId = parsed.data.farmId ?? null;
  if (!farmId && parsed.data.farmMutationId) {
    farmId = await resolveServerIdByMutation('farms', parsed.data.farmMutationId);
  }
  const [created] = await db
    .insert(farmVisits)
    .values({
      clientMutationId: params.clientMutationId,
      customerId,
      farmId,
      assignedUserId: params.user.id,
      visitDate: parsed.data.visitDate,
      purpose: parsed.data.purpose,
      location: parsed.data.location,
      findings: parsed.data.findings ?? null,
      recommendations: parsed.data.recommendations ?? null,
      herdSizeSeen: parsed.data.herdSizeSeen ?? null,
      sickCount: parsed.data.sickCount ?? null,
      mortalityCount: parsed.data.mortalityCount ?? null,
      treatmentsSummary: parsed.data.treatmentsSummary ?? null,
      nextVisitDueDate: parsed.data.nextVisitDueDate ?? null,
      vetSignatureName: parsed.data.vetSignatureName ?? (params.user.fullName || params.user.email),
      status: parsed.data.status,
      feeUgx: String(parsed.data.feeUgx ?? '0'),
      version: 1,
    })
    .returning();
  await db.insert(syncLogs).values({
    clientMutationId: params.clientMutationId,
    deviceId: params.deviceId,
    userId: params.user.id,
    entityType: 'farm_visits',
    operation: 'create',
    status: 'applied',
    details: { farmVisitId: created.id },
  });
  return { status: 'applied', serverId: created.id };
}

const offlineStockTxSchema = z.object({
  productId: z.number().int().positive(),
  batchId: z.number().int().positive().nullable().optional(),
  transactionType: z.enum([
    'purchase',
    'sale',
    'dispensed',
    'adjustment',
    'expired',
    'return',
    'transfer',
    'damaged',
    'stocktake',
  ]),
  quantityChange: z.number().int().refine((v) => v !== 0, 'Quantity change must be non-zero'),
  unitCostUgx: z.union([z.number().nonnegative(), z.string()]).nullable().optional(),
  fromLocation: z.string().trim().max(120).nullable().optional(),
  toLocation: z.string().trim().max(120).nullable().optional(),
  reason: z.string().trim().max(300).nullable().optional(),
  reference: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export async function handleOfflineStockTransactionCreate(params: {
  clientMutationId: string;
  deviceId: string;
  user: AuthUserRecord;
  payload: Record<string, unknown>;
}): Promise<{ status: 'applied' | 'duplicate' | 'conflict' | 'error'; message?: string; serverId?: number }> {
  if (!hasPerm(params.user, ['inventory.manage', 'pharmacy.manage', 'pos.transact'])) {
    return { status: 'error', message: 'Insufficient permission to record stock movements.' };
  }
  const existing = await db
    .select({ id: stockTransactions.id })
    .from(stockTransactions)
    .where(eq(stockTransactions.clientMutationId, params.clientMutationId))
    .limit(1);
  if (existing.length > 0) {
    return { status: 'duplicate', serverId: existing[0].id };
  }
  const parsed = offlineStockTxSchema.safeParse(params.payload);
  if (!parsed.success) {
    return { status: 'error', message: 'Invalid stock movement record.' };
  }

  const outcome = await db.transaction(async (tx) => {
    const [prod] = await tx
      .select()
      .from(products)
      .where(eq(products.id, parsed.data.productId))
      .for('update')
      .limit(1);
    if (!prod) {
      return { status: 'error' as const, message: 'Product not found on server.' };
    }
    const [updatedProd] = await tx
      .update(products)
      .set({
        stockQty: sql`${products.stockQty} + ${parsed.data.quantityChange}`,
        updatedAt: new Date(),
      })
      .where(eq(products.id, prod.id))
      .returning({ stockQty: products.stockQty });
    const newBalance = updatedProd.stockQty;
    const isNegativeStock = newBalance < 0;

    if (parsed.data.batchId) {
      await tx
        .select({ id: productBatches.id })
        .from(productBatches)
        .where(eq(productBatches.id, parsed.data.batchId))
        .for('update')
        .limit(1);
      await tx
        .update(productBatches)
        .set({
          quantityRemaining: sql`${productBatches.quantityRemaining} + ${parsed.data.quantityChange}`,
          updatedAt: new Date(),
        })
        .where(eq(productBatches.id, parsed.data.batchId));
    }

    const [created] = await tx
      .insert(stockTransactions)
      .values({
        clientMutationId: params.clientMutationId,
        productId: prod.id,
        batchId: parsed.data.batchId ?? null,
        transactionType: parsed.data.transactionType,
        quantityChange: parsed.data.quantityChange,
        balanceAfter: newBalance,
        unitCostUgx:
          parsed.data.unitCostUgx !== null && parsed.data.unitCostUgx !== undefined
            ? String(parsed.data.unitCostUgx)
            : null,
        fromLocation: parsed.data.fromLocation ?? null,
        toLocation: parsed.data.toLocation ?? null,
        reason: parsed.data.reason ?? 'Offline stock movement',
        reference: parsed.data.reference ?? null,
        notes: isNegativeStock
          ? `${parsed.data.notes ?? ''} [Reconciliation alert: negative stock ${newBalance}]`.trim()
          : parsed.data.notes ?? null,
        recordedByUserId: params.user.id,
      })
      .returning();

    return {
      status: isNegativeStock ? ('conflict' as const) : ('applied' as const),
      serverId: created.id,
      message: isNegativeStock
        ? `Stock movement logged via ledger, but ${prod.name} balance dropped to ${newBalance}. Review stock count.`
        : undefined,
    };
  });

  await db.insert(syncLogs).values({
    clientMutationId: params.clientMutationId,
    deviceId: params.deviceId,
    userId: params.user.id,
    entityType: 'stock_transactions',
    operation: 'create',
    status: outcome.status,
    details: { message: outcome.message ?? null },
  });
  return outcome;
}

const staffApptOfflineSchema = z.object({
  customerId: z.number().int().positive().nullable().optional(),
  customerName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(30),
  email: z.string().trim().email().max(160).nullable().optional(),
  animalName: z.string().trim().min(1).max(120),
  animalSpecies: z.string().trim().min(2).max(60),
  breed: z.string().trim().max(80).nullable().optional(),
  animalAge: z.string().trim().max(60).nullable().optional(),
  serviceType: z.string().trim().min(2).max(120),
  appointmentDate: z.string().trim().min(8).max(20),
  appointmentTime: z.string().trim().min(4).max(10),
  location: z.string().trim().min(2).max(200),
  description: z.string().trim().min(2).max(2000),
  additionalInfo: z.string().trim().max(1000).nullable().optional(),
  photoUrl: z.string().trim().max(500).nullable().optional(),
});

export async function handleOfflineStaffAppointmentCreate(params: {
  clientMutationId: string;
  deviceId: string;
  user: AuthUserRecord;
  payload: Record<string, unknown>;
}): Promise<{
  status: 'applied' | 'duplicate' | 'conflict' | 'error';
  message?: string;
  serverId?: number;
  reference?: string;
}> {
  if (!hasPerm(params.user, 'appointments.manage')) {
    return { status: 'error', message: 'Insufficient permission to create staff appointments.' };
  }
  const existing = await db
    .select({ id: appointments.id, bookingRef: appointments.bookingRef })
    .from(appointments)
    .where(eq(appointments.clientMutationId, params.clientMutationId))
    .limit(1);
  if (existing.length > 0) {
    return { status: 'duplicate', serverId: existing[0].id, reference: existing[0].bookingRef };
  }
  const parsed = staffApptOfflineSchema.safeParse(params.payload);
  if (!parsed.success) {
    return { status: 'error', message: 'Invalid offline appointment payload.' };
  }

  // Competing appointment policy: NEVER silently discard or double-confirm!
  // Save as pending with explicit conflict warning if slot is already occupied.
  const competing = await db
    .select({ id: appointments.id, bookingRef: appointments.bookingRef })
    .from(appointments)
    .where(
      and(
        eq(appointments.appointmentDate, parsed.data.appointmentDate),
        eq(appointments.appointmentTime, parsed.data.appointmentTime),
        inArray(appointments.status, [...ACTIVE_APPOINTMENT_STATUSES]),
      ),
    )
    .limit(1);

  const hasConflict = competing.length > 0;
  const bookingRef = generateBookingRef('HVS-AP');
  const [created] = await db
    .insert(appointments)
    .values({
      bookingRef,
      clientMutationId: params.clientMutationId,
      customerId: parsed.data.customerId ?? null,
      customerName: parsed.data.customerName,
      phone: parsed.data.phone,
      email: parsed.data.email ?? null,
      animalName: parsed.data.animalName,
      animalSpecies: parsed.data.animalSpecies,
      breed: parsed.data.breed ?? null,
      animalAge: parsed.data.animalAge ?? null,
      serviceType: parsed.data.serviceType,
      appointmentDate: parsed.data.appointmentDate,
      appointmentTime: parsed.data.appointmentTime,
      location: parsed.data.location,
      description: parsed.data.description,
      additionalInfo: parsed.data.additionalInfo ?? null,
      photoUrl: typeof parsed.data.photoUrl === 'string' && parsed.data.photoUrl.startsWith('/uploads/')
        ? parsed.data.photoUrl
        : null,
      status: 'pending',
      hasConflict,
      conflictNote: hasConflict
        ? `COMPETING SLOT FLAG: Conflicts with ${competing[0].bookingRef} (${parsed.data.appointmentDate} ${parsed.data.appointmentTime}).`
        : null,
      staffNotes: hasConflict
        ? `COMPETING SLOT FLAG: Conflicts with ${competing[0].bookingRef} (${parsed.data.appointmentDate} ${parsed.data.appointmentTime}). Confirm or reschedule before approving.`
        : 'Synced from offline device; awaiting confirmation.',
    })
    .returning();

  await db.insert(syncLogs).values({
    clientMutationId: params.clientMutationId,
    deviceId: params.deviceId,
    userId: params.user.id,
    entityType: 'appointments',
    operation: 'create',
    status: hasConflict ? 'conflict' : 'applied',
    details: { bookingRef, competingRef: competing[0]?.bookingRef ?? null },
  });

  return {
    status: hasConflict ? 'conflict' : 'applied',
    serverId: created.id,
    reference: bookingRef,
    message: hasConflict
      ? `Saved as pending (${bookingRef}), flagged for confirmation because slot conflicts with ${competing[0].bookingRef}.`
      : `Queued appointment saved as pending (${bookingRef}).`,
  };
}

// --- Role-Scoped Offline Data Pull (NEVER dumps all patient data indiscriminately) ---
router.get('/sync/pull', requireAuth, async (req: AuthRequest, res) => {
  const user = req.appUser!;
  if (!user.isStaff) {
    res.status(403).json({
      error: 'Customers must use the dedicated Customer Portal offline cache endpoints.',
    });
    return;
  }

  try {
    const scopeNotes: string[] = [];
    const payload: Record<string, unknown> = {
      pulledAt: new Date().toISOString(),
      roleSlug: user.roleSlug,
      deviceId: user.deviceId,
      scope: scopeNotes,
    };

    if (hasPerm(user, ['customers.view', 'patients.view', 'pos.view', 'appointments.view', 'farms.view'])) {
      payload['customers'] = await db
        .select({
          id: customers.id,
          clientMutationId: customers.clientMutationId,
          fullName: customers.fullName,
          phone: customers.phone,
          location: customers.location,
          customerType: customers.customerType,
          version: customers.version,
          updatedAt: customers.updatedAt,
        })
        .from(customers)
        .orderBy(desc(customers.updatedAt))
        .limit(200);
      scopeNotes.push('customers (minimal contact fields, max 200)');
    }

    if (hasPerm(user, ['farms.view', 'patients.view'])) {
      payload['farms'] = await db.select().from(farms).orderBy(desc(farms.updatedAt)).limit(120);
      payload['farmVisits'] = await db.select().from(farmVisits).orderBy(desc(farmVisits.updatedAt)).limit(120);
      payload['herdEvents'] = await db.select().from(herdEvents).orderBy(desc(herdEvents.eventDate)).limit(150);
      scopeNotes.push('farms, farm_visits & herd_events (max 150)');
    }

    if (hasPerm(user, ['patients.view', 'appointments.view', 'consultations.view'])) {
      payload['followUps'] = await db.select().from(followUpVisits).orderBy(desc(followUpVisits.dueDate)).limit(150);
      scopeNotes.push('follow_ups (recent 150)');
    }

    if (hasPerm(user, ['patients.view', 'consultations.view', 'vaccinations.view'])) {
      // Only cache full patient demographics for roles authorised to view patients
      payload['animals'] = await db
        .select({
          id: animals.id,
          animalCode: animals.animalCode,
          clientMutationId: animals.clientMutationId,
          customerId: animals.customerId,
          farmId: animals.farmId,
          tagOrName: animals.tagOrName,
          species: animals.species,
          breed: animals.breed,
          sex: animals.sex,
          estimatedAge: animals.estimatedAge,
          weightKg: animals.weightKg,
          status: animals.status,
          allergies: animals.allergies,
          medicalWarnings: animals.medicalWarnings,
          medicalHistorySummary: animals.medicalHistorySummary,
          version: animals.version,
          updatedAt: animals.updatedAt,
        })
        .from(animals)
        .orderBy(desc(animals.updatedAt))
        .limit(200);
      scopeNotes.push('animals (active summary, max 200)');
    }

    if (hasPerm(user, ['appointments.view', 'dashboard.view'])) {
      payload['appointments'] = await db
        .select()
        .from(appointments)
        .orderBy(desc(appointments.appointmentDate))
        .limit(120);
      payload['serviceRequests'] = await db
        .select()
        .from(serviceRequests)
        .orderBy(desc(serviceRequests.createdAt))
        .limit(60);
      scopeNotes.push('appointments (recent 120) & service_requests (recent 60)');
    }

    if (hasPerm(user, 'consultations.view')) {
      payload['consultations'] = await db
        .select()
        .from(consultations)
        .orderBy(desc(consultations.updatedAt))
        .limit(100);
      payload['surgeries'] = await db
        .select()
        .from(surgeries)
        .orderBy(desc(surgeries.updatedAt))
        .limit(60);
      scopeNotes.push('consultations & surgeries (recent clinical records)');
    }

    if (hasPerm(user, ['prescriptions.view', 'pharmacy.view'])) {
      payload['prescriptions'] = await db
        .select()
        .from(prescriptions)
        .orderBy(desc(prescriptions.createdAt))
        .limit(120);
      scopeNotes.push('prescriptions (recent 120)');
    }

    if (hasPerm(user, ['vaccinations.view', 'patients.view'])) {
      payload['vaccinations'] = await db
        .select()
        .from(vaccinations)
        .orderBy(desc(vaccinations.dateAdministered))
        .limit(150);
      payload['dewormings'] = await db
        .select()
        .from(dewormings)
        .orderBy(desc(dewormings.dateAdministered))
        .limit(150);
      scopeNotes.push('vaccinations & dewormings (recent 150)');
    }

    if (hasPerm(user, ['pharmacy.view', 'shop.view', 'pos.view', 'inventory.view'])) {
      payload['products'] = await db
        .select()
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(products.name)
        .limit(300);
      payload['productBatches'] = await db
        .select()
        .from(productBatches)
        .where(eq(productBatches.isActive, true))
        .orderBy(productBatches.expiryDate)
        .limit(300);
      payload['stockTransactions'] = await db
        .select()
        .from(stockTransactions)
        .orderBy(desc(stockTransactions.createdAt))
        .limit(150);
      scopeNotes.push('products, batches & recent stock ledger');
    }

    if (hasPerm(user, ['finance.view', 'pos.view'])) {
      payload['invoices'] = await db
        .select()
        .from(invoices)
        .orderBy(desc(invoices.createdAt))
        .limit(120);
      payload['payments'] = await db
        .select()
        .from(payments)
        .orderBy(desc(payments.createdAt))
        .limit(120);
      scopeNotes.push('invoices & payments (recent 120)');
    }

    if (hasPerm(user, ['expenses.view', 'finance.view'])) {
      payload['expenses'] = await db
        .select()
        .from(expenses)
        .orderBy(desc(expenses.createdAt))
        .limit(120);
      scopeNotes.push('expenses (recent 120)');
    }

    res.json(payload);
  } catch (error) {
    console.error('Role-scoped offline pull failed:', error);
    res.status(500).json({ error: 'Unable to prepare offline data snapshot.' });
  }
});

// --- Offline Pending File Upload Sync ---
const uploadSyncSchema = z.object({
  entityType: z.enum(['animals', 'patient_attachments', 'service_requests', 'appointments']),
  entityServerId: z.number().int().positive().nullable().optional(),
  entityMutationId: z.string().min(8).max(128).nullable().optional(),
  fileName: z.string().trim().min(1).max(180),
  mimeType: z.string().trim(),
  dataBase64: z.string().min(16),
});

router.post('/sync/upload-file', requireAuth, async (req: AuthRequest, res) => {
  if (!req.appUser!.isStaff) {
    res.status(403).json({ error: 'Forbidden.' });
    return;
  }
  const parsed = uploadSyncSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid offline file payload.' });
    return;
  }

  const ext = ALLOWED_MIME_EXT[parsed.data.mimeType];
  if (!ext) {
    res.status(400).json({ error: 'Unsupported file type. Use JPEG, PNG, WebP, or PDF.' });
    return;
  }

  const requiredPerms =
    parsed.data.entityType === 'animals' || parsed.data.entityType === 'patient_attachments'
      ? ['patients.manage', 'consultations.manage', 'vaccinations.manage', 'laboratory.manage']
      : ['appointments.manage'];
  if (!hasPerm(req.appUser!, requiredPerms)) {
    res.status(403).json({ error: 'Forbidden: Insufficient permissions for this file upload.' });
    return;
  }

  try {
    const cleanBase64 = parsed.data.dataBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'File must be between 1 byte and 2 MB.' });
      return;
    }
    if (!hasValidFileSignature(buffer, parsed.data.mimeType)) {
      res.status(400).json({ error: 'Uploaded file contents do not match the declared file type.' });
      return;
    }

    fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    const safeFileName = `${crypto.randomUUID()}${ext}`;
    const fullPath = path.resolve(UPLOADS_ROOT, safeFileName);
    if (!fullPath.startsWith(`${UPLOADS_ROOT}${path.sep}`)) {
      res.status(400).json({ error: 'Invalid file destination.' });
      return;
    }
    fs.writeFileSync(fullPath, buffer);
    const fileUrl = `/uploads/${safeFileName}`;

    // Resolve entity ID if uploaded offline alongside a newly created parent mutation
    let targetId = parsed.data.entityServerId ?? null;
    if (!targetId && parsed.data.entityMutationId) {
      if (parsed.data.entityType === 'animals' || parsed.data.entityType === 'patient_attachments') {
        targetId = await resolveServerIdByMutation('animals', parsed.data.entityMutationId);
      } else if (parsed.data.entityType === 'service_requests') {
        targetId = await resolveServerIdByMutation('service_requests', parsed.data.entityMutationId);
      } else if (parsed.data.entityType === 'appointments') {
        const [row] = await db
          .select({ id: appointments.id })
          .from(appointments)
          .where(eq(appointments.clientMutationId, parsed.data.entityMutationId))
          .limit(1);
        targetId = row?.id ?? null;
      }
    }

    if (targetId && parsed.data.entityType === 'animals') {
      await db
        .update(animals)
        .set({ photoUrl: fileUrl, updatedAt: new Date() })
        .where(eq(animals.id, targetId));
    } else if (targetId && parsed.data.entityType === 'patient_attachments') {
      await db.insert(patientAttachments).values({
        animalId: targetId,
        category: ext === '.pdf' ? 'document' : 'photo',
        title: parsed.data.fileName.slice(0, 120),
        fileUrl,
        notes: 'Uploaded from offline device queue.',
        uploadedByName: req.appUser!.fullName || req.appUser!.email,
      });
    } else if (targetId && parsed.data.entityType === 'service_requests') {
      await db
        .update(serviceRequests)
        .set({ photoUrl: fileUrl, updatedAt: new Date() })
        .where(eq(serviceRequests.id, targetId));
    } else if (targetId && parsed.data.entityType === 'appointments') {
      await db
        .update(appointments)
        .set({ photoUrl: fileUrl, updatedAt: new Date() })
        .where(eq(appointments.id, targetId));
    }

    res.status(201).json({ fileUrl, linkedEntityId: targetId });
  } catch (error) {
    console.error('Offline file sync failed:', error);
    res.status(500).json({ error: 'Unable to save uploaded file.' });
  }
});

// --- Real Farms & Farm Visits Management API ---
router.get('/farms', requireAuth, requirePermission(['farms.view', 'patients.view']), async (_req, res) => {
  try {
    const [farmRows, customerRows] = await Promise.all([
      db.select().from(farms).orderBy(desc(farms.updatedAt)).limit(200),
      db.select({ id: customers.id, fullName: customers.fullName, phone: customers.phone }).from(customers),
    ]);
    const custMap = new Map(customerRows.map((c) => [c.id, c]));
    res.json({
      farms: farmRows.map((f) => ({
        ...f,
        customerName: custMap.get(f.customerId)?.fullName ?? 'Unknown',
        customerPhone: custMap.get(f.customerId)?.phone ?? '',
      })),
    });
  } catch (error) {
    console.error('Failed to load farms:', error);
    res.status(500).json({ error: 'Unable to load farms.' });
  }
});

router.post('/farms', requireAuth, requirePermission(['farms.manage', 'customers.manage']), async (req: AuthRequest, res) => {
  const parsed = farmSchema.safeParse(req.body);
  if (!parsed.success || !parsed.data.customerId) {
    res.status(400).json({ error: 'Valid farm name, location, and owner are required.' });
    return;
  }
  try {
    const clientMutationId =
      typeof req.body?.clientMutationId === 'string' && req.body.clientMutationId.length >= 8
        ? req.body.clientMutationId
        : null;
    if (clientMutationId) {
      const existing = await db
        .select()
        .from(farms)
        .where(eq(farms.clientMutationId, clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.json({ farm: existing[0], duplicate: true });
        return;
      }
    }
    const [created] = await db
      .insert(farms)
      .values({
        clientMutationId,
        customerId: parsed.data.customerId,
        farmName: parsed.data.farmName,
        location: parsed.data.location,
        primarySpecies: parsed.data.primarySpecies,
        sizeDescription: parsed.data.sizeDescription ?? null,
        notes: parsed.data.notes ?? null,
        version: 1,
      })
      .returning();
    res.status(201).json({ farm: created });
  } catch (error) {
    console.error('Failed to create farm:', error);
    res.status(500).json({ error: 'Unable to register farm.' });
  }
});

router.get('/farm-visits', requireAuth, requirePermission(['farms.view', 'patients.view']), async (_req, res) => {
  try {
    const [visitRows, customerRows, farmRows] = await Promise.all([
      db.select().from(farmVisits).orderBy(desc(farmVisits.visitDate), desc(farmVisits.createdAt)).limit(200),
      db.select({ id: customers.id, fullName: customers.fullName }).from(customers),
      db.select({ id: farms.id, farmName: farms.farmName }).from(farms),
    ]);
    const custMap = new Map(customerRows.map((c) => [c.id, c.fullName]));
    const farmMap = new Map(farmRows.map((f) => [f.id, f.farmName]));
    res.json({
      visits: visitRows.map((v) => ({
        ...v,
        customerName: custMap.get(v.customerId) ?? 'Client',
        farmName: v.farmId ? (farmMap.get(v.farmId) ?? 'Farm') : '—',
      })),
    });
  } catch (error) {
    console.error('Failed to load farm visits:', error);
    res.status(500).json({ error: 'Unable to load farm visits.' });
  }
});

router.post('/farm-visits', requireAuth, requirePermission(['farms.manage', 'consultations.manage']), async (req: AuthRequest, res) => {
  const parsed = farmVisitSchema.safeParse(req.body);
  if (!parsed.success || !parsed.data.customerId) {
    res.status(400).json({ error: 'Valid client, visit date, purpose, and location are required.' });
    return;
  }
  try {
    const clientMutationId =
      typeof req.body?.clientMutationId === 'string' && req.body.clientMutationId.length >= 8
        ? req.body.clientMutationId
        : null;
    if (clientMutationId) {
      const existing = await db
        .select()
        .from(farmVisits)
        .where(eq(farmVisits.clientMutationId, clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.json({ visit: existing[0], duplicate: true });
        return;
      }
    }
    const [created] = await db
      .insert(farmVisits)
      .values({
        clientMutationId,
        customerId: parsed.data.customerId,
        farmId: parsed.data.farmId ?? null,
        assignedUserId: req.appUser!.id,
        visitDate: parsed.data.visitDate,
        purpose: parsed.data.purpose,
        location: parsed.data.location,
        findings: parsed.data.findings ?? null,
        recommendations: parsed.data.recommendations ?? null,
        herdSizeSeen: parsed.data.herdSizeSeen ?? null,
        sickCount: parsed.data.sickCount ?? null,
        mortalityCount: parsed.data.mortalityCount ?? null,
        treatmentsSummary: parsed.data.treatmentsSummary ?? null,
        nextVisitDueDate: parsed.data.nextVisitDueDate ?? null,
        vetSignatureName: parsed.data.vetSignatureName ?? (req.appUser!.fullName || req.appUser!.email),
        reportNumber: `HVS-FVR-${new Date().getUTCFullYear()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
        status: parsed.data.status,
        feeUgx: String(parsed.data.feeUgx ?? '0'),
        version: 1,
      })
      .returning();
    res.status(201).json({ visit: created });
  } catch (error) {
    console.error('Failed to create farm visit:', error);
    res.status(500).json({ error: 'Unable to record farm visit.' });
  }
});

router.patch('/farm-visits/:id', requireAuth, requirePermission(['farms.manage', 'consultations.manage']), async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid visit ID.' });
    return;
  }
  const parsed = z
    .object({
      status: z.enum(['pending', 'scheduled', 'completed', 'cancelled']).optional(),
      findings: z.string().trim().max(3000).nullable().optional(),
      recommendations: z.string().trim().max(3000).nullable().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid farm visit update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(farmVisits)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(farmVisits.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Farm visit not found.' });
      return;
    }
    res.json({ visit: updated });
  } catch (error) {
    console.error('Failed to update farm visit:', error);
    res.status(500).json({ error: 'Unable to update farm visit.' });
  }
});

export default router;
