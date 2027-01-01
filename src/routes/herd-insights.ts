/**
 * @fileoverview API routes: Herd Management, Structured Farm Visit Reports,
 * Automated Vaccination/Deworming/Follow-up Reminders, Pharmacy FEFO & Expiry Intelligence,
 * Veterinary Management Analytics, Clinic-wide Follow-up Queue, QR/ID Lookup, and
 * Customer Feedback & Service Evaluation.
 *
 * Security invariants:
 * - Every staff endpoint enforces `requireAuth` + granular `requirePermission(...)`.
 * - Every customer endpoint resolves ownership strictly via `customers.user_id = users.id`
 *   and requires `approvalStatus === 'approved'` for non-staff callers.
 * - Offline-capable creates enforce `clientMutationId` idempotency.
 */
import { addDays, clinicToday } from '../lib/clinic-date.ts';
import crypto from 'crypto';
import { Router } from 'express';
import { and, desc, eq, gte, isNotNull, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  animals,
  appointments,
  clinicalRemindersLog,
  consultations,
  customerFeedback,
  customers,
  dewormings,
  expenses,
  farms,
  farmVisits,
  followUpVisits,
  herdEvents,
  invoices,
  payments,
  productBatches,
  products,
  syncLogs,
  testimonials,
  vaccinations,
} from '../db/schema.ts';
import { isLatestDeworming, isLatestVaccination } from '../services/preventive-care.ts';
import { periodTotals } from '../services/sales-ledger.ts';
import { createNotification, safeCreateNotification } from '../lib/notifications.ts';
import { requireAuth, requirePermission, type AuthRequest, type AuthUserRecord } from '../middleware/auth.ts';
import { resolveServerIdByMutation } from './farms-sync.ts';

const router = Router();

function todayIso(): string {
  return clinicToday();
}

function diffDays(targetIso: string, baseIso: string): number {
  const t = new Date(`${targetIso}T00:00:00Z`).getTime();
  const b = new Date(`${baseIso}T00:00:00Z`).getTime();
  if (Number.isNaN(t) || Number.isNaN(b)) return 9999;
  return Math.round((t - b) / 86_400_000);
}

function parseId(raw: string | string[] | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function hasPerm(user: AuthUserRecord, perm: string | string[]): boolean {
  if (user.roleSlug === 'admin') return true;
  const list = Array.isArray(perm) ? perm : [perm];
  return list.some((p) => user.permissions.includes(p));
}

function generateReportNumber(): string {
  const year = new Date().getUTCFullYear();
  return `HVS-FVR-${year}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/** Extracts the animal code or ID from either a raw code (`HVS-ANM-...`) or QR payload (`HVS:CODE|Name|Species`). */
function extractLookupToken(raw: string): string {
  let token = raw.trim();
  if (token.toUpperCase().startsWith('HVS:')) {
    token = token.slice(4);
  }
  const pipeIdx = token.indexOf('|');
  if (pipeIdx !== -1) {
    token = token.slice(0, pipeIdx);
  }
  return token.trim();
}

// --- Offline Sync Helpers (invoked by POST /api/sync/push in server.ts) ---
export const herdEventSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  farmId: z.number().int().positive().optional(),
  farmMutationId: z.string().min(8).max(128).optional(),
  customerId: z.number().int().positive().optional(),
  farmVisitId: z.number().int().positive().nullable().optional(),
  eventDate: z.string().trim().min(8).max(20),
  eventType: z.enum([
    'census',
    'birth',
    'mortality',
    'treatment',
    'vaccination',
    'deworming',
    'sale',
    'purchase',
    'quarantine',
    'move',
  ]),
  species: z.string().trim().min(2).max(80),
  groupName: z.string().trim().min(1).max(100).default('Main Herd'),
  headCountDelta: z.number().int().min(-100000).max(100000).default(0),
  totalAfter: z.number().int().nonnegative().max(1000000).nullable().optional(),
  notes: z.string().trim().max(1500).nullable().optional(),
});

export async function handleOfflineHerdEventCreate(params: {
  clientMutationId: string;
  deviceId: string;
  user: AuthUserRecord;
  payload: Record<string, unknown>;
}): Promise<{ status: 'applied' | 'duplicate' | 'conflict' | 'error'; message?: string; serverId?: number }> {
  if (!hasPerm(params.user, ['farms.manage', 'consultations.manage'])) {
    return { status: 'error', message: 'Forbidden: requires farms.manage permission.' };
  }
  const existing = await db
    .select({ id: herdEvents.id })
    .from(herdEvents)
    .where(eq(herdEvents.clientMutationId, params.clientMutationId))
    .limit(1);
  if (existing.length > 0) {
    return { status: 'duplicate', serverId: existing[0].id };
  }
  const parsed = herdEventSchema.safeParse(params.payload);
  if (!parsed.success) {
    return { status: 'error', message: 'Invalid herd event payload.' };
  }
  let farmId = parsed.data.farmId ?? null;
  if (!farmId && parsed.data.farmMutationId) {
    farmId = await resolveServerIdByMutation('farms', parsed.data.farmMutationId);
  }
  if (!farmId) {
    return { status: 'error', message: 'Parent farm record has not synced yet.' };
  }
  const [farm] = await db
    .select({ id: farms.id, customerId: farms.customerId })
    .from(farms)
    .where(eq(farms.id, farmId))
    .limit(1);
  if (!farm) {
    return { status: 'error', message: 'Referenced farm was not found.' };
  }
  const [created] = await db
    .insert(herdEvents)
    .values({
      clientMutationId: params.clientMutationId,
      farmId: farm.id,
      customerId: farm.customerId,
      farmVisitId: parsed.data.farmVisitId ?? null,
      eventDate: parsed.data.eventDate,
      eventType: parsed.data.eventType,
      species: parsed.data.species,
      groupName: parsed.data.groupName,
      headCountDelta: parsed.data.headCountDelta,
      totalAfter: parsed.data.totalAfter ?? null,
      notes: parsed.data.notes ?? null,
      recordedByUserId: params.user.id,
      recordedByName: params.user.fullName || params.user.email,
    })
    .returning();
  await db.insert(syncLogs).values({
    clientMutationId: params.clientMutationId,
    deviceId: params.deviceId,
    userId: params.user.id,
    entityType: 'herd_events',
    operation: 'create',
    status: 'applied',
    details: { herdEventId: created.id, farmId: farm.id },
  });
  return { status: 'applied', serverId: created.id };
}

export const followUpCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  animalId: z.number().int().positive().optional(),
  animalMutationId: z.string().min(8).max(128).optional(),
  consultationId: z.number().int().positive().nullable().optional(),
  dueDate: z.string().trim().min(8).max(20),
  reason: z.string().trim().min(2).max(400),
  notes: z.string().trim().max(1500).nullable().optional(),
  assignedToUserId: z.number().int().positive().nullable().optional(),
  assignedToName: z.string().trim().max(120).nullable().optional(),
  contactChannel: z.enum(['phone', 'whatsapp', 'sms', 'in_person']).nullable().optional(),
});

export async function handleOfflineFollowUpCreate(params: {
  clientMutationId: string;
  deviceId: string;
  user: AuthUserRecord;
  payload: Record<string, unknown>;
}): Promise<{ status: 'applied' | 'duplicate' | 'conflict' | 'error'; message?: string; serverId?: number }> {
  if (!hasPerm(params.user, ['patients.manage', 'consultations.manage', 'appointments.manage'])) {
    return { status: 'error', message: 'Forbidden: missing follow-up scheduling permission.' };
  }
  const existing = await db
    .select({ id: followUpVisits.id })
    .from(followUpVisits)
    .where(eq(followUpVisits.clientMutationId, params.clientMutationId))
    .limit(1);
  if (existing.length > 0) {
    return { status: 'duplicate', serverId: existing[0].id };
  }
  const parsed = followUpCreateSchema.safeParse(params.payload);
  if (!parsed.success) {
    return { status: 'error', message: 'Invalid follow-up payload.' };
  }
  let animalId = parsed.data.animalId ?? null;
  if (!animalId && parsed.data.animalMutationId) {
    animalId = await resolveServerIdByMutation('animals', parsed.data.animalMutationId);
  }
  if (!animalId) {
    return { status: 'error', message: 'Referenced animal patient has not synced yet.' };
  }
  const [created] = await db
    .insert(followUpVisits)
    .values({
      clientMutationId: params.clientMutationId,
      animalId,
      consultationId: parsed.data.consultationId ?? null,
      assignedToUserId: parsed.data.assignedToUserId ?? params.user.id,
      assignedToName: parsed.data.assignedToName ?? (params.user.fullName || params.user.email),
      dueDate: parsed.data.dueDate,
      reason: parsed.data.reason,
      status: 'scheduled',
      contactChannel: parsed.data.contactChannel ?? null,
      notes: parsed.data.notes ?? null,
    })
    .returning();
  await db.insert(syncLogs).values({
    clientMutationId: params.clientMutationId,
    deviceId: params.deviceId,
    userId: params.user.id,
    entityType: 'follow_ups',
    operation: 'create',
    status: 'applied',
    details: { followUpId: created.id, animalId },
  });
  return { status: 'applied', serverId: created.id };
}

// --- 1. Animal QR / Code Quick Lookup ---
router.get(
  '/clinic/patients/lookup-code',
  requireAuth,
  requirePermission(['patients.view', 'consultations.view', 'vaccinations.view']),
  async (req: AuthRequest, res) => {
    const raw = typeof req.query['code'] === 'string' ? req.query['code'] : '';
    const token = extractLookupToken(raw);
    if (!token || token.length < 2) {
      res.status(400).json({ error: 'Enter an animal ID, tag, microchip number, or QR code payload.' });
      return;
    }
    try {
      let [animal] = await db
        .select()
        .from(animals)
        .where(eq(animals.animalCode, token))
        .limit(1);
      if (!animal) {
        [animal] = await db
          .select()
          .from(animals)
          .where(eq(animals.microchipOrTag, token))
          .limit(1);
      }
      if (!animal && /^HVS-(\d+)$/i.test(token)) {
        const num = Number(token.slice(4));
        if (Number.isInteger(num) && num > 0) {
          [animal] = await db.select().from(animals).where(eq(animals.id, num)).limit(1);
        }
      }
      if (!animal && /^\d+$/.test(token)) {
        const num = Number(token);
        if (Number.isInteger(num) && num > 0) {
          [animal] = await db.select().from(animals).where(eq(animals.id, num)).limit(1);
        }
      }
      if (!animal) {
        // Case-insensitive exact match on animalCode or tagOrName fallback
        const allCandidates = await db
          .select()
          .from(animals)
          .orderBy(desc(animals.updatedAt))
          .limit(200);
        const lower = token.toLowerCase();
        animal = allCandidates.find(
          (a) =>
            (a.animalCode && a.animalCode.toLowerCase() === lower) ||
            (a.microchipOrTag && a.microchipOrTag.toLowerCase() === lower) ||
            a.tagOrName.toLowerCase() === lower,
        ) as typeof animal;
      }
      if (!animal) {
        res.status(404).json({ error: `No animal found matching "${token}".` });
        return;
      }
      const [owner] = await db
        .select({ id: customers.id, fullName: customers.fullName, phone: customers.phone, location: customers.location })
        .from(customers)
        .where(eq(customers.id, animal.customerId))
        .limit(1);
      const [farm] = animal.farmId
        ? await db.select({ id: farms.id, farmName: farms.farmName }).from(farms).where(eq(farms.id, animal.farmId)).limit(1)
        : [undefined];
      res.json({
        animal: {
          ...animal,
          customerName: owner?.fullName ?? 'Unknown',
          customerPhone: owner?.phone ?? '',
          farmName: farm?.farmName ?? null,
        },
      });
    } catch (error) {
      console.error('QR code lookup failed:', error);
      res.status(500).json({ error: 'Unable to look up patient code right now.' });
    }
  },
);

// --- 2. Farm & Livestock Herd Management ---
router.get(
  '/farms/herd-events',
  requireAuth,
  requirePermission(['farms.view', 'patients.view']),
  async (req: AuthRequest, res) => {
    const farmIdParam = typeof req.query['farmId'] === 'string' ? parseId(req.query['farmId']) : null;
    try {
      const [eventRows, farmRows, customerRows] = await Promise.all([
        farmIdParam
          ? db
              .select()
              .from(herdEvents)
              .where(eq(herdEvents.farmId, farmIdParam))
              .orderBy(desc(herdEvents.eventDate), desc(herdEvents.createdAt))
              .limit(200)
          : db
              .select()
              .from(herdEvents)
              .orderBy(desc(herdEvents.eventDate), desc(herdEvents.createdAt))
              .limit(200),
        db.select({ id: farms.id, farmName: farms.farmName }).from(farms),
        db.select({ id: customers.id, fullName: customers.fullName }).from(customers),
      ]);
      const farmMap = new Map(farmRows.map((f) => [f.id, f.farmName]));
      const custMap = new Map(customerRows.map((c) => [c.id, c.fullName]));
      res.json({
        events: eventRows.map((e) => ({
          ...e,
          farmName: farmMap.get(e.farmId) ?? 'Farm',
          customerName: custMap.get(e.customerId) ?? 'Owner',
        })),
      });
    } catch (error) {
      console.error('Failed to load herd events:', error);
      res.status(500).json({ error: 'Unable to load herd events.' });
    }
  },
);

router.post(
  '/farms/herd-events',
  requireAuth,
  requirePermission(['farms.manage', 'consultations.manage']),
  async (req: AuthRequest, res) => {
    const parsed = herdEventSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.farmId) {
      res.status(400).json({ error: 'Valid farm, date, event type, and species are required.' });
      return;
    }
    try {
      if (parsed.data.clientMutationId) {
        const existing = await db
          .select()
          .from(herdEvents)
          .where(eq(herdEvents.clientMutationId, parsed.data.clientMutationId))
          .limit(1);
        if (existing.length > 0) {
          res.json({ event: existing[0], duplicate: true });
          return;
        }
      }
      const [farm] = await db
        .select({ id: farms.id, customerId: farms.customerId })
        .from(farms)
        .where(eq(farms.id, parsed.data.farmId))
        .limit(1);
      if (!farm) {
        res.status(404).json({ error: 'Farm not found.' });
        return;
      }
      const [created] = await db
        .insert(herdEvents)
        .values({
          clientMutationId: parsed.data.clientMutationId ?? null,
          farmId: farm.id,
          customerId: farm.customerId,
          farmVisitId: parsed.data.farmVisitId ?? null,
          eventDate: parsed.data.eventDate,
          eventType: parsed.data.eventType,
          species: parsed.data.species,
          groupName: parsed.data.groupName,
          headCountDelta: parsed.data.headCountDelta,
          totalAfter: parsed.data.totalAfter ?? null,
          notes: parsed.data.notes ?? null,
          recordedByUserId: req.appUser!.id,
          recordedByName: req.appUser!.fullName || req.appUser!.email,
        })
        .returning();
      res.status(201).json({ event: created });
    } catch (error) {
      console.error('Failed to record herd event:', error);
      res.status(500).json({ error: 'Unable to record herd event.' });
    }
  },
);

router.get(
  '/farms/:id/summary',
  requireAuth,
  requirePermission(['farms.view', 'patients.view']),
  async (req: AuthRequest, res) => {
    const farmId = parseId(req.params.id);
    if (!farmId) {
      res.status(400).json({ error: 'Invalid farm ID.' });
      return;
    }
    try {
      const [farm] = await db.select().from(farms).where(eq(farms.id, farmId)).limit(1);
      if (!farm) {
        res.status(404).json({ error: 'Farm not found.' });
        return;
      }
      const [ownerRows, animalRows, visitRows, eventRows] = await Promise.all([
        db
          .select({ id: customers.id, fullName: customers.fullName, phone: customers.phone, location: customers.location })
          .from(customers)
          .where(eq(customers.id, farm.customerId))
          .limit(1),
        db.select().from(animals).where(eq(animals.farmId, farmId)).orderBy(desc(animals.updatedAt)),
        db.select().from(farmVisits).where(eq(farmVisits.farmId, farmId)).orderBy(desc(farmVisits.visitDate)).limit(50),
        db.select().from(herdEvents).where(eq(herdEvents.farmId, farmId)).orderBy(desc(herdEvents.eventDate), desc(herdEvents.createdAt)).limit(100),
      ]);
      const netDelta = eventRows.reduce((acc, e) => acc + Number(e.headCountDelta || 0), 0);
      const latestCensus = eventRows.find((e) => typeof e.totalAfter === 'number');
      const registeredHeadCount = animalRows.reduce((acc, a) => acc + (a.isGroupOrFlock ? Number(a.headCount || 1) : 1), 0);
      const births = eventRows.filter((e) => e.eventType === 'birth').reduce((acc, e) => acc + Math.abs(Number(e.headCountDelta || 0)), 0);
      const mortalities = eventRows.filter((e) => e.eventType === 'mortality').reduce((acc, e) => acc + Math.abs(Number(e.headCountDelta || 0)), 0);
      res.json({
        farm,
        owner: ownerRows[0] ?? null,
        stats: {
          registeredPatients: animalRows.length,
          registeredHeadCount,
          latestReportedTotal: latestCensus?.totalAfter ?? null,
          netEventDelta: netDelta,
          totalVisits: visitRows.length,
          totalBirths: births,
          totalMortalities: mortalities,
        },
        animals: animalRows,
        visits: visitRows,
        herdEvents: eventRows,
      });
    } catch (error) {
      console.error('Failed to load farm summary:', error);
      res.status(500).json({ error: 'Unable to load farm summary.' });
    }
  },
);

// --- 3. Structured Farm Visit Reports ---
router.get(
  '/farm-visits/:id/report',
  requireAuth,
  requirePermission(['farms.view', 'patients.view']),
  async (req: AuthRequest, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid visit ID.' });
      return;
    }
    try {
      const [visit] = await db.select().from(farmVisits).where(eq(farmVisits.id, id)).limit(1);
      if (!visit) {
        res.status(404).json({ error: 'Farm visit not found.' });
        return;
      }
      const [ownerRows, farmRows, linkedEvents, linkedInvoices] = await Promise.all([
        db
          .select({ id: customers.id, fullName: customers.fullName, phone: customers.phone, location: customers.location, email: customers.email })
          .from(customers)
          .where(eq(customers.id, visit.customerId))
          .limit(1),
        visit.farmId
          ? db.select().from(farms).where(eq(farms.id, visit.farmId)).limit(1)
          : Promise.resolve([]),
        db.select().from(herdEvents).where(eq(herdEvents.farmVisitId, id)).orderBy(desc(herdEvents.eventDate)),
        db
          .select({ id: invoices.id, invoiceNumber: invoices.invoiceNumber, totalUgx: invoices.totalUgx, status: invoices.status })
          .from(invoices)
          .where(eq(invoices.farmVisitId, id))
          .limit(5),
      ]);
      res.json({
        visit,
        owner: ownerRows[0] ?? null,
        farm: farmRows[0] ?? null,
        herdEvents: linkedEvents,
        invoices: linkedInvoices,
      });
    } catch (error) {
      console.error('Failed to load farm visit report:', error);
      res.status(500).json({ error: 'Unable to load farm visit report.' });
    }
  },
);

const farmVisitReportPatchSchema = z.object({
  status: z.enum(['pending', 'scheduled', 'completed', 'cancelled']).optional(),
  findings: z.string().trim().max(4000).nullable().optional(),
  recommendations: z.string().trim().max(4000).nullable().optional(),
  herdSizeSeen: z.number().int().nonnegative().max(1000000).nullable().optional(),
  sickCount: z.number().int().nonnegative().max(1000000).nullable().optional(),
  mortalityCount: z.number().int().nonnegative().max(1000000).nullable().optional(),
  treatmentsSummary: z.string().trim().max(4000).nullable().optional(),
  nextVisitDueDate: z.string().trim().max(20).nullable().optional(),
  vetSignatureName: z.string().trim().max(120).nullable().optional(),
});

router.patch(
  '/farm-visits/:id/report',
  requireAuth,
  requirePermission(['farms.manage', 'consultations.manage']),
  async (req: AuthRequest, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid visit ID.' });
      return;
    }
    const parsed = farmVisitReportPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid farm visit report fields.', issues: parsed.error.flatten().fieldErrors });
      return;
    }
    try {
      const [current] = await db.select().from(farmVisits).where(eq(farmVisits.id, id)).limit(1);
      if (!current) {
        res.status(404).json({ error: 'Farm visit not found.' });
        return;
      }
      const patch: Record<string, unknown> = {
        ...parsed.data,
        reportNumber: current.reportNumber || generateReportNumber(),
        vetSignatureName: parsed.data.vetSignatureName ?? current.vetSignatureName ?? (req.appUser!.fullName || req.appUser!.email),
        version: current.version + 1,
        updatedAt: new Date(),
      };
      const [updated] = await db.update(farmVisits).set(patch).where(eq(farmVisits.id, id)).returning();
      res.json({ visit: updated });
    } catch (error) {
      console.error('Failed to update farm visit report:', error);
      res.status(500).json({ error: 'Unable to save farm visit report.' });
    }
  },
);

// --- 4. Automated Vaccination, Deworming & Follow-Up Reminders ---
router.get(
  '/clinic/reminders/upcoming',
  requireAuth,
  requirePermission(['patients.view', 'vaccinations.view', 'dashboard.view']),
  async (req: AuthRequest, res) => {
    const daysRaw = Number(req.query['days'] ?? 30);
    const windowDays = Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= 365 ? daysRaw : 30;
    const today = todayIso();
    const horizon = addDays(today, windowDays);
    try {
      const [vaxRows, dwmRows, fuRows, animalRows, customerRows, logRows] = await Promise.all([
        db.select().from(vaccinations).where(and(isNotNull(vaccinations.nextDueDate), lte(vaccinations.nextDueDate, horizon), isLatestVaccination)).orderBy(vaccinations.nextDueDate).limit(400),
        db.select().from(dewormings).where(and(isNotNull(dewormings.nextDueDate), lte(dewormings.nextDueDate, horizon), isLatestDeworming)).orderBy(dewormings.nextDueDate).limit(400),
        db.select().from(followUpVisits).where(eq(followUpVisits.status, 'scheduled')).orderBy(followUpVisits.dueDate).limit(400),
        db.select({ id: animals.id, animalCode: animals.animalCode, tagOrName: animals.tagOrName, species: animals.species, customerId: animals.customerId }).from(animals),
        db.select({ id: customers.id, fullName: customers.fullName, phone: customers.phone }).from(customers),
        db.select().from(clinicalRemindersLog).orderBy(desc(clinicalRemindersLog.sentAt)).limit(500),
      ]);
      const animalMap = new Map(animalRows.map((a) => [a.id, a]));
      const custMap = new Map(customerRows.map((c) => [c.id, c]));
      const logMap = new Map(logRows.map((l) => [l.dedupeKey, l]));

      const items: Array<{
        dedupeKey: string;
        reminderType: 'vaccination' | 'deworming' | 'follow_up';
        sourceId: number;
        animalId: number;
        animalCode: string;
        animalName: string;
        species: string;
        customerId: number;
        customerName: string;
        customerPhone: string;
        label: string;
        dueDate: string;
        daysUntilDue: number;
        isOverdue: boolean;
        logId: number | null;
        logStatus: string | null;
        lastSentAt: string | null;
        lastChannel: string | null;
      }> = [];

      for (const v of vaxRows) {
        if (!v.nextDueDate || v.nextDueDate > horizon) continue;
        const an = animalMap.get(v.animalId);
        if (!an) continue;
        const cu = custMap.get(an.customerId);
        const dKey = `vax:${v.id}:${v.nextDueDate}`;
        const logged = logMap.get(dKey);
        const days = diffDays(v.nextDueDate, today);
        items.push({
          dedupeKey: dKey,
          reminderType: 'vaccination',
          sourceId: v.id,
          animalId: an.id,
          animalCode: an.animalCode || `HVS-${an.id}`,
          animalName: an.tagOrName,
          species: an.species,
          customerId: an.customerId,
          customerName: cu?.fullName ?? 'Owner',
          customerPhone: cu?.phone ?? '',
          label: `Vaccine due: ${v.vaccineName}`,
          dueDate: v.nextDueDate,
          daysUntilDue: days,
          isOverdue: days < 0,
          logId: logged?.id ?? null,
          logStatus: logged?.status ?? null,
          lastSentAt: logged?.sentAt ? new Date(logged.sentAt).toISOString() : null,
          lastChannel: logged?.channel ?? null,
        });
      }

      for (const d of dwmRows) {
        if (!d.nextDueDate || d.nextDueDate > horizon) continue;
        const an = animalMap.get(d.animalId);
        if (!an) continue;
        const cu = custMap.get(an.customerId);
        const dKey = `dwm:${d.id}:${d.nextDueDate}`;
        const logged = logMap.get(dKey);
        const days = diffDays(d.nextDueDate, today);
        items.push({
          dedupeKey: dKey,
          reminderType: 'deworming',
          sourceId: d.id,
          animalId: an.id,
          animalCode: an.animalCode || `HVS-${an.id}`,
          animalName: an.tagOrName,
          species: an.species,
          customerId: an.customerId,
          customerName: cu?.fullName ?? 'Owner',
          customerPhone: cu?.phone ?? '',
          label: `Deworming due: ${d.productName}`,
          dueDate: d.nextDueDate,
          daysUntilDue: days,
          isOverdue: days < 0,
          logId: logged?.id ?? null,
          logStatus: logged?.status ?? null,
          lastSentAt: logged?.sentAt ? new Date(logged.sentAt).toISOString() : null,
          lastChannel: logged?.channel ?? null,
        });
      }

      for (const f of fuRows) {
        if (!f.dueDate || f.dueDate > horizon) continue;
        const an = animalMap.get(f.animalId);
        if (!an) continue;
        const cu = custMap.get(an.customerId);
        const dKey = `fu:${f.id}:${f.dueDate}`;
        const logged = logMap.get(dKey);
        const days = diffDays(f.dueDate, today);
        items.push({
          dedupeKey: dKey,
          reminderType: 'follow_up',
          sourceId: f.id,
          animalId: an.id,
          animalCode: an.animalCode || `HVS-${an.id}`,
          animalName: an.tagOrName,
          species: an.species,
          customerId: an.customerId,
          customerName: cu?.fullName ?? 'Owner',
          customerPhone: cu?.phone ?? '',
          label: `Follow-up: ${f.reason}`,
          dueDate: f.dueDate,
          daysUntilDue: days,
          isOverdue: days < 0,
          logId: logged?.id ?? null,
          logStatus: logged?.status ?? null,
          lastSentAt: logged?.sentAt ? new Date(logged.sentAt).toISOString() : null,
          lastChannel: logged?.channel ?? null,
        });
      }

      items.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
      res.json({
        windowDays,
        today,
        summary: {
          total: items.length,
          overdue: items.filter((i) => i.isOverdue).length,
          dueSoon: items.filter((i) => !i.isOverdue && i.daysUntilDue <= 7).length,
          dispatched: items.filter((i) => i.logStatus === 'sent' || i.logStatus === 'acknowledged').length,
        },
        reminders: items,
      });
    } catch (error) {
      console.error('Failed to scan upcoming reminders:', error);
      res.status(500).json({ error: 'Unable to load vaccination and deworming reminders.' });
    }
  },
);

const dispatchSchema = z.object({
  items: z
    .array(
      z.object({
        dedupeKey: z.string().min(4).max(160),
        reminderType: z.enum(['vaccination', 'deworming', 'follow_up']),
        sourceId: z.number().int().positive(),
        animalId: z.number().int().positive(),
        customerId: z.number().int().positive(),
        dueDate: z.string().min(8).max(20),
        label: z.string().min(2).max(240),
        animalName: z.string().min(1).max(120),
        channel: z.enum(['in_app', 'whatsapp', 'sms', 'phone']).default('in_app'),
      }),
    )
    .min(1)
    .max(50),
});

router.post(
  '/clinic/reminders/dispatch',
  requireAuth,
  requirePermission(['vaccinations.manage', 'patients.manage', 'appointments.manage']),
  async (req: AuthRequest, res) => {
    const parsed = dispatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reminder dispatch list.' });
      return;
    }
    const actorName = req.appUser!.fullName || req.appUser!.email;
    let sentCount = 0;
    let skippedCount = 0;
    try {
      for (const item of parsed.data.items) {
        const existing = await db
          .select({ id: clinicalRemindersLog.id })
          .from(clinicalRemindersLog)
          .where(eq(clinicalRemindersLog.dedupeKey, item.dedupeKey))
          .limit(1);
        if (existing.length > 0) {
          skippedCount += 1;
          continue;
        }
        await db.insert(clinicalRemindersLog).values({
          dedupeKey: item.dedupeKey,
          reminderType: item.reminderType,
          sourceId: item.sourceId,
          animalId: item.animalId,
          customerId: item.customerId,
          dueDate: item.dueDate,
          status: 'sent',
          channel: item.channel,
          sentByName: actorName,
        });
        await createNotification({
          dedupeKey: `rem:${item.dedupeKey}`,
          recipientType: 'customer',
          recipientCustomerId: item.customerId,
          category: item.reminderType === 'vaccination' ? 'vaccination_reminder' : item.reminderType === 'deworming' ? 'deworming_reminder' : 'follow_up_visit',
          severity: item.dueDate < todayIso() ? 'urgent' : 'warning',
          title: `Reminder for ${item.animalName}`,
          body: `${item.label} (Due: ${item.dueDate}). Please book or confirm a clinic visit with Hope Veterinary Services.`,
          isConfidentialClinical: true,
          entityType: 'animal',
          entityId: item.animalId,
          actionModule: 'animals',
          createdByUserId: req.appUser!.id,
          createdByName: actorName,
          requestedChannels: ['in_app'],
        });
        sentCount += 1;
      }
      res.status(201).json({ sentCount, skippedCount });
    } catch (error) {
      console.error('Failed to dispatch reminders:', error);
      res.status(500).json({ error: 'Unable to dispatch reminders.' });
    }
  },
);

router.patch(
  '/clinic/reminders/:id/status',
  requireAuth,
  requirePermission(['vaccinations.manage', 'patients.manage', 'appointments.manage']),
  async (req: AuthRequest, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid reminder log ID.' });
      return;
    }
    const parsed = z
      .object({
        status: z.enum(['sent', 'acknowledged', 'completed', 'skipped']),
        notes: z.string().trim().max(500).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid reminder status update.' });
      return;
    }
    try {
      const [updated] = await db
        .update(clinicalRemindersLog)
        .set({ ...parsed.data, updatedAt: new Date() })
        .where(eq(clinicalRemindersLog.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Reminder log not found.' });
        return;
      }
      res.json({ reminder: updated });
    } catch (error) {
      console.error('Failed to update reminder status:', error);
      res.status(500).json({ error: 'Unable to update reminder status.' });
    }
  },
);

// --- 5. Clinic-Wide Customer Follow-Up Queue ---
router.get(
  '/clinic/follow-ups',
  requireAuth,
  requirePermission(['patients.view', 'appointments.view', 'consultations.view']),
  async (_req: AuthRequest, res) => {
    const today = todayIso();
    try {
      const [rows, animalRows, custRows] = await Promise.all([
        db.select().from(followUpVisits).orderBy(followUpVisits.dueDate, desc(followUpVisits.createdAt)).limit(300),
        db.select({ id: animals.id, animalCode: animals.animalCode, tagOrName: animals.tagOrName, species: animals.species, customerId: animals.customerId }).from(animals),
        db.select({ id: customers.id, fullName: customers.fullName, phone: customers.phone, location: customers.location }).from(customers),
      ]);
      const animalMap = new Map(animalRows.map((a) => [a.id, a]));
      const custMap = new Map(custRows.map((c) => [c.id, c]));
      const items = rows.map((r) => {
        const an = animalMap.get(r.animalId);
        const cu = an ? custMap.get(an.customerId) : undefined;
        return {
          ...r,
          animalCode: an?.animalCode ?? `HVS-${r.animalId}`,
          animalName: an?.tagOrName ?? 'Patient',
          species: an?.species ?? '',
          customerId: an?.customerId ?? null,
          customerName: cu?.fullName ?? 'Owner',
          customerPhone: cu?.phone ?? '',
          customerLocation: cu?.location ?? '',
          isOverdue: r.status === 'scheduled' && r.dueDate < today,
        };
      });
      res.json({ followUps: items });
    } catch (error) {
      console.error('Failed to load follow-up queue:', error);
      res.status(500).json({ error: 'Unable to load customer follow-ups.' });
    }
  },
);

router.post(
  '/clinic/follow-ups',
  requireAuth,
  requirePermission(['patients.manage', 'consultations.manage', 'appointments.manage']),
  async (req: AuthRequest, res) => {
    const parsed = followUpCreateSchema.safeParse(req.body);
    if (!parsed.success || !parsed.data.animalId) {
      res.status(400).json({ error: 'Valid animal, due date, and reason are required.' });
      return;
    }
    try {
      if (parsed.data.clientMutationId) {
        const existing = await db
          .select()
          .from(followUpVisits)
          .where(eq(followUpVisits.clientMutationId, parsed.data.clientMutationId))
          .limit(1);
        if (existing.length > 0) {
          res.json({ followUp: existing[0], duplicate: true });
          return;
        }
      }
      const [created] = await db
        .insert(followUpVisits)
        .values({
          clientMutationId: parsed.data.clientMutationId ?? null,
          animalId: parsed.data.animalId,
          consultationId: parsed.data.consultationId ?? null,
          assignedToUserId: parsed.data.assignedToUserId ?? req.appUser!.id,
          assignedToName: parsed.data.assignedToName ?? (req.appUser!.fullName || req.appUser!.email),
          dueDate: parsed.data.dueDate,
          reason: parsed.data.reason,
          status: 'scheduled',
          contactChannel: parsed.data.contactChannel ?? null,
          notes: parsed.data.notes ?? null,
        })
        .returning();
      res.status(201).json({ followUp: created });
    } catch (error) {
      console.error('Failed to schedule follow-up:', error);
      res.status(500).json({ error: 'Unable to schedule follow-up.' });
    }
  },
);

router.patch(
  '/clinic/follow-ups/:id/manage',
  requireAuth,
  requirePermission(['patients.manage', 'consultations.manage', 'appointments.manage']),
  async (req: AuthRequest, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid follow-up ID.' });
      return;
    }
    const parsed = z
      .object({
        status: z.enum(['scheduled', 'completed', 'missed', 'cancelled']).optional(),
        contactChannel: z.enum(['phone', 'whatsapp', 'sms', 'in_person']).nullable().optional(),
        contactOutcome: z.string().trim().max(500).nullable().optional(),
        markContactedNow: z.boolean().optional(),
        notes: z.string().trim().max(1500).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid follow-up update.' });
      return;
    }
    try {
      const patch: Record<string, unknown> = {};
      if (parsed.data.status !== undefined) patch['status'] = parsed.data.status;
      if (parsed.data.contactChannel !== undefined) patch['contactChannel'] = parsed.data.contactChannel;
      if (parsed.data.contactOutcome !== undefined) patch['contactOutcome'] = parsed.data.contactOutcome;
      if (parsed.data.notes !== undefined) patch['notes'] = parsed.data.notes;
      if (parsed.data.markContactedNow) patch['lastContactedAt'] = new Date();
      const [updated] = await db
        .update(followUpVisits)
        .set(patch)
        .where(eq(followUpVisits.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Follow-up not found.' });
        return;
      }
      res.json({ followUp: updated });
    } catch (error) {
      console.error('Failed to update follow-up:', error);
      res.status(500).json({ error: 'Unable to update follow-up.' });
    }
  },
);

// --- 6. Pharmacy Batch FEFO & Expiry Intelligence ---
router.get(
  '/pharmacy/batches/intelligence',
  requireAuth,
  requirePermission(['pharmacy.view', 'inventory.view', 'reports.view']),
  async (_req: AuthRequest, res) => {
    const today = todayIso();
    try {
      const [batchRows, prodRows] = await Promise.all([
        db
          .select()
          .from(productBatches)
          .where(eq(productBatches.isActive, true))
          .orderBy(productBatches.expiryDate),
        db
          .select({
            id: products.id,
            name: products.name,
            sku: products.sku,
            category: products.category,
            sellPriceUgx: products.sellPriceUgx,
            costPriceUgx: products.costPriceUgx,
          })
          .from(products),
      ]);
      const prodMap = new Map(prodRows.map((p) => [p.id, p]));

      const buckets = {
        expired: { batches: 0, units: 0, costValueUgx: 0, retailValueUgx: 0 },
        d30: { batches: 0, units: 0, costValueUgx: 0, retailValueUgx: 0 },
        d60: { batches: 0, units: 0, costValueUgx: 0, retailValueUgx: 0 },
        d90: { batches: 0, units: 0, costValueUgx: 0, retailValueUgx: 0 },
        healthy: { batches: 0, units: 0, costValueUgx: 0, retailValueUgx: 0 },
      };

      const fefoQueue: Array<{
        id: number;
        productId: number;
        productName: string;
        sku: string;
        batchNumber: string;
        expiryDate: string;
        daysToExpiry: number;
        quantityRemaining: number;
        costValueUgx: number;
        retailValueUgx: number;
        riskTier: 'expired' | 'd30' | 'd60' | 'd90' | 'healthy';
        location: string;
      }> = [];

      for (const b of batchRows) {
        const qty = Number(b.quantityRemaining || 0);
        if (qty <= 0) continue;
        const prod = prodMap.get(b.productId);
        const unitCost = Number(b.purchasePriceUgx || prod?.costPriceUgx || 0);
        const unitRetail = Number(prod?.sellPriceUgx || 0);
        const costVal = qty * unitCost;
        const retailVal = qty * unitRetail;
        const days = diffDays(b.expiryDate, today);

        const tier: 'expired' | 'd30' | 'd60' | 'd90' | 'healthy' =
          days < 0 ? 'expired' : days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'healthy';

        buckets[tier].batches += 1;
        buckets[tier].units += qty;
        buckets[tier].costValueUgx += costVal;
        buckets[tier].retailValueUgx += retailVal;

        fefoQueue.push({
          id: b.id,
          productId: b.productId,
          productName: prod?.name ?? `Product #${b.productId}`,
          sku: prod?.sku ?? '',
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate,
          daysToExpiry: days,
          quantityRemaining: qty,
          costValueUgx: costVal,
          retailValueUgx: retailVal,
          riskTier: tier,
          location: b.location,
        });
      }

      res.json({
        asOf: today,
        buckets,
        totalAtRiskCostUgx: buckets.expired.costValueUgx + buckets.d30.costValueUgx + buckets.d60.costValueUgx,
        totalAtRiskRetailUgx: buckets.expired.retailValueUgx + buckets.d30.retailValueUgx + buckets.d60.retailValueUgx,
        fefoQueue: fefoQueue.slice(0, 60),
      });
    } catch (error) {
      console.error('Failed to compute batch intelligence:', error);
      res.status(500).json({ error: 'Unable to calculate batch expiry intelligence.' });
    }
  },
);

// --- 7. Veterinary Management Analytics Overview ---
router.get(
  '/analytics/overview',
  requireAuth,
  requirePermission('reports.view'),
  async (req: AuthRequest, res) => {
    const daysRaw = Number(req.query['days'] ?? 90);
    const windowDays = [30, 90, 180, 365].includes(daysRaw) ? daysRaw : 90;
    const today = todayIso();
    const startIso = addDays(today, -windowDays);
    try {
      const [
        invRows,
        payRows,
        expRows,
        animalRows,
        apptRows,
        consultRows,
        vaxRows,
        dwmRows,
        fuRows,
        visitRows,
        herdRows,
        feedbackRows,
        batchRows,
        prodRows,
      ] = await Promise.all([
        db.select().from(invoices).where(and(gte(invoices.issueDate, startIso), eq(invoices.isReversed, false), ne(invoices.status, 'void'))),
        db.select().from(payments).where(gte(payments.paymentDate, startIso)),
        db.select().from(expenses).where(gte(expenses.expenseDate, startIso)),
        db.select({ id: animals.id, species: animals.species, status: animals.status }).from(animals),
        db.select({ id: appointments.id, status: appointments.status, appointmentDate: appointments.appointmentDate }).from(appointments).where(gte(appointments.appointmentDate, startIso)),
        db.select({ id: consultations.id, visitDate: consultations.visitDate }).from(consultations).where(gte(consultations.visitDate, startIso)),
        db.select({ id: vaccinations.id, dateAdministered: vaccinations.dateAdministered, nextDueDate: vaccinations.nextDueDate, isLatest: sql<boolean>`${isLatestVaccination}` }).from(vaccinations),
        db.select({ id: dewormings.id, dateAdministered: dewormings.dateAdministered, nextDueDate: dewormings.nextDueDate, isLatest: sql<boolean>`${isLatestDeworming}` }).from(dewormings),
        db.select({ id: followUpVisits.id, status: followUpVisits.status, dueDate: followUpVisits.dueDate }).from(followUpVisits),
        db.select({ id: farmVisits.id, status: farmVisits.status, visitDate: farmVisits.visitDate, feeUgx: farmVisits.feeUgx }).from(farmVisits).where(gte(farmVisits.visitDate, startIso)),
        db.select({ id: herdEvents.id, eventType: herdEvents.eventType, headCountDelta: herdEvents.headCountDelta }).from(herdEvents).where(gte(herdEvents.eventDate, startIso)),
        db.select().from(customerFeedback).orderBy(desc(customerFeedback.createdAt)).limit(500),
        db.select({ id: productBatches.id, productId: productBatches.productId, expiryDate: productBatches.expiryDate, quantityRemaining: productBatches.quantityRemaining, purchasePriceUgx: productBatches.purchasePriceUgx }).from(productBatches).where(eq(productBatches.isActive, true)),
        db.select({ id: products.id, costPriceUgx: products.costPriceUgx }).from(products),
      ]);

      // Revenue vs Expenses by Month (YYYY-MM)
      const monthMap = new Map<string, { month: string; revenue: number; collected: number; expenses: number }>();
      const ensureMonth = (iso: string) => {
        const key = (iso || today).slice(0, 7);
        if (!monthMap.has(key)) monthMap.set(key, { month: key, revenue: 0, collected: 0, expenses: 0 });
        return monthMap.get(key)!;
      };
      // The same definition of sales and income as the money reports, so the two always agree.
      const totals = await periodTotals(startIso, today);
      let totalOutstanding = 0;
      for (const inv of invRows) {
        const amt = Number(inv.totalUgx || 0) - Number(inv.taxUgx || 0);
        totalOutstanding += Number(inv.outstandingUgx || 0);
        ensureMonth(inv.issueDate).revenue += amt;
      }
      for (const p of payRows) {
        // Unverified electronic payments are not income until someone confirms them.
        if (p.verificationStatus !== 'verified' || p.paymentMethod === 'credit') continue;
        const amt = p.isReversal ? -Math.abs(Number(p.amountUgx || 0)) : Number(p.amountUgx || 0);
        ensureMonth(p.paymentDate).collected += amt;
      }
      for (const e of expRows) {
        if (e.verificationStatus === 'rejected') continue;
        if (e.isReversal) {
          const amt = -Math.abs(Number(e.amountUgx || 0));
          ensureMonth(e.expenseDate).expenses += amt;
        } else {
          const amt = Number(e.amountUgx || 0);
          ensureMonth(e.expenseDate).expenses += amt;
        }
      }

      // Species breakdown
      const speciesCounts = new Map<string, number>();
      for (const a of animalRows) {
        const key = a.species || 'Other';
        speciesCounts.set(key, (speciesCounts.get(key) ?? 0) + 1);
      }
      const speciesBreakdown = Array.from(speciesCounts.entries())
        .map(([species, count]) => ({ species, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);

      // Appointment statuses
      const apptCounts = new Map<string, number>();
      for (const ap of apptRows) {
        apptCounts.set(ap.status, (apptCounts.get(ap.status) ?? 0) + 1);
      }
      const appointmentOutcomes = Array.from(apptCounts.entries()).map(([status, count]) => ({ status, count }));

      // Preventive compliance
      const vaxOverdue = vaxRows.filter((v) => v.isLatest && v.nextDueDate && v.nextDueDate < today).length;
      const vaxDueSoon = vaxRows.filter((v) => v.isLatest && v.nextDueDate && v.nextDueDate >= today && v.nextDueDate <= addDays(today, 30)).length;
      const dwmOverdue = dwmRows.filter((d) => d.isLatest && d.nextDueDate && d.nextDueDate < today).length;
      const dwmDueSoon = dwmRows.filter((d) => d.isLatest && d.nextDueDate && d.nextDueDate >= today && d.nextDueDate <= addDays(today, 30)).length;

      // Follow-up stats
      const fuStats = {
        scheduled: fuRows.filter((f) => f.status === 'scheduled' && f.dueDate >= today).length,
        overdue: fuRows.filter((f) => f.status === 'scheduled' && f.dueDate < today).length,
        completed: fuRows.filter((f) => f.status === 'completed').length,
        missed: fuRows.filter((f) => f.status === 'missed').length,
      };

      // Expiry value at risk
      const prodCostMap = new Map(prodRows.map((p) => [p.id, Number(p.costPriceUgx || 0)]));
      let expiredCostUgx = 0;
      let expiringSoonCostUgx = 0;
      for (const b of batchRows) {
        const qty = Number(b.quantityRemaining || 0);
        if (qty <= 0) continue;
        const unitCost = Number(b.purchasePriceUgx || prodCostMap.get(b.productId) || 0);
        const days = diffDays(b.expiryDate, today);
        if (days < 0) expiredCostUgx += qty * unitCost;
        else if (days <= 60) expiringSoonCostUgx += qty * unitCost;
      }

      // Customer feedback averages
      const fbCount = feedbackRows.length;
      const avgRating = (vals: Array<number | null>) => {
        const clean = vals.filter((v): v is number => typeof v === 'number' && v >= 1 && v <= 5);
        if (clean.length === 0) return 0;
        return Math.round((clean.reduce((a, b) => a + b, 0) / clean.length) * 10) / 10;
      };
      const recommendPct =
        fbCount > 0
          ? Math.round((feedbackRows.filter((f) => f.wouldRecommend).length / fbCount) * 100)
          : 0;

      res.json({
        windowDays,
        startDate: startIso,
        endDate: today,
        kpis: {
          totalInvoicedUgx: totals.netSalesUgx,
          totalCollectedUgx: totals.collectedUgx,
          totalExpensesUgx: totals.expensesUgx,
          netCashFlowUgx: totals.collectedUgx - totals.expensesUgx,
          outstandingUgx: totalOutstanding,
          totalPatients: animalRows.length,
          consultationsCount: consultRows.length,
          appointmentsCount: apptRows.length,
          farmVisitsCount: visitRows.length,
          herdBirths: herdRows.filter((h) => h.eventType === 'birth').reduce((s, h) => s + Math.abs(h.headCountDelta || 0), 0),
          herdMortalities: herdRows.filter((h) => h.eventType === 'mortality').reduce((s, h) => s + Math.abs(h.headCountDelta || 0), 0),
          expiredCostUgx,
          expiringSoonCostUgx,
          feedbackCount: fbCount,
          avgOverallRating: avgRating(feedbackRows.map((f) => f.overallRating)),
          recommendPct,
        },
        financialTrend: Array.from(monthMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
        speciesBreakdown,
        appointmentOutcomes,
        preventiveHealth: {
          vaccinationsRecorded: vaxRows.length,
          vaccinationsOverdue: vaxOverdue,
          vaccinationsDue30d: vaxDueSoon,
          dewormingsRecorded: dwmRows.length,
          dewormingsOverdue: dwmOverdue,
          dewormingsDue30d: dwmDueSoon,
        },
        followUpStats: fuStats,
      });
    } catch (error) {
      console.error('Failed to compute analytics overview:', error);
      res.status(500).json({ error: 'Unable to load management analytics.' });
    }
  },
);

// --- 8. Customer Feedback & Service Evaluation ---
const feedbackCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  overallRating: z.number().int().min(1).max(5),
  professionalismRating: z.number().int().min(1).max(5).nullable().optional(),
  communicationRating: z.number().int().min(1).max(5).nullable().optional(),
  timelinessRating: z.number().int().min(1).max(5).nullable().optional(),
  wouldRecommend: z.boolean().default(true),
  serviceCategory: z.string().trim().min(2).max(80).default('General Care'),
  comment: z.string().trim().min(5).max(1500),
  appointmentId: z.number().int().positive().nullable().optional(),
  consultationId: z.number().int().positive().nullable().optional(),
  farmVisitId: z.number().int().positive().nullable().optional(),
});

async function resolveApprovedCustomerForFeedback(appUser: AuthUserRecord) {
  const [cust] = await db
    .select()
    .from(customers)
    .where(eq(customers.userId, appUser.id))
    .limit(1);
  if (!cust) return { customer: null, forbidden: 'Customer profile not found.' };
  if (!appUser.isStaff && cust.approvalStatus !== 'approved') {
    return { customer: null, forbidden: 'Your customer account must be approved before submitting service feedback.' };
  }
  return { customer: cust, forbidden: null };
}

router.get('/customer/feedback', requireAuth, async (req: AuthRequest, res) => {
  try {
    const { customer, forbidden } = await resolveApprovedCustomerForFeedback(req.appUser!);
    if (!customer) {
      res.status(403).json({ error: forbidden });
      return;
    }
    const rows = await db
      .select()
      .from(customerFeedback)
      .where(eq(customerFeedback.customerId, customer.id))
      .orderBy(desc(customerFeedback.createdAt))
      .limit(50);
    res.json({ feedback: rows });
  } catch (error) {
    console.error('Failed to load customer feedback:', error);
    res.status(500).json({ error: 'Unable to load your submitted feedback.' });
  }
});

router.post('/customer/feedback', requireAuth, async (req: AuthRequest, res) => {
  const parsed = feedbackCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a rating (1–5) and a brief comment (at least 5 characters).' });
    return;
  }
  try {
    const { customer, forbidden } = await resolveApprovedCustomerForFeedback(req.appUser!);
    if (!customer) {
      res.status(403).json({ error: forbidden });
      return;
    }
    if (parsed.data.clientMutationId) {
      const existing = await db
        .select()
        .from(customerFeedback)
        .where(
          and(
            eq(customerFeedback.clientMutationId, parsed.data.clientMutationId),
            eq(customerFeedback.customerId, customer.id),
          ),
        )
        .limit(1);
      if (existing.length > 0) {
        res.json({ feedback: existing[0], duplicate: true });
        return;
      }
    }
    const [created] = await db
      .insert(customerFeedback)
      .values({
        clientMutationId: parsed.data.clientMutationId ?? null,
        customerId: customer.id,
        appointmentId: parsed.data.appointmentId ?? null,
        consultationId: parsed.data.consultationId ?? null,
        farmVisitId: parsed.data.farmVisitId ?? null,
        overallRating: parsed.data.overallRating,
        professionalismRating: parsed.data.professionalismRating ?? null,
        communicationRating: parsed.data.communicationRating ?? null,
        timelinessRating: parsed.data.timelinessRating ?? null,
        wouldRecommend: parsed.data.wouldRecommend,
        serviceCategory: parsed.data.serviceCategory,
        comment: parsed.data.comment,
        status: 'new',
      })
      .returning();
    safeCreateNotification({
      dedupeKey: `staff:feedback:${created.id}`,
      recipientType: 'staff_role',
      requiredPermission: 'dashboard.view',
      category: 'customer_feedback',
      severity: created.overallRating <= 2 ? 'warning' : 'info',
      title: `New Customer Feedback (${created.overallRating}/5)`,
      body: `${customer.fullName} evaluated ${created.serviceCategory}. Open Customer Feedback to review and respond.`,
      entityType: 'customer_feedback',
      entityId: created.id,
      actionModule: 'feedback',
    });
    res.status(201).json({ feedback: created });
  } catch (error) {
    console.error('Failed to submit customer feedback:', error);
    res.status(500).json({ error: 'Unable to save your feedback right now.' });
  }
});

router.get(
  '/admin/feedback',
  requireAuth,
  requirePermission(['dashboard.view', 'reports.view', 'cms.view', 'customers.view']),
  async (_req: AuthRequest, res) => {
    try {
      const [rows, custRows] = await Promise.all([
        db.select().from(customerFeedback).orderBy(desc(customerFeedback.createdAt)).limit(200),
        db.select({ id: customers.id, fullName: customers.fullName, location: customers.location, phone: customers.phone }).from(customers),
      ]);
      const custMap = new Map(custRows.map((c) => [c.id, c]));
      const total = rows.length;
      const avg = (vals: Array<number | null>) => {
        const clean = vals.filter((v): v is number => typeof v === 'number');
        return clean.length > 0 ? Math.round((clean.reduce((a, b) => a + b, 0) / clean.length) * 10) / 10 : 0;
      };
      res.json({
        summary: {
          total,
          unresolved: rows.filter((r) => r.status === 'new' || r.status === 'reviewed').length,
          avgOverall: avg(rows.map((r) => r.overallRating)),
          avgProfessionalism: avg(rows.map((r) => r.professionalismRating)),
          avgCommunication: avg(rows.map((r) => r.communicationRating)),
          avgTimeliness: avg(rows.map((r) => r.timelinessRating)),
          recommendPct: total > 0 ? Math.round((rows.filter((r) => r.wouldRecommend).length / total) * 100) : 0,
        },
        feedback: rows.map((r) => ({
          ...r,
          customerName: custMap.get(r.customerId)?.fullName ?? 'Client',
          customerLocation: custMap.get(r.customerId)?.location ?? '',
          customerPhone: custMap.get(r.customerId)?.phone ?? '',
        })),
      });
    } catch (error) {
      console.error('Failed to load admin feedback queue:', error);
      res.status(500).json({ error: 'Unable to load customer feedback.' });
    }
  },
);

router.patch(
  '/admin/feedback/:id',
  requireAuth,
  requirePermission(['customers.manage', 'cms.manage', 'dashboard.view']),
  async (req: AuthRequest, res) => {
    const id = parseId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid feedback ID.' });
      return;
    }
    const parsed = z
      .object({
        status: z.enum(['new', 'reviewed', 'responded', 'resolved']).optional(),
        staffResponse: z.string().trim().max(1500).nullable().optional(),
        publishAsTestimonial: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid feedback update.' });
      return;
    }
    if (parsed.data.publishAsTestimonial && !hasPerm(req.appUser!, 'cms.manage')) {
      res.status(403).json({ error: 'Publishing a public testimonial requires Website CMS management permission.' });
      return;
    }
    try {
      const [current] = await db.select().from(customerFeedback).where(eq(customerFeedback.id, id)).limit(1);
      if (!current) {
        res.status(404).json({ error: 'Feedback entry not found.' });
        return;
      }
      const patch: Record<string, unknown> = { updatedAt: new Date() };
      if (parsed.data.status !== undefined) patch['status'] = parsed.data.status;
      if (parsed.data.staffResponse !== undefined) {
        patch['staffResponse'] = parsed.data.staffResponse;
        patch['respondedByUserId'] = req.appUser!.id;
        patch['respondedByName'] = req.appUser!.fullName || req.appUser!.email;
        patch['respondedAt'] = new Date();
        if (!parsed.data.status) patch['status'] = 'responded';
      }
      if (parsed.data.publishAsTestimonial === true && !current.publishedAsTestimonial) {
        const [cust] = await db
          .select({ fullName: customers.fullName, location: customers.location })
          .from(customers)
          .where(eq(customers.id, current.customerId))
          .limit(1);
        await db.insert(testimonials).values({
          clientName: cust?.fullName ?? 'Verified Client',
          roleOrLocation: cust?.location || 'Uganda',
          animalOrService: current.serviceCategory,
          quote: current.comment,
          isApproved: true,
        });
        patch['publishedAsTestimonial'] = true;
      }
      const [updated] = await db.update(customerFeedback).set(patch).where(eq(customerFeedback.id, id)).returning();
      res.json({ feedback: updated });
    } catch (error) {
      console.error('Failed to update feedback:', error);
      res.status(500).json({ error: 'Unable to update feedback entry.' });
    }
  },
);

export default router;
