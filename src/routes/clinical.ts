/**
 * @fileoverview API routes: comprehensive veterinary clinical management.
 *
 * Covers:
 * - Configurable species list (`species_configs`, seeded idempotently via `ensureDefaultSpecies`).
 * - Animal patient registry with unique `HVS-ANM-YYYY-XXXX` codes and full unified profiles.
 * - Clinical consultations with vitals, draft/signed workflow, and optimistic locking (`version`).
 * - Non-destructive prescriptions (`parent_prescription_id` amendments) and dispensing audit.
 * - Vaccinations, dewormings, reminders, lab orders, surgeries, hospitalisations,
 *   patient attachments, and follow-up visits.
 */
import { isLatestDeworming, isLatestVaccination } from '../services/preventive-care.ts';
import { MAX_PICKER_ROWS, UPLOADS_DIR } from '../server/config.ts';
import { addDays, clinicToday } from '../lib/clinic-date.ts';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { and, asc, desc, eq, gte, inArray, isNotNull, lte, ne, or, ilike, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { safeCreateNotification } from '../lib/notifications.ts';
import {
  animals,
  clinicalAuditLogs,
  consultations,
  customers,
  dewormings,
  farms,
  followUpVisits,
  hospitalisations,
  invoices,
  labOrders,
  patientAttachments,
  prescriptions,
  products,
  speciesConfigs,
  stockTransactions,
  surgeries,
  vaccinations,
} from '../db/schema.ts';
import { logStaffActivity } from '../db/users.ts';
import { requireAuth, requirePermission, type AuthRequest, type AuthUserRecord } from '../middleware/auth.ts';
import { hasValidFileSignature } from '../lib/upload-security.ts';

const router = Router();


export const DEFAULT_SPECIES = [
  'Dog',
  'Cat',
  'Cattle',
  'Goat',
  'Sheep',
  'Pig',
  'Poultry',
  'Horse',
  'Rabbit',
  'Other',
];

let speciesSeedPromise: Promise<void> | null = null;
export async function ensureDefaultSpecies(): Promise<void> {
  if (speciesSeedPromise) return speciesSeedPromise;
  speciesSeedPromise = (async () => {
    try {
      for (const name of DEFAULT_SPECIES) {
        await db
          .insert(speciesConfigs)
          .values({ name, isSystem: true, isActive: true })
          .onConflictDoNothing({ target: speciesConfigs.name });
      }
    } catch (err) {
      speciesSeedPromise = null;
      throw err;
    }
  })();
  return speciesSeedPromise;
}

function parseId(raw: string): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function generateAnimalCode(): string {
  const year = new Date().getFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `HVS-ANM-${year}-${suffix}`;
}

function safeFileUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/uploads/')) {
    const base = path.basename(trimmed);
    return `/uploads/${base}`;
  }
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

function actorLabel(req: AuthRequest): string {
  return req.appUser?.fullName || req.appUser?.email || 'Staff';
}

function todayIso(): string {
  return clinicToday();
}

export function canAuthorizeVetPrescription(user?: AuthUserRecord | null): boolean {
  if (!user) return false;
  if (user.roleSlug === 'admin' || user.roleSlug === 'veterinarian') return true;
  return user.permissions.includes('consultations.manage');
}

export async function recordClinicalAudit(params: {
  executor?: Pick<typeof db, 'insert'>;
  entityType: string;
  entityId: number;
  animalId?: number | null;
  action: string;
  previousSnapshot?: Record<string, unknown> | null;
  newSnapshot?: Record<string, unknown> | null;
  reason?: string | null;
  user?: AuthUserRecord | null;
  actorNameOverride?: string;
}): Promise<void> {
  const exec = params.executor ?? db;
  await exec.insert(clinicalAuditLogs).values({
    entityType: params.entityType,
    entityId: params.entityId,
    animalId: params.animalId ?? null,
    action: params.action,
    previousSnapshot: params.previousSnapshot ?? null,
    newSnapshot: params.newSnapshot ?? null,
    reason: params.reason ?? null,
    actorUserId: params.user?.id ?? null,
    actorName: params.actorNameOverride || params.user?.fullName || params.user?.email || 'Staff',
    actorRole: params.user?.roleSlug || 'staff',
  });
}

// --- Schemas ---
const speciesInputSchema = z.object({
  name: z.string().trim().min(2).max(60),
});

const uploadSchema = z.object({
  dataUrl: z.string().min(30).max(4_000_000),
  purpose: z.enum(['patient', 'lab', 'attachment']).optional().default('attachment'),
});

const animalCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  customerId: z.number().int().positive(),
  farmId: z.number().int().positive().nullable().optional(),
  tagOrName: z.string().trim().min(1, 'Animal name or tag is required').max(120),
  species: z.string().trim().min(2).max(60),
  breed: z.string().trim().max(100).nullable().optional(),
  sex: z.enum(['male', 'female', 'castrated_male', 'spayed_female', 'mixed', 'unknown']).default('unknown'),
  dateOfBirth: z.string().trim().max(20).nullable().optional(),
  estimatedAge: z.string().trim().max(60).nullable().optional(),
  weightKg: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).nullable().optional(),
  colorOrMarkings: z.string().trim().max(120).nullable().optional(),
  identificationMarks: z.string().trim().max(300).nullable().optional(),
  microchipOrTag: z.string().trim().max(80).nullable().optional(),
  photoUrl: z.string().trim().max(500).nullable().optional(),
  registrationDate: z.string().trim().max(20).optional(),
  isGroupOrFlock: z.boolean().default(false),
  headCount: z.number().int().min(1).max(500_000).default(1),
  status: z.enum(['active', 'deceased', 'transferred', 'archived']).default('active'),
  allergies: z.string().trim().max(2000).nullable().optional(),
  medicalWarnings: z.string().trim().max(2000).nullable().optional(),
  medicalHistorySummary: z.string().trim().max(4000).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});

const animalUpdateSchema = animalCreateSchema.partial().extend({
  baseVersion: z.number().int().positive(),
});

const consultationCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  animalId: z.number().int().positive(),
  attendingVetName: z.string().trim().max(120).nullable().optional(),
  visitDate: z.string().trim().min(8).max(20),
  presentingComplaint: z.string().trim().min(2).max(2000),
  symptoms: z.string().trim().max(2500).nullable().optional(),
  medicalHistory: z.string().trim().max(3000).nullable().optional(),
  clinicalFindings: z.string().trim().max(3000).nullable().optional(),
  temperatureC: z.string().trim().max(20).nullable().optional(),
  pulseBpm: z.string().trim().max(20).nullable().optional(),
  respiratoryRateRpm: z.string().trim().max(20).nullable().optional(),
  weightKg: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).nullable().optional(),
  otherObservations: z.string().trim().max(2000).nullable().optional(),
  diagnosis: z.string().trim().max(2000).nullable().optional(),
  treatmentPlan: z.string().trim().max(3000).nullable().optional(),
  followUpDate: z.string().trim().max(20).nullable().optional(),
  followUpRecommendations: z.string().trim().max(2000).nullable().optional(),
  doctorNotes: z.string().trim().max(3000).nullable().optional(),
  consultationFeeUgx: z.union([z.number().nonnegative(), z.string().regex(/^\d+(\.\d{1,2})?$/)]).default('0'),
  status: z.enum(['draft', 'signed', 'completed']).optional().default('draft'),
});

const consultationUpdateSchema = consultationCreateSchema.partial().extend({
  baseVersion: z.number().int().positive(),
  action: z.enum(['save', 'sign', 'complete', 'addendum']).optional().default('save'),
  amendmentReason: z.string().trim().max(500).optional(),
});

const prescriptionCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  consultationId: z.number().int().positive(),
  animalId: z.number().int().positive(),
  productId: z.number().int().positive().nullable().optional(),
  medicationName: z.string().trim().min(2).max(200),
  strength: z.string().trim().max(80).nullable().optional(),
  dosage: z.string().trim().min(1).max(120),
  route: z.string().trim().max(80).nullable().optional(),
  frequency: z.string().trim().min(1).max(120),
  duration: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(10_000).default(1),
  withdrawalPeriod: z.string().trim().max(120).nullable().optional(),
  instructions: z.string().trim().max(1000).nullable().optional(),
  prescriptionDate: z.string().trim().max(20).nullable().optional(),
  requiresVetAuth: z.boolean().optional(),
});

const prescriptionAmendSchema = z.object({
  amendmentReason: z.string().trim().min(4, 'Reason for amendment is required').max(500),
  productId: z.number().int().positive().nullable().optional(),
  medicationName: z.string().trim().min(2).max(200),
  strength: z.string().trim().max(80).nullable().optional(),
  dosage: z.string().trim().min(1).max(120),
  route: z.string().trim().max(80).nullable().optional(),
  frequency: z.string().trim().min(1).max(120),
  duration: z.string().trim().min(1).max(120),
  quantity: z.number().int().min(1).max(10_000).default(1),
  withdrawalPeriod: z.string().trim().max(120).nullable().optional(),
  instructions: z.string().trim().max(1000).nullable().optional(),
});

const vaccinationCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  animalId: z.number().int().positive(),
  productId: z.number().int().positive().nullable().optional(),
  vaccineName: z.string().trim().min(2).max(180),
  batchNumber: z.string().trim().max(80).nullable().optional(),
  dateAdministered: z.string().trim().min(8).max(20),
  nextDueDate: z.string().trim().max(20).nullable().optional(),
  administeredByName: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const dewormingCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  animalId: z.number().int().positive(),
  productId: z.number().int().positive().nullable().optional(),
  productName: z.string().trim().min(2).max(180),
  batchNumber: z.string().trim().max(80).nullable().optional(),
  dateAdministered: z.string().trim().min(8).max(20),
  nextDueDate: z.string().trim().max(20).nullable().optional(),
  administeredByName: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const labOrderCreateSchema = z.object({
  animalId: z.number().int().positive().nullable().optional(),
  consultationId: z.number().int().positive().nullable().optional(),
  patientName: z.string().trim().min(1).max(160),
  category: z.string().trim().min(2).max(80).default('Haematology'),
  testType: z.string().trim().min(2).max(180),
  sampleType: z.string().trim().min(2).max(80).default('Blood'),
  orderedDate: z.string().trim().min(8).max(20).optional(),
  resultSummary: z.string().trim().max(3000).nullable().optional(),
  attachmentUrl: z.string().trim().max(500).nullable().optional(),
});

const labOrderUpdateSchema = z.object({
  status: z.enum(['requested', 'in_progress', 'completed', 'verified', 'cancelled']).optional(),
  category: z.string().trim().min(2).max(80).optional(),
  resultSummary: z.string().trim().max(3000).nullable().optional(),
  attachmentUrl: z.string().trim().max(500).nullable().optional(),
  completedDate: z.string().trim().max(20).nullable().optional(),
  verify: z.boolean().optional(),
});

const surgeryCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  animalId: z.number().int().positive(),
  consultationId: z.number().int().positive().nullable().optional(),
  procedureName: z.string().trim().min(2).max(200),
  surgeryDate: z.string().trim().min(8).max(20),
  surgeonName: z.string().trim().min(2).max(120).default('Mukisa Isa'),
  anaesthesiaNotes: z.string().trim().max(2000).nullable().optional(),
  preOpNotes: z.string().trim().max(2000).nullable().optional(),
  postOpNotes: z.string().trim().max(2000).nullable().optional(),
  outcome: z.string().trim().max(1500).nullable().optional(),
  status: z.enum(['scheduled', 'completed', 'cancelled']).default('scheduled'),
});

const surgeryUpdateSchema = surgeryCreateSchema.partial().extend({
  baseVersion: z.number().int().positive(),
});

const hospitalisationCreateSchema = z.object({
  animalId: z.number().int().positive(),
  admissionDate: z.string().trim().min(8).max(20),
  wardOrCage: z.string().trim().min(1).max(80).default('General Ward'),
  reason: z.string().trim().min(2).max(1000),
  monitoringNotes: z.string().trim().max(3000).nullable().optional(),
  treatmentSummary: z.string().trim().max(3000).nullable().optional(),
});

const hospitalisationUpdateSchema = z.object({
  baseVersion: z.number().int().positive(),
  wardOrCage: z.string().trim().min(1).max(80).optional(),
  status: z.enum(['admitted', 'discharged']).optional(),
  monitoringNotes: z.string().trim().max(3000).nullable().optional(),
  treatmentSummary: z.string().trim().max(3000).nullable().optional(),
  dischargeDate: z.string().trim().max(20).nullable().optional(),
  dischargeInstructions: z.string().trim().max(2000).nullable().optional(),
});

const attachmentCreateSchema = z.object({
  category: z.enum(['photo', 'lab', 'xray', 'document', 'consent', 'other']).default('photo'),
  title: z.string().trim().min(2).max(160),
  fileUrl: z.string().trim().min(1).max(500),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const followUpCreateSchema = z.object({
  consultationId: z.number().int().positive().nullable().optional(),
  dueDate: z.string().trim().min(8).max(20),
  reason: z.string().trim().min(2).max(500),
  notes: z.string().trim().max(1000).nullable().optional(),
});

const followUpUpdateSchema = z.object({
  status: z.enum(['scheduled', 'completed', 'missed', 'cancelled']).optional(),
  dueDate: z.string().trim().min(8).max(20).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

// --- Safe Staff File Upload (JPEG / PNG / WebP / PDF, max 2 MB) ---
router.post('/clinic/uploads', requireAuth, requirePermission(['patients.manage', 'consultations.manage', 'vaccinations.manage', 'laboratory.manage']), (req: AuthRequest, res) => {
  const parsed = uploadSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload payload.' });
    return;
  }
  const match = parsed.data.dataUrl.match(
    /^data:(image\/(?:jpeg|png|webp)|application\/pdf);base64,([A-Za-z0-9+/=]+)$/,
  );
  if (!match) {
    res.status(400).json({ error: 'Only JPEG, PNG, WebP images and PDF files are supported.' });
    return;
  }
  const mime = match[1];
  const ext =
    mime === 'image/png'
      ? 'png'
      : mime === 'image/webp'
        ? 'webp'
        : mime === 'application/pdf'
          ? 'pdf'
          : 'jpg';
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) {
    res.status(400).json({ error: 'File must be 2 MB or smaller.' });
    return;
  }
  if (!hasValidFileSignature(buffer, mime)) {
    res.status(400).json({ error: 'Uploaded file contents do not match the declared file type.' });
    return;
  }
  const filename = `hv-cln-${parsed.data.purpose}-${crypto.randomUUID()}.${ext}`;
  const fullPath = path.resolve(UPLOADS_DIR, path.basename(filename));
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid file destination.' });
    return;
  }
  try {
    fs.writeFileSync(fullPath, buffer);
    res.status(201).json({ url: `/uploads/${path.basename(filename)}` });
  } catch (err) {
    console.error('Clinical upload failed:', err);
    res.status(500).json({ error: 'Unable to save file.' });
  }
});

// --- Species Config ---
router.get('/clinic/species', requireAuth, requirePermission('patients.view'), async (_req, res) => {
  try {
    await ensureDefaultSpecies();
    const rows = await db
      .select()
      .from(speciesConfigs)
      .where(eq(speciesConfigs.isActive, true))
      .orderBy(asc(speciesConfigs.isSystem), asc(speciesConfigs.name));
    res.json({ species: rows });
  } catch (err) {
    console.error('Failed to load species:', err);
    res.status(500).json({ error: 'Unable to load species list.' });
  }
});

router.post('/clinic/species', requireAuth, requirePermission('patients.manage'), async (req: AuthRequest, res) => {
  const parsed = speciesInputSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid species name (2–60 characters).' });
    return;
  }
  try {
    const [created] = await db
      .insert(speciesConfigs)
      .values({ name: parsed.data.name, isSystem: false, isActive: true })
      .returning();
    res.status(201).json({ species: created });
  } catch (err) {
    console.error('Failed to add species:', err);
    res.status(409).json({ error: 'Species already exists or could not be saved.' });
  }
});

// --- Reference Options (owners, farms, pharmacy products) ---
router.get('/clinic/options', requireAuth, async (req: AuthRequest, res) => {
  const user = req.appUser;
  if (!user?.isStaff) {
    res.status(403).json({ error: 'Staff access required.' });
    return;
  }
  const isAdmin = user.roleSlug === 'admin';
  const hasAny = (perms: string[]) => isAdmin || perms.some((p) => user.permissions.includes(p));
  const canViewOwners = hasAny(['customers.view', 'patients.view', 'consultations.view', 'appointments.view', 'pos.view', 'finance.view']);
  const canViewFarms = hasAny(['farms.view', 'patients.view', 'consultations.view']);
  const canViewProducts = hasAny(['pharmacy.view', 'shop.view', 'pos.view', 'inventory.view', 'prescriptions.view', 'consultations.view', 'vaccinations.view']);

  try {
    await ensureDefaultSpecies();
    const [ownerRows, farmRows, productRows, speciesRows] = await Promise.all([
      canViewOwners
        ? db
            .select({
              id: customers.id,
              fullName: customers.fullName,
              phone: customers.phone,
              location: customers.location,
            })
            .from(customers)
            .where(ne(customers.approvalStatus, 'merged'))
            .orderBy(asc(customers.fullName))
            .limit(MAX_PICKER_ROWS)
        : Promise.resolve([]),
      canViewFarms
        ? db
            .select({
              id: farms.id,
              customerId: farms.customerId,
              farmName: farms.farmName,
              location: farms.location,
              primarySpecies: farms.primarySpecies,
            })
            .from(farms)
            .orderBy(asc(farms.farmName))
            .limit(MAX_PICKER_ROWS)
        : Promise.resolve([]),
      canViewProducts
        ? db
            .select({
              id: products.id,
              name: products.name,
              category: products.category,
              unit: products.unit,
              stockQty: products.stockQty,
              requiresPrescription: products.requiresPrescription,
              batchNumber: products.batchNumber,
              expiryDate: products.expiryDate,
            })
            .from(products)
            .where(eq(products.isActive, true))
            .orderBy(asc(products.name))
            .limit(MAX_PICKER_ROWS)
        : Promise.resolve([]),
      db
        .select()
        .from(speciesConfigs)
        .where(eq(speciesConfigs.isActive, true))
        .orderBy(desc(speciesConfigs.isSystem), asc(speciesConfigs.name)),
    ]);
    res.json({
      customers: ownerRows,
      farms: farmRows,
      products: productRows,
      species: speciesRows,
    });
  } catch (err) {
    console.error('Failed to load clinic options:', err);
    res.status(500).json({ error: 'Unable to load reference data.' });
  }
});

// --- Patients (Animals) ---
router.get('/clinic/patients', requireAuth, requirePermission('patients.view'), async (req, res) => {
  try {
    const q = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
    const species = typeof req.query['species'] === 'string' ? req.query['species'].trim() : '';
    const customerIdRaw = typeof req.query['customerId'] === 'string' ? Number(req.query['customerId']) : NaN;

    const limit = Math.min(Math.max(Math.trunc(Number(req.query['limit'])) || MAX_PICKER_ROWS, 1), MAX_PICKER_ROWS);

    const conditions = [];
    if (species && species !== 'all') {
      conditions.push(eq(animals.species, species));
    }
    if (Number.isInteger(customerIdRaw) && customerIdRaw > 0) {
      conditions.push(eq(animals.customerId, customerIdRaw));
    }
    if (q) {
      const pattern = `%${q}%`;
      conditions.push(
        or(
          ilike(animals.tagOrName, pattern),
          ilike(animals.animalCode, pattern),
          ilike(animals.microchipOrTag, pattern),
          ilike(animals.breed, pattern),
          ilike(customers.fullName, pattern),
          ilike(customers.phone, pattern),
        ),
      );
    }

    const baseQuery = db
      .select({
        id: animals.id,
        animalCode: animals.animalCode,
        clientMutationId: animals.clientMutationId,
        customerId: animals.customerId,
        customerName: customers.fullName,
        customerPhone: customers.phone,
        farmId: animals.farmId,
        farmName: farms.farmName,
        tagOrName: animals.tagOrName,
        species: animals.species,
        breed: animals.breed,
        sex: animals.sex,
        dateOfBirth: animals.dateOfBirth,
        estimatedAge: animals.estimatedAge,
        weightKg: animals.weightKg,
        colorOrMarkings: animals.colorOrMarkings,
        identificationMarks: animals.identificationMarks,
        microchipOrTag: animals.microchipOrTag,
        photoUrl: animals.photoUrl,
        registrationDate: animals.registrationDate,
        isGroupOrFlock: animals.isGroupOrFlock,
        headCount: animals.headCount,
        status: animals.status,
        allergies: animals.allergies,
        medicalWarnings: animals.medicalWarnings,
        medicalHistorySummary: animals.medicalHistorySummary,
        notes: animals.notes,
        version: animals.version,
        createdAt: animals.createdAt,
        updatedAt: animals.updatedAt,
      })
      .from(animals)
      .leftJoin(customers, eq(animals.customerId, customers.id))
      .leftJoin(farms, eq(animals.farmId, farms.id));

    const rows =
      conditions.length > 0
        ? await baseQuery
            .where(and(...conditions))
            .orderBy(desc(animals.createdAt))
            .limit(limit)
        : await baseQuery.orderBy(desc(animals.createdAt)).limit(limit);

    res.json({ patients: rows });
  } catch (err) {
    console.error('Failed to list patients:', err);
    res.status(500).json({ error: 'Unable to load animal patients.' });
  }
});

router.post('/clinic/patients', requireAuth, requirePermission('patients.manage'), async (req: AuthRequest, res) => {
  const parsed = animalCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid patient details', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    if (data.clientMutationId) {
      const existing = await db
        .select()
        .from(animals)
        .where(eq(animals.clientMutationId, data.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({ patient: existing[0], duplicate: true });
        return;
      }
    }

    const ownerCheck = await db
      .select({ id: customers.id })
      .from(customers)
      .where(eq(customers.id, data.customerId))
      .limit(1);
    if (ownerCheck.length === 0) {
      res.status(400).json({ error: 'Selected owner does not exist.' });
      return;
    }

    let animalCode = generateAnimalCode();
    // Best-effort uniqueness retry
    for (let i = 0; i < 3; i += 1) {
      const taken = await db
        .select({ id: animals.id })
        .from(animals)
        .where(eq(animals.animalCode, animalCode))
        .limit(1);
      if (taken.length === 0) break;
      animalCode = generateAnimalCode();
    }

    const [created] = await db
      .insert(animals)
      .values({
        animalCode,
        clientMutationId: data.clientMutationId || null,
        customerId: data.customerId,
        farmId: data.farmId || null,
        tagOrName: data.tagOrName,
        species: data.species,
        breed: data.breed || null,
        sex: data.sex,
        dateOfBirth: data.dateOfBirth || null,
        estimatedAge: data.estimatedAge || null,
        weightKg:
          data.weightKg !== null && data.weightKg !== undefined && String(data.weightKg) !== ''
            ? String(data.weightKg)
            : null,
        colorOrMarkings: data.colorOrMarkings || null,
        identificationMarks: data.identificationMarks || null,
        microchipOrTag: data.microchipOrTag || null,
        photoUrl: safeFileUrl(data.photoUrl),
        registrationDate: data.registrationDate || todayIso(),
        isGroupOrFlock: data.isGroupOrFlock,
        headCount: data.headCount,
        status: data.status,
        allergies: data.allergies || null,
        medicalWarnings: data.medicalWarnings || null,
        medicalHistorySummary: data.medicalHistorySummary || null,
        notes: data.notes || null,
        version: 1,
      })
      .returning();

    await recordClinicalAudit({
      entityType: 'animal',
      entityId: created.id,
      animalId: created.id,
      action: 'created',
      newSnapshot: {
        tagOrName: created.tagOrName,
        species: created.species,
        breed: created.breed,
        weightKg: created.weightKg,
        allergies: created.allergies,
        medicalWarnings: created.medicalWarnings,
        medicalHistorySummary: created.medicalHistorySummary,
        status: created.status,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'register',
      entityType: 'animal',
      entityId: created.id,
      summary: `Registered patient ${created.tagOrName} (${created.animalCode ?? created.species})`,
    });

    res.status(201).json({ patient: created });
  } catch (err) {
    console.error('Failed to register patient:', err);
    res.status(500).json({ error: 'Unable to register animal patient.' });
  }
});

router.patch('/clinic/patients/:id', requireAuth, requirePermission('patients.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid patient ID.' });
    return;
  }
  const parsed = animalUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid patient update', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const { baseVersion, ...fields } = parsed.data;
  try {
    const [existingAnimal] = await db.select().from(animals).where(eq(animals.id, id)).limit(1);
    if (!existingAnimal) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const patch: Record<string, unknown> = {
      updatedAt: new Date(),
      version: baseVersion + 1,
    };
    if (fields.customerId !== undefined) patch['customerId'] = fields.customerId;
    if (fields.farmId !== undefined) patch['farmId'] = fields.farmId || null;
    if (fields.tagOrName !== undefined) patch['tagOrName'] = fields.tagOrName;
    if (fields.species !== undefined) patch['species'] = fields.species;
    if (fields.breed !== undefined) patch['breed'] = fields.breed || null;
    if (fields.sex !== undefined) patch['sex'] = fields.sex;
    if (fields.dateOfBirth !== undefined) patch['dateOfBirth'] = fields.dateOfBirth || null;
    if (fields.estimatedAge !== undefined) patch['estimatedAge'] = fields.estimatedAge || null;
    if (fields.weightKg !== undefined) {
      patch['weightKg'] =
        fields.weightKg !== null && String(fields.weightKg) !== '' ? String(fields.weightKg) : null;
    }
    if (fields.colorOrMarkings !== undefined) patch['colorOrMarkings'] = fields.colorOrMarkings || null;
    if (fields.identificationMarks !== undefined) patch['identificationMarks'] = fields.identificationMarks || null;
    if (fields.microchipOrTag !== undefined) patch['microchipOrTag'] = fields.microchipOrTag || null;
    if (fields.photoUrl !== undefined) patch['photoUrl'] = safeFileUrl(fields.photoUrl);
    if (fields.registrationDate !== undefined) patch['registrationDate'] = fields.registrationDate || null;
    if (fields.isGroupOrFlock !== undefined) patch['isGroupOrFlock'] = fields.isGroupOrFlock;
    if (fields.headCount !== undefined) patch['headCount'] = fields.headCount;
    if (fields.status !== undefined) patch['status'] = fields.status;
    if (fields.allergies !== undefined) patch['allergies'] = fields.allergies || null;
    if (fields.medicalWarnings !== undefined) patch['medicalWarnings'] = fields.medicalWarnings || null;
    if (fields.medicalHistorySummary !== undefined) patch['medicalHistorySummary'] = fields.medicalHistorySummary || null;
    if (fields.notes !== undefined) patch['notes'] = fields.notes || null;

    const updatedRows = await db
      .update(animals)
      .set(patch)
      .where(and(eq(animals.id, id), eq(animals.version, baseVersion)))
      .returning();

    if (updatedRows.length === 0) {
      const current = await db.select({ version: animals.version }).from(animals).where(eq(animals.id, id)).limit(1);
      if (current.length === 0) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }
      res.status(409).json({
        error: 'Record was modified by another user. Refresh before saving to avoid overwriting clinical data.',
        currentVersion: current[0].version,
      });
      return;
    }

    await recordClinicalAudit({
      entityType: 'animal',
      entityId: id,
      animalId: id,
      action: 'updated',
      previousSnapshot: {
        tagOrName: existingAnimal.tagOrName,
        weightKg: existingAnimal.weightKg,
        allergies: existingAnimal.allergies,
        medicalWarnings: existingAnimal.medicalWarnings,
        medicalHistorySummary: existingAnimal.medicalHistorySummary,
        status: existingAnimal.status,
        notes: existingAnimal.notes,
      },
      newSnapshot: {
        tagOrName: updatedRows[0].tagOrName,
        weightKg: updatedRows[0].weightKg,
        allergies: updatedRows[0].allergies,
        medicalWarnings: updatedRows[0].medicalWarnings,
        medicalHistorySummary: updatedRows[0].medicalHistorySummary,
        status: updatedRows[0].status,
        notes: updatedRows[0].notes,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'update',
      entityType: 'animal',
      entityId: id,
      summary: `Updated patient record for ${updatedRows[0].tagOrName}`,
    });

    res.json({ patient: updatedRows[0] });
  } catch (err) {
    console.error('Failed to update patient:', err);
    res.status(500).json({ error: 'Unable to update patient record.' });
  }
});

// --- Full 11-Tab Animal Profile Bundle ---
router.get('/clinic/patients/:id/profile', requireAuth, requirePermission('patients.view'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid patient ID.' });
    return;
  }
  try {
    const animalRows = await db
      .select({
        id: animals.id,
        animalCode: animals.animalCode,
        clientMutationId: animals.clientMutationId,
        customerId: animals.customerId,
        customerName: customers.fullName,
        customerPhone: customers.phone,
        farmId: animals.farmId,
        farmName: farms.farmName,
        tagOrName: animals.tagOrName,
        species: animals.species,
        breed: animals.breed,
        sex: animals.sex,
        dateOfBirth: animals.dateOfBirth,
        estimatedAge: animals.estimatedAge,
        weightKg: animals.weightKg,
        colorOrMarkings: animals.colorOrMarkings,
        identificationMarks: animals.identificationMarks,
        microchipOrTag: animals.microchipOrTag,
        photoUrl: animals.photoUrl,
        registrationDate: animals.registrationDate,
        isGroupOrFlock: animals.isGroupOrFlock,
        headCount: animals.headCount,
        status: animals.status,
        allergies: animals.allergies,
        medicalWarnings: animals.medicalWarnings,
        medicalHistorySummary: animals.medicalHistorySummary,
        notes: animals.notes,
        version: animals.version,
        createdAt: animals.createdAt,
        updatedAt: animals.updatedAt,
      })
      .from(animals)
      .leftJoin(customers, eq(animals.customerId, customers.id))
      .leftJoin(farms, eq(animals.farmId, farms.id))
      .where(eq(animals.id, id))
      .limit(1);

    if (animalRows.length === 0) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const animal = animalRows[0];
    const [
      ownerRows,
      farmRows,
      consultationRows,
      prescriptionRows,
      vaccinationRows,
      dewormingRows,
      labRows,
      surgeryRows,
      hospRows,
      attachmentRows,
      followUpRows,
      auditLogRows,
    ] = await Promise.all([
      db
        .select({ id: customers.id, fullName: customers.fullName, phone: customers.phone, location: customers.location })
        .from(customers)
        .where(eq(customers.id, animal.customerId))
        .limit(1),
      animal.farmId
        ? db
            .select({
              id: farms.id,
              customerId: farms.customerId,
              farmName: farms.farmName,
              location: farms.location,
              primarySpecies: farms.primarySpecies,
            })
            .from(farms)
            .where(eq(farms.id, animal.farmId))
            .limit(1)
        : Promise.resolve([]),
      db
        .select()
        .from(consultations)
        .where(eq(consultations.animalId, id))
        .orderBy(desc(consultations.visitDate), desc(consultations.id)),
      db
        .select({
          id: prescriptions.id,
          clientMutationId: prescriptions.clientMutationId,
          consultationId: prescriptions.consultationId,
          animalId: prescriptions.animalId,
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
          batchNumber: prescriptions.batchNumber,
          expiryDate: prescriptions.expiryDate,
          withdrawalPeriod: prescriptions.withdrawalPeriod,
          instructions: prescriptions.instructions,
          parentPrescriptionId: prescriptions.parentPrescriptionId,
          amendmentReason: prescriptions.amendmentReason,
          prescriptionDate: prescriptions.prescriptionDate,
          prescribedByUserId: prescriptions.prescribedByUserId,
          prescribedByName: prescriptions.prescribedByName,
          requiresVetAuth: prescriptions.requiresVetAuth,
          authorizedByUserId: prescriptions.authorizedByUserId,
          authorizedByName: prescriptions.authorizedByName,
          authorizedAt: prescriptions.authorizedAt,
          status: prescriptions.status,
          dispensedByName: prescriptions.dispensedByName,
          dispensedAt: prescriptions.dispensedAt,
          version: prescriptions.version,
          createdAt: prescriptions.createdAt,
        })
        .from(prescriptions)
        .leftJoin(products, eq(prescriptions.productId, products.id))
        .where(eq(prescriptions.animalId, id))
        .orderBy(desc(prescriptions.createdAt), desc(prescriptions.id)),
      db
        .select()
        .from(vaccinations)
        .where(eq(vaccinations.animalId, id))
        .orderBy(desc(vaccinations.dateAdministered), desc(vaccinations.id)),
      db
        .select()
        .from(dewormings)
        .where(eq(dewormings.animalId, id))
        .orderBy(desc(dewormings.dateAdministered), desc(dewormings.id)),
      db
        .select()
        .from(labOrders)
        .where(eq(labOrders.animalId, id))
        .orderBy(desc(labOrders.orderedDate), desc(labOrders.id)),
      db
        .select()
        .from(surgeries)
        .where(eq(surgeries.animalId, id))
        .orderBy(desc(surgeries.surgeryDate), desc(surgeries.id)),
      db
        .select()
        .from(hospitalisations)
        .where(eq(hospitalisations.animalId, id))
        .orderBy(desc(hospitalisations.admissionDate), desc(hospitalisations.id)),
      db
        .select()
        .from(patientAttachments)
        .where(eq(patientAttachments.animalId, id))
        .orderBy(desc(patientAttachments.createdAt)),
      db
        .select()
        .from(followUpVisits)
        .where(eq(followUpVisits.animalId, id))
        .orderBy(asc(followUpVisits.dueDate)),
      db
        .select()
        .from(clinicalAuditLogs)
        .where(eq(clinicalAuditLogs.animalId, id))
        .orderBy(desc(clinicalAuditLogs.createdAt), desc(clinicalAuditLogs.id))
        .limit(120),
    ]);

    res.json({
      animal,
      owner: ownerRows[0] ?? null,
      farm: farmRows[0] ?? null,
      consultations: consultationRows,
      prescriptions: prescriptionRows,
      vaccinations: vaccinationRows,
      dewormings: dewormingRows,
      labOrders: labRows,
      surgeries: surgeryRows,
      hospitalisations: hospRows,
      attachments: attachmentRows,
      followUpVisits: followUpRows,
      auditLogs: auditLogRows,
    });
  } catch (err) {
    console.error('Failed to load patient profile:', err);
    res.status(500).json({ error: 'Unable to load animal profile.' });
  }
});

// --- Immutable Clinical Audit Trail for a Patient ---
router.get('/clinic/patients/:id/audit-logs', requireAuth, requirePermission('patients.view'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid patient ID.' });
    return;
  }
  try {
    const rows = await db
      .select()
      .from(clinicalAuditLogs)
      .where(eq(clinicalAuditLogs.animalId, id))
      .orderBy(desc(clinicalAuditLogs.createdAt), desc(clinicalAuditLogs.id))
      .limit(200);
    res.json({ auditLogs: rows });
  } catch (err) {
    console.error('Failed to load patient audit logs:', err);
    res.status(500).json({ error: 'Unable to load clinical audit trail.' });
  }
});

// --- Patient Attachments ---
router.post('/clinic/patients/:id/attachments', requireAuth, requirePermission('patients.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid patient ID.' });
    return;
  }
  const parsed = attachmentCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid attachment fields.' });
    return;
  }
  const safeUrl = safeFileUrl(parsed.data.fileUrl);
  if (!safeUrl) {
    res.status(400).json({ error: 'Invalid attachment file URL.' });
    return;
  }
  try {
    const [created] = await db
      .insert(patientAttachments)
      .values({
        animalId: id,
        category: parsed.data.category,
        title: parsed.data.title,
        fileUrl: safeUrl,
        notes: parsed.data.notes || null,
        uploadedByName: actorLabel(req),
      })
      .returning();
    res.status(201).json({ attachment: created });
  } catch (err) {
    console.error('Failed to save attachment:', err);
    res.status(500).json({ error: 'Unable to save attachment.' });
  }
});

// --- Follow-up Visits ---
router.post('/clinic/patients/:id/follow-ups', requireAuth, requirePermission('patients.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid patient ID.' });
    return;
  }
  const parsed = followUpCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid follow-up details.' });
    return;
  }
  try {
    const [created] = await db
      .insert(followUpVisits)
      .values({
        animalId: id,
        consultationId: parsed.data.consultationId || null,
        dueDate: parsed.data.dueDate,
        reason: parsed.data.reason,
        notes: parsed.data.notes || null,
        status: 'scheduled',
      })
      .returning();
    const [animalRow] = await db
      .select({ customerId: animals.customerId, tagOrName: animals.tagOrName })
      .from(animals)
      .where(eq(animals.id, id))
      .limit(1);
    if (animalRow?.customerId) {
      safeCreateNotification({
        recipientType: 'customer',
        recipientCustomerId: animalRow.customerId,
        category: 'follow_up_visit',
        severity: 'info',
        title: `Follow-Up Visit Scheduled — ${animalRow.tagOrName}`,
        body: `A follow-up visit for ${animalRow.tagOrName} is scheduled for ${created.dueDate} (${created.reason}).`,
        isConfidentialClinical: true,
        entityType: 'follow_up',
        entityId: created.id,
        actionModule: 'appointments',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
    }
    safeCreateNotification({
      recipientType: 'staff_role',
      requiredPermission: 'patients.view',
      category: 'pending_follow_up',
      severity: 'info',
      title: `Clinical Follow-Up Scheduled`,
      body: `Follow-up scheduled for patient #${id} on ${created.dueDate}.`,
      isConfidentialClinical: true,
      entityType: 'follow_up',
      entityId: created.id,
      actionModule: 'patients',
    });
    res.status(201).json({ followUp: created });
  } catch (err) {
    console.error('Failed to create follow-up:', err);
    res.status(500).json({ error: 'Unable to schedule follow-up visit.' });
  }
});

router.patch('/clinic/follow-ups/:id', requireAuth, requirePermission('patients.manage'), async (req, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid follow-up ID.' });
    return;
  }
  const parsed = followUpUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid follow-up update.' });
    return;
  }
  try {
    const [updated] = await db
      .update(followUpVisits)
      .set(parsed.data)
      .where(eq(followUpVisits.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Follow-up visit not found.' });
      return;
    }
    res.json({ followUp: updated });
  } catch (err) {
    console.error('Failed to update follow-up:', err);
    res.status(500).json({ error: 'Unable to update follow-up visit.' });
  }
});

// --- Consultations ---
router.get('/clinic/consultations', requireAuth, requirePermission('consultations.view'), async (req, res) => {
  try {
    const animalIdRaw = typeof req.query['animalId'] === 'string' ? Number(req.query['animalId']) : NaN;
    const baseQuery = db
      .select({
        id: consultations.id,
        clientMutationId: consultations.clientMutationId,
        animalId: consultations.animalId,
        animalName: animals.tagOrName,
        animalCode: animals.animalCode,
        animalSpecies: animals.species,
        attendingUserId: consultations.attendingUserId,
        attendingVetName: consultations.attendingVetName,
        visitDate: consultations.visitDate,
        presentingComplaint: consultations.presentingComplaint,
        symptoms: consultations.symptoms,
        medicalHistory: consultations.medicalHistory,
        clinicalFindings: consultations.clinicalFindings,
        temperatureC: consultations.temperatureC,
        pulseBpm: consultations.pulseBpm,
        respiratoryRateRpm: consultations.respiratoryRateRpm,
        weightKg: consultations.weightKg,
        otherObservations: consultations.otherObservations,
        diagnosis: consultations.diagnosis,
        treatmentPlan: consultations.treatmentPlan,
        followUpDate: consultations.followUpDate,
        followUpRecommendations: consultations.followUpRecommendations,
        doctorNotes: consultations.doctorNotes,
        status: consultations.status,
        signedAt: consultations.signedAt,
        signedByName: consultations.signedByName,
        consultationFeeUgx: consultations.consultationFeeUgx,
        version: consultations.version,
        createdAt: consultations.createdAt,
        updatedAt: consultations.updatedAt,
      })
      .from(consultations)
      .leftJoin(animals, eq(consultations.animalId, animals.id));

    const rows =
      Number.isInteger(animalIdRaw) && animalIdRaw > 0
        ? await baseQuery
            .where(eq(consultations.animalId, animalIdRaw))
            .orderBy(desc(consultations.visitDate), desc(consultations.id))
            .limit(150)
        : await baseQuery
            .orderBy(desc(consultations.visitDate), desc(consultations.id))
            .limit(150);

    const cIds = rows.map((r) => r.id);
    const invLinks =
      cIds.length > 0
        ? await db
            .select({
              id: invoices.id,
              consultationId: invoices.consultationId,
              invoiceNumber: invoices.invoiceNumber,
              status: invoices.status,
              isReversed: invoices.isReversed,
              totalUgx: invoices.totalUgx,
              amountPaidUgx: invoices.amountPaidUgx,
            })
            .from(invoices)
            .where(
              and(
                inArray(invoices.consultationId, cIds),
                eq(invoices.isReversed, false),
                sql`${invoices.status} <> 'void'`,
              ),
            )
        : [];
    const invByConsult = new Map<number, (typeof invLinks)[number]>();
    for (const inv of invLinks) {
      if (inv.consultationId && !invByConsult.has(inv.consultationId)) {
        invByConsult.set(inv.consultationId, inv);
      }
    }

    res.json({
      consultations: rows.map((r) => {
        const linked = invByConsult.get(r.id);
        return {
          ...r,
          invoiceId: linked?.id ?? null,
          invoiceNumber: linked?.invoiceNumber ?? null,
          invoiceStatus: linked?.status ?? null,
          invoiceTotalUgx: linked?.totalUgx ?? null,
          invoicePaidUgx: linked?.amountPaidUgx ?? null,
        };
      }),
    });
  } catch (err) {
    console.error('Failed to load consultations:', err);
    res.status(500).json({ error: 'Unable to load consultations.' });
  }
});

router.post('/clinic/consultations', requireAuth, requirePermission('consultations.manage'), async (req: AuthRequest, res) => {
  const parsed = consultationCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid consultation fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    if (data.clientMutationId) {
      const existing = await db
        .select()
        .from(consultations)
        .where(eq(consultations.clientMutationId, data.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({ consultation: existing[0], duplicate: true });
        return;
      }
    }

    const isSigning = data.status === 'signed' || data.status === 'completed';
    const [created] = await db
      .insert(consultations)
      .values({
        clientMutationId: data.clientMutationId || null,
        animalId: data.animalId,
        attendingUserId: req.appUser?.id ?? null,
        attendingVetName: data.attendingVetName || actorLabel(req),
        visitDate: data.visitDate,
        presentingComplaint: data.presentingComplaint,
        symptoms: data.symptoms || null,
        medicalHistory: data.medicalHistory || null,
        clinicalFindings: data.clinicalFindings || null,
        temperatureC: data.temperatureC || null,
        pulseBpm: data.pulseBpm || null,
        respiratoryRateRpm: data.respiratoryRateRpm || null,
        weightKg:
          data.weightKg !== null && data.weightKg !== undefined && String(data.weightKg) !== ''
            ? String(data.weightKg)
            : null,
        otherObservations: data.otherObservations || null,
        diagnosis: data.diagnosis || null,
        treatmentPlan: data.treatmentPlan || null,
        followUpDate: data.followUpDate || null,
        followUpRecommendations: data.followUpRecommendations || null,
        doctorNotes: data.doctorNotes || null,
        status: data.status,
        signedAt: isSigning ? new Date() : null,
        signedByName: isSigning ? actorLabel(req) : null,
        consultationFeeUgx: String(data.consultationFeeUgx),
        version: 1,
      })
      .returning();

    // Update animal latest weight if recorded
    if (data.weightKg !== null && data.weightKg !== undefined && String(data.weightKg) !== '') {
      await db
        .update(animals)
        .set({ weightKg: String(data.weightKg), updatedAt: new Date() })
        .where(eq(animals.id, data.animalId));
    }

    // Create follow-up visit reminder automatically when follow-up date is supplied
    if (data.followUpDate) {
      await db.insert(followUpVisits).values({
        animalId: data.animalId,
        consultationId: created.id,
        dueDate: data.followUpDate,
        reason: data.followUpRecommendations || `Follow-up after: ${data.presentingComplaint.slice(0, 80)}`,
        status: 'scheduled',
      });
    }

    await recordClinicalAudit({
      entityType: 'consultation',
      entityId: created.id,
      animalId: created.animalId,
      action: isSigning ? 'signed' : 'created',
      newSnapshot: {
        visitDate: created.visitDate,
        attendingVetName: created.attendingVetName,
        presentingComplaint: created.presentingComplaint,
        symptoms: created.symptoms,
        diagnosis: created.diagnosis,
        treatmentPlan: created.treatmentPlan,
        status: created.status,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: isSigning ? 'sign' : 'create',
      entityType: 'consultation',
      entityId: created.id,
      summary: `Recorded ${created.status} consultation for patient #${created.animalId}`,
    });

    res.status(201).json({ consultation: created });
  } catch (err) {
    console.error('Failed to create consultation:', err);
    res.status(500).json({ error: 'Unable to save consultation.' });
  }
});

router.patch('/clinic/consultations/:id', requireAuth, requirePermission('consultations.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid consultation ID.' });
    return;
  }
  const parsed = consultationUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid consultation update', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const { baseVersion, action, amendmentReason, ...fields } = parsed.data;
  try {
    const existingRows = await db
      .select()
      .from(consultations)
      .where(eq(consultations.id, id))
      .limit(1);
    if (existingRows.length === 0) {
      res.status(404).json({ error: 'Consultation not found.' });
      return;
    }
    const existing = existingRows[0];
    if (existing.version !== baseVersion) {
      res.status(409).json({
        error: 'Record was modified by another user. Refresh before saving to avoid overwriting clinical data.',
        currentVersion: existing.version,
      });
      return;
    }
    const hasFieldEdits =
      fields.presentingComplaint !== undefined ||
      fields.symptoms !== undefined ||
      fields.medicalHistory !== undefined ||
      fields.clinicalFindings !== undefined ||
      fields.temperatureC !== undefined ||
      fields.pulseBpm !== undefined ||
      fields.respiratoryRateRpm !== undefined ||
      fields.weightKg !== undefined ||
      fields.otherObservations !== undefined ||
      fields.diagnosis !== undefined ||
      fields.treatmentPlan !== undefined ||
      fields.followUpDate !== undefined ||
      fields.followUpRecommendations !== undefined ||
      fields.doctorNotes !== undefined;

    if (existing.status === 'completed') {
      if (req.appUser?.roleSlug !== 'admin' || !amendmentReason || amendmentReason.trim().length < 4) {
        res.status(403).json({
          error: 'Completed consultations are locked to preserve clinical audit integrity. Only an administrator may record an audited addendum with a reason.',
        });
        return;
      }
    } else if (existing.status === 'signed' && hasFieldEdits && action !== 'complete') {
      if (!amendmentReason || amendmentReason.trim().length < 4) {
        res.status(403).json({
          error: 'Signed consultations cannot be silently overwritten. Provide an addendum reason (minimum 4 characters) to log an audited addendum.',
        });
        return;
      }
    }

    const patch: Record<string, unknown> = {
      updatedAt: new Date(),
      version: baseVersion + 1,
    };
    if (fields.visitDate !== undefined) patch['visitDate'] = fields.visitDate;
    if (fields.attendingVetName !== undefined) patch['attendingVetName'] = fields.attendingVetName || existing.attendingVetName || actorLabel(req);
    if (fields.presentingComplaint !== undefined) patch['presentingComplaint'] = fields.presentingComplaint;
    if (fields.symptoms !== undefined) patch['symptoms'] = fields.symptoms || null;
    if (fields.medicalHistory !== undefined) patch['medicalHistory'] = fields.medicalHistory || null;
    if (fields.clinicalFindings !== undefined) patch['clinicalFindings'] = fields.clinicalFindings || null;
    if (fields.temperatureC !== undefined) patch['temperatureC'] = fields.temperatureC || null;
    if (fields.pulseBpm !== undefined) patch['pulseBpm'] = fields.pulseBpm || null;
    if (fields.respiratoryRateRpm !== undefined) patch['respiratoryRateRpm'] = fields.respiratoryRateRpm || null;
    if (fields.weightKg !== undefined) {
      patch['weightKg'] =
        fields.weightKg !== null && String(fields.weightKg) !== '' ? String(fields.weightKg) : null;
    }
    if (fields.otherObservations !== undefined) patch['otherObservations'] = fields.otherObservations || null;
    if (fields.diagnosis !== undefined) patch['diagnosis'] = fields.diagnosis || null;
    if (fields.treatmentPlan !== undefined) patch['treatmentPlan'] = fields.treatmentPlan || null;
    if (fields.followUpDate !== undefined) patch['followUpDate'] = fields.followUpDate || null;
    if (fields.followUpRecommendations !== undefined) patch['followUpRecommendations'] = fields.followUpRecommendations || null;
    if (fields.doctorNotes !== undefined) patch['doctorNotes'] = fields.doctorNotes || null;
    if (fields.consultationFeeUgx !== undefined) patch['consultationFeeUgx'] = String(fields.consultationFeeUgx);

    if (action === 'sign' || fields.status === 'signed') {
      patch['status'] = 'signed';
      patch['signedAt'] = new Date();
      patch['signedByName'] = actorLabel(req);
    } else if (action === 'complete' || fields.status === 'completed') {
      patch['status'] = 'completed';
      if (!existing.signedAt) {
        patch['signedAt'] = new Date();
        patch['signedByName'] = actorLabel(req);
      }
    }

    const updatedRows = await db
      .update(consultations)
      .set(patch)
      .where(and(eq(consultations.id, id), eq(consultations.version, baseVersion)))
      .returning();

    if (updatedRows.length === 0) {
      res.status(409).json({
        error: 'Record was modified by another user. Refresh before saving to avoid overwriting clinical data.',
      });
      return;
    }

    const auditAction =
      existing.status !== 'draft' && hasFieldEdits
        ? 'addendum'
        : action === 'sign'
          ? 'signed'
          : action === 'complete'
            ? 'completed'
            : action === 'addendum'
              ? 'addendum'
              : 'updated';

    await recordClinicalAudit({
      entityType: 'consultation',
      entityId: id,
      animalId: updatedRows[0].animalId,
      action: auditAction,
      previousSnapshot: {
        presentingComplaint: existing.presentingComplaint,
        symptoms: existing.symptoms,
        clinicalFindings: existing.clinicalFindings,
        diagnosis: existing.diagnosis,
        treatmentPlan: existing.treatmentPlan,
        doctorNotes: existing.doctorNotes,
        status: existing.status,
        version: existing.version,
      },
      newSnapshot: {
        presentingComplaint: updatedRows[0].presentingComplaint,
        symptoms: updatedRows[0].symptoms,
        clinicalFindings: updatedRows[0].clinicalFindings,
        diagnosis: updatedRows[0].diagnosis,
        treatmentPlan: updatedRows[0].treatmentPlan,
        doctorNotes: updatedRows[0].doctorNotes,
        status: updatedRows[0].status,
        version: updatedRows[0].version,
      },
      reason: amendmentReason || null,
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: auditAction,
      entityType: 'consultation',
      entityId: id,
      summary: `${auditAction === 'addendum' ? 'Recorded addendum on' : auditAction === 'signed' ? 'Signed' : auditAction === 'completed' ? 'Completed' : 'Updated'} consultation #${id}${amendmentReason ? `: ${amendmentReason}` : ''}`,
    });

    res.json({ consultation: updatedRows[0] });
  } catch (err) {
    console.error('Failed to update consultation:', err);
    res.status(500).json({ error: 'Unable to update consultation.' });
  }
});

// --- Prescriptions (with Vet-Auth Control, Non-Destructive Amendment Chain & Transactional Dispensing) ---
router.get('/clinic/prescriptions', requireAuth, requirePermission('prescriptions.view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: prescriptions.id,
        clientMutationId: prescriptions.clientMutationId,
        consultationId: prescriptions.consultationId,
        animalId: prescriptions.animalId,
        animalName: animals.tagOrName,
        animalCode: animals.animalCode,
        ownerName: customers.fullName,
        ownerPhone: customers.phone,
        ownerLocation: customers.location,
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
        batchNumber: prescriptions.batchNumber,
        expiryDate: prescriptions.expiryDate,
        withdrawalPeriod: prescriptions.withdrawalPeriod,
        instructions: prescriptions.instructions,
        parentPrescriptionId: prescriptions.parentPrescriptionId,
        amendmentReason: prescriptions.amendmentReason,
        prescriptionDate: prescriptions.prescriptionDate,
        prescribedByUserId: prescriptions.prescribedByUserId,
        prescribedByName: prescriptions.prescribedByName,
        requiresVetAuth: prescriptions.requiresVetAuth,
        authorizedByUserId: prescriptions.authorizedByUserId,
        authorizedByName: prescriptions.authorizedByName,
        authorizedAt: prescriptions.authorizedAt,
        status: prescriptions.status,
        dispensedByName: prescriptions.dispensedByName,
        dispensedAt: prescriptions.dispensedAt,
        version: prescriptions.version,
        createdAt: prescriptions.createdAt,
      })
      .from(prescriptions)
      .leftJoin(animals, eq(prescriptions.animalId, animals.id))
      .leftJoin(customers, eq(animals.customerId, customers.id))
      .leftJoin(products, eq(prescriptions.productId, products.id))
      .orderBy(desc(prescriptions.createdAt), desc(prescriptions.id))
      .limit(200);
    res.json({ prescriptions: rows });
  } catch (err) {
    console.error('Failed to load prescriptions:', err);
    res.status(500).json({ error: 'Unable to load prescriptions.' });
  }
});

router.post('/clinic/prescriptions', requireAuth, requirePermission('prescriptions.manage'), async (req: AuthRequest, res) => {
  const parsed = prescriptionCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid prescription fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    if (data.clientMutationId) {
      const existing = await db
        .select()
        .from(prescriptions)
        .where(eq(prescriptions.clientMutationId, data.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({ prescription: existing[0], duplicate: true });
        return;
      }
    }

    let productRequiresRx = false;
    if (data.productId) {
      const [prod] = await db
        .select({ id: products.id, requiresPrescription: products.requiresPrescription })
        .from(products)
        .where(eq(products.id, data.productId))
        .limit(1);
      productRequiresRx = Boolean(prod?.requiresPrescription);
    }

    const requiresVetAuth = Boolean(data.requiresVetAuth || productRequiresRx);
    const callerCanAuth = canAuthorizeVetPrescription(req.appUser);
    if (requiresVetAuth && !callerCanAuth) {
      res.status(403).json({
        error: 'This medication requires veterinary authorisation. Only a veterinarian or administrator can issue controlled prescriptions.',
      });
      return;
    }

    const [created] = await db
      .insert(prescriptions)
      .values({
        clientMutationId: data.clientMutationId || null,
        consultationId: data.consultationId,
        animalId: data.animalId,
        productId: data.productId || null,
        medicationName: data.medicationName,
        strength: data.strength || null,
        dosage: data.dosage,
        route: data.route || null,
        frequency: data.frequency,
        duration: data.duration,
        quantity: data.quantity,
        withdrawalPeriod: data.withdrawalPeriod || null,
        instructions: data.instructions || null,
        prescriptionDate: data.prescriptionDate || todayIso(),
        prescribedByUserId: req.appUser?.id ?? null,
        prescribedByName: actorLabel(req),
        requiresVetAuth,
        authorizedByUserId: requiresVetAuth && callerCanAuth ? (req.appUser?.id ?? null) : null,
        authorizedByName: requiresVetAuth && callerCanAuth ? actorLabel(req) : null,
        authorizedAt: requiresVetAuth && callerCanAuth ? new Date() : null,
        status: 'pending',
        version: 1,
      })
      .returning();

    await recordClinicalAudit({
      entityType: 'prescription',
      entityId: created.id,
      animalId: created.animalId,
      action: requiresVetAuth ? 'authorized' : 'created',
      newSnapshot: {
        medicationName: created.medicationName,
        dosage: created.dosage,
        frequency: created.frequency,
        duration: created.duration,
        route: created.route,
        quantity: created.quantity,
        prescriptionDate: created.prescriptionDate,
        prescribedByName: created.prescribedByName,
        requiresVetAuth: created.requiresVetAuth,
        authorizedByName: created.authorizedByName,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'issue',
      entityType: 'prescription',
      entityId: created.id,
      summary: `Issued prescription for ${created.medicationName} (Patient #${created.animalId})${requiresVetAuth ? ' [Vet Authorised]' : ''}`,
    });

    res.status(201).json({ prescription: created });
  } catch (err) {
    console.error('Failed to issue prescription:', err);
    res.status(500).json({ error: 'Unable to issue prescription.' });
  }
});

// Explicit veterinary authorisation for a pending controlled prescription
router.post('/clinic/prescriptions/:id/authorize', requireAuth, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid prescription ID.' });
    return;
  }
  if (!canAuthorizeVetPrescription(req.appUser)) {
    res.status(403).json({ error: 'Only a veterinarian or administrator can authorise controlled prescriptions.' });
    return;
  }
  try {
    const [existing] = await db.select().from(prescriptions).where(eq(prescriptions.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Prescription not found.' });
      return;
    }
    if (existing.status !== 'pending') {
      res.status(409).json({ error: `Cannot authorise a prescription with status "${existing.status}".` });
      return;
    }
    const [updated] = await db
      .update(prescriptions)
      .set({
        requiresVetAuth: true,
        authorizedByUserId: req.appUser?.id ?? null,
        authorizedByName: actorLabel(req),
        authorizedAt: new Date(),
        version: existing.version + 1,
      })
      .where(eq(prescriptions.id, id))
      .returning();

    await recordClinicalAudit({
      entityType: 'prescription',
      entityId: id,
      animalId: updated.animalId,
      action: 'authorized',
      previousSnapshot: {
        requiresVetAuth: existing.requiresVetAuth,
        authorizedByName: existing.authorizedByName,
        authorizedAt: existing.authorizedAt,
      },
      newSnapshot: {
        requiresVetAuth: true,
        authorizedByName: updated.authorizedByName,
        authorizedAt: updated.authorizedAt,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'authorize',
      entityType: 'prescription',
      entityId: id,
      summary: `Authorised controlled prescription #${id} (${updated.medicationName})`,
    });

    res.json({ prescription: updated });
  } catch (err) {
    console.error('Failed to authorise prescription:', err);
    res.status(500).json({ error: 'Unable to authorise prescription.' });
  }
});

// Non-destructive prescription amendment: marks old row 'amended', inserts new chained row
router.post('/clinic/prescriptions/:id/amend', requireAuth, requirePermission('prescriptions.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid prescription ID.' });
    return;
  }
  const parsed = prescriptionAmendSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid amendment details', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    const result = await db.transaction(async (tx) => {
      const origRows = await tx
        .select()
        .from(prescriptions)
        .where(eq(prescriptions.id, id))
        .limit(1);
      if (origRows.length === 0) {
        return { error: 'Prescription not found.', status: 404 as const };
      }
      const orig = origRows[0];
      if (orig.status === 'amended') {
        return { error: 'This prescription has already been amended. Amend the latest version instead.', status: 409 as const };
      }

      const targetProductId = data.productId ?? orig.productId ?? null;
      let productRequiresRx = false;
      if (targetProductId) {
        const [prod] = await tx
          .select({ requiresPrescription: products.requiresPrescription })
          .from(products)
          .where(eq(products.id, targetProductId))
          .limit(1);
        productRequiresRx = Boolean(prod?.requiresPrescription);
      }

      const requiresVetAuth = Boolean(orig.requiresVetAuth || productRequiresRx);
      const callerCanAuth = canAuthorizeVetPrescription(req.appUser);
      if (requiresVetAuth && !callerCanAuth) {
        return {
          error: 'Only a veterinarian or administrator can amend a controlled prescription.',
          status: 403 as const,
        };
      }

      // Mark original non-destructively as amended
      await tx
        .update(prescriptions)
        .set({ status: 'amended', version: orig.version + 1 })
        .where(eq(prescriptions.id, id));

      // Create new linked prescription preserving original untouched
      const [amended] = await tx
        .insert(prescriptions)
        .values({
          consultationId: orig.consultationId,
          animalId: orig.animalId,
          productId: targetProductId,
          medicationName: data.medicationName,
          strength: data.strength || null,
          dosage: data.dosage,
          route: data.route || null,
          frequency: data.frequency,
          duration: data.duration,
          quantity: data.quantity,
          withdrawalPeriod: data.withdrawalPeriod || null,
          instructions: data.instructions || null,
          parentPrescriptionId: orig.id,
          amendmentReason: data.amendmentReason,
          prescriptionDate: todayIso(),
          prescribedByUserId: req.appUser?.id ?? null,
          prescribedByName: actorLabel(req),
          requiresVetAuth,
          authorizedByUserId: requiresVetAuth && callerCanAuth ? (req.appUser?.id ?? null) : null,
          authorizedByName: requiresVetAuth && callerCanAuth ? actorLabel(req) : null,
          authorizedAt: requiresVetAuth && callerCanAuth ? new Date() : null,
          status: 'pending',
          version: 1,
        })
        .returning();

      await recordClinicalAudit({
        executor: tx,
        entityType: 'prescription',
        entityId: amended.id,
        animalId: amended.animalId,
        action: 'amended',
        previousSnapshot: {
          id: orig.id,
          medicationName: orig.medicationName,
          dosage: orig.dosage,
          frequency: orig.frequency,
          duration: orig.duration,
          quantity: orig.quantity,
          status: orig.status,
        },
        newSnapshot: {
          id: amended.id,
          parentPrescriptionId: orig.id,
          medicationName: amended.medicationName,
          dosage: amended.dosage,
          frequency: amended.frequency,
          duration: amended.duration,
          quantity: amended.quantity,
          requiresVetAuth: amended.requiresVetAuth,
          authorizedByName: amended.authorizedByName,
        },
        reason: data.amendmentReason,
        user: req.appUser,
      });

      return { amended, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'amend',
      entityType: 'prescription',
      entityId: result.amended.id,
      summary: `Amended Rx #${id} → #${result.amended.id}: ${data.amendmentReason}`,
    });

    res.status(201).json({ prescription: result.amended });
  } catch (err) {
    console.error('Failed to amend prescription:', err);
    res.status(500).json({ error: 'Unable to amend prescription.' });
  }
});

router.post('/clinic/prescriptions/:id/dispense', requireAuth, requirePermission(['prescriptions.manage', 'pharmacy.manage']), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid prescription ID.' });
    return;
  }
  try {
    const result = await db.transaction(async (tx) => {
      const rxRows = await tx
        .select()
        .from(prescriptions)
        .where(eq(prescriptions.id, id))
        .for('update')
        .limit(1);
      if (rxRows.length === 0) {
        return { error: 'Prescription not found.', status: 404 as const };
      }
      const rx = rxRows[0];
      if (rx.status !== 'pending') {
        return { error: `Prescription cannot be dispensed because its status is ${rx.status}.`, status: 409 as const };
      }

      if (rx.requiresVetAuth && !rx.authorizedAt) {
        return {
          error: 'Blocked: This controlled medication requires veterinary authorisation before it can be dispensed.',
          status: 409 as const,
        };
      }

      if (rx.productId) {
        const [prodCheck] = await tx
          .select()
          .from(products)
          .where(eq(products.id, rx.productId))
          .for('update')
          .limit(1);
        if (prodCheck?.requiresPrescription && !rx.authorizedAt) {
          return {
            error: `Blocked: ${prodCheck.name} requires veterinary authorisation before dispensing.`,
            status: 409 as const,
          };
        }
        if (prodCheck?.expiryDate && prodCheck.expiryDate < todayIso()) {
          return {
            error: `Blocked: ${prodCheck.name} expired on ${prodCheck.expiryDate} and cannot be dispensed.`,
            status: 409 as const,
          };
        }

        const updatedProd = await tx
          .update(products)
          .set({
            stockQty: sql`${products.stockQty} - ${rx.quantity}`,
            updatedAt: new Date(),
          })
          .where(and(eq(products.id, rx.productId), gte(products.stockQty, rx.quantity)))
          .returning();

        if (updatedProd.length === 0) {
          return {
            error: 'Insufficient pharmacy stock to dispense this prescription quantity.',
            status: 409 as const,
          };
        }

        await tx.insert(stockTransactions).values({
          productId: rx.productId,
          transactionType: 'dispensed',
          quantityChange: -rx.quantity,
          balanceAfter: updatedProd[0].stockQty,
          unitCostUgx: prodCheck?.costPriceUgx ?? null,
          reason: 'Prescription dispensed',
          reference: `RX-${rx.id}`,
          notes: `Dispensed for patient #${rx.animalId} by ${actorLabel(req)}`,
          recordedByUserId: req.appUser?.id ?? null,
        });
      }

      const [updatedRx] = await tx
        .update(prescriptions)
        .set({
          status: 'dispensed',
          dispensedQty: rx.quantity,
          dispensedByUserId: req.appUser?.id ?? null,
          dispensedByName: actorLabel(req),
          dispensedAt: new Date(),
          version: rx.version + 1,
        })
        .where(eq(prescriptions.id, id))
        .returning();

      await recordClinicalAudit({
        executor: tx,
        entityType: 'prescription',
        entityId: id,
        animalId: updatedRx.animalId,
        action: 'dispensed',
        previousSnapshot: { status: rx.status, dispensedQty: rx.dispensedQty },
        newSnapshot: {
          status: updatedRx.status,
          dispensedQty: updatedRx.dispensedQty,
          dispensedByName: updatedRx.dispensedByName,
          medicationName: updatedRx.medicationName,
        },
        user: req.appUser,
      });

      return { prescription: updatedRx, status: 200 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'dispense',
      entityType: 'prescription',
      entityId: id,
      summary: `Dispensed Rx #${id} (${result.prescription.medicationName})`,
    });

    res.json({ prescription: result.prescription });
  } catch (err) {
    console.error('Failed to dispense prescription:', err);
    res.status(500).json({ error: 'Unable to dispense prescription.' });
  }
});

// --- Vaccinations, Dewormings & Reminders ---
router.get('/clinic/vaccinations', requireAuth, requirePermission('vaccinations.view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: vaccinations.id,
        clientMutationId: vaccinations.clientMutationId,
        animalId: vaccinations.animalId,
        animalName: animals.tagOrName,
        animalCode: animals.animalCode,
        animalSpecies: animals.species,
        ownerName: customers.fullName,
        ownerPhone: customers.phone,
        productId: vaccinations.productId,
        vaccineName: vaccinations.vaccineName,
        batchNumber: vaccinations.batchNumber,
        dateAdministered: vaccinations.dateAdministered,
        nextDueDate: vaccinations.nextDueDate,
        administeredByUserId: vaccinations.administeredByUserId,
        administeredByName: vaccinations.administeredByName,
        notes: vaccinations.notes,
        createdAt: vaccinations.createdAt,
      })
      .from(vaccinations)
      .leftJoin(animals, eq(vaccinations.animalId, animals.id))
      .leftJoin(customers, eq(animals.customerId, customers.id))
      .orderBy(desc(vaccinations.dateAdministered), desc(vaccinations.id))
      .limit(200);
    res.json({ vaccinations: rows });
  } catch (err) {
    console.error('Failed to list vaccinations:', err);
    res.status(500).json({ error: 'Unable to load vaccinations.' });
  }
});

router.post('/clinic/vaccinations', requireAuth, requirePermission('vaccinations.manage'), async (req: AuthRequest, res) => {
  const parsed = vaccinationCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid vaccination fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    if (data.clientMutationId) {
      const existing = await db
        .select()
        .from(vaccinations)
        .where(eq(vaccinations.clientMutationId, data.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({ vaccination: existing[0], duplicate: true });
        return;
      }
    }
    const [created] = await db
      .insert(vaccinations)
      .values({
        clientMutationId: data.clientMutationId || null,
        animalId: data.animalId,
        productId: data.productId || null,
        vaccineName: data.vaccineName,
        batchNumber: data.batchNumber || null,
        dateAdministered: data.dateAdministered,
        nextDueDate: data.nextDueDate || null,
        administeredByUserId: req.appUser?.id ?? null,
        administeredByName: data.administeredByName || actorLabel(req),
        notes: data.notes || null,
      })
      .returning();

    await recordClinicalAudit({
      entityType: 'vaccination',
      entityId: created.id,
      animalId: created.animalId,
      action: 'created',
      newSnapshot: {
        vaccineName: created.vaccineName,
        batchNumber: created.batchNumber,
        dateAdministered: created.dateAdministered,
        nextDueDate: created.nextDueDate,
        administeredByName: created.administeredByName,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'vaccinate',
      entityType: 'vaccination',
      entityId: created.id,
      summary: `Logged ${created.vaccineName} for patient #${created.animalId}`,
    });

    if (created.nextDueDate) {
      const [animalRow] = await db
        .select({ customerId: animals.customerId, tagOrName: animals.tagOrName })
        .from(animals)
        .where(eq(animals.id, created.animalId))
        .limit(1);
      if (animalRow?.customerId) {
        safeCreateNotification({
          dedupeKey: `cust:${animalRow.customerId}:vax:${created.id}:${created.nextDueDate}`,
          recipientType: 'customer',
          recipientCustomerId: animalRow.customerId,
          category: 'vaccination_reminder',
          severity: 'info',
          title: `Next Vaccination Due — ${animalRow.tagOrName}`,
          body: `${animalRow.tagOrName} received ${created.vaccineName}. Next booster is due on ${created.nextDueDate}.`,
          isConfidentialClinical: true,
          entityType: 'vaccination',
          entityId: created.id,
          actionModule: 'animals',
          requestedChannels: ['email', 'sms', 'whatsapp'],
        });
      }
    }
    res.status(201).json({ vaccination: created });
  } catch (err) {
    console.error('Failed to record vaccination:', err);
    res.status(500).json({ error: 'Unable to record vaccination.' });
  }
});

router.get('/clinic/dewormings', requireAuth, requirePermission('vaccinations.view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: dewormings.id,
        clientMutationId: dewormings.clientMutationId,
        animalId: dewormings.animalId,
        animalName: animals.tagOrName,
        animalCode: animals.animalCode,
        animalSpecies: animals.species,
        ownerPhone: customers.phone,
        productId: dewormings.productId,
        productName: dewormings.productName,
        batchNumber: dewormings.batchNumber,
        dateAdministered: dewormings.dateAdministered,
        nextDueDate: dewormings.nextDueDate,
        administeredByUserId: dewormings.administeredByUserId,
        administeredByName: dewormings.administeredByName,
        notes: dewormings.notes,
        createdAt: dewormings.createdAt,
      })
      .from(dewormings)
      .leftJoin(animals, eq(dewormings.animalId, animals.id))
      .leftJoin(customers, eq(animals.customerId, customers.id))
      .orderBy(desc(dewormings.dateAdministered), desc(dewormings.id))
      .limit(200);
    res.json({ dewormings: rows });
  } catch (err) {
    console.error('Failed to list dewormings:', err);
    res.status(500).json({ error: 'Unable to load deworming records.' });
  }
});

router.post('/clinic/dewormings', requireAuth, requirePermission('vaccinations.manage'), async (req: AuthRequest, res) => {
  const parsed = dewormingCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid deworming fields', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    if (data.clientMutationId) {
      const existing = await db
        .select()
        .from(dewormings)
        .where(eq(dewormings.clientMutationId, data.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({ deworming: existing[0], duplicate: true });
        return;
      }
    }
    const [created] = await db
      .insert(dewormings)
      .values({
        clientMutationId: data.clientMutationId || null,
        animalId: data.animalId,
        productId: data.productId || null,
        productName: data.productName,
        batchNumber: data.batchNumber || null,
        dateAdministered: data.dateAdministered,
        nextDueDate: data.nextDueDate || null,
        administeredByUserId: req.appUser?.id ?? null,
        administeredByName: data.administeredByName || actorLabel(req),
        notes: data.notes || null,
      })
      .returning();

    await recordClinicalAudit({
      entityType: 'deworming',
      entityId: created.id,
      animalId: created.animalId,
      action: 'created',
      newSnapshot: {
        productName: created.productName,
        batchNumber: created.batchNumber,
        dateAdministered: created.dateAdministered,
        nextDueDate: created.nextDueDate,
        administeredByName: created.administeredByName,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'deworm',
      entityType: 'deworming',
      entityId: created.id,
      summary: `Logged deworming (${created.productName}) for patient #${created.animalId}`,
    });

    if (created.nextDueDate) {
      const [animalRow] = await db
        .select({ customerId: animals.customerId, tagOrName: animals.tagOrName })
        .from(animals)
        .where(eq(animals.id, created.animalId))
        .limit(1);
      if (animalRow?.customerId) {
        safeCreateNotification({
          dedupeKey: `cust:${animalRow.customerId}:deworm:${created.id}:${created.nextDueDate}`,
          recipientType: 'customer',
          recipientCustomerId: animalRow.customerId,
          category: 'deworming_reminder',
          severity: 'info',
          title: `Next Deworming Due — ${animalRow.tagOrName}`,
          body: `${animalRow.tagOrName} received ${created.productName}. Next dose is due on ${created.nextDueDate}.`,
          isConfidentialClinical: true,
          entityType: 'deworming',
          entityId: created.id,
          actionModule: 'animals',
          requestedChannels: ['email', 'sms', 'whatsapp'],
        });
      }
    }
    res.status(201).json({ deworming: created });
  } catch (err) {
    console.error('Failed to record deworming:', err);
    res.status(500).json({ error: 'Unable to record deworming.' });
  }
});

router.get('/clinic/reminders', requireAuth, requirePermission('vaccinations.view'), async (_req, res) => {
  try {
    const horizon = addDays(clinicToday(), 30);
    const [vaxDue, dewormDue] = await Promise.all([
      db
        .select({
          id: vaccinations.id,
          animalId: vaccinations.animalId,
          animalName: animals.tagOrName,
          ownerPhone: customers.phone,
          itemName: vaccinations.vaccineName,
          nextDueDate: vaccinations.nextDueDate,
        })
        .from(vaccinations)
        .leftJoin(animals, eq(vaccinations.animalId, animals.id))
        .leftJoin(customers, eq(animals.customerId, customers.id))
        .where(and(isNotNull(vaccinations.nextDueDate), lte(vaccinations.nextDueDate, horizon), isLatestVaccination))
        .orderBy(asc(vaccinations.nextDueDate))
        .limit(50),
      db
        .select({
          id: dewormings.id,
          animalId: dewormings.animalId,
          animalName: animals.tagOrName,
          ownerPhone: customers.phone,
          itemName: dewormings.productName,
          nextDueDate: dewormings.nextDueDate,
        })
        .from(dewormings)
        .leftJoin(animals, eq(dewormings.animalId, animals.id))
        .leftJoin(customers, eq(animals.customerId, customers.id))
        .where(and(isNotNull(dewormings.nextDueDate), lte(dewormings.nextDueDate, horizon), isLatestDeworming))
        .orderBy(asc(dewormings.nextDueDate))
        .limit(50),
    ]);
    res.json({ vaccinationReminders: vaxDue, dewormingReminders: dewormDue });
  } catch (err) {
    console.error('Failed to load reminders:', err);
    res.status(500).json({ error: 'Unable to load reminders.' });
  }
});

// --- Laboratory ---
router.get('/clinic/laboratory', requireAuth, requirePermission('laboratory.view'), async (_req, res) => {
  try {
    const rows = await db
      .select()
      .from(labOrders)
      .orderBy(desc(labOrders.createdAt))
      .limit(200);
    res.json({ orders: rows });
  } catch (err) {
    console.error('Failed to load laboratory orders:', err);
    res.status(500).json({ error: 'Unable to load laboratory orders.' });
  }
});

router.post('/clinic/laboratory', requireAuth, requirePermission(['laboratory.manage', 'consultations.manage']), async (req: AuthRequest, res) => {
  const parsed = labOrderCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid lab request', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    const [created] = await db
      .insert(labOrders)
      .values({
        animalId: data.animalId || null,
        consultationId: data.consultationId || null,
        patientName: data.patientName,
        category: data.category,
        testType: data.testType,
        sampleType: data.sampleType,
        status: data.resultSummary ? 'completed' : 'requested',
        resultSummary: data.resultSummary || null,
        attachmentUrl: safeFileUrl(data.attachmentUrl),
        orderedByUserId: req.appUser?.id ?? null,
        orderedDate: data.orderedDate || todayIso(),
        completedDate: data.resultSummary ? todayIso() : null,
      })
      .returning();

    await recordClinicalAudit({
      entityType: 'lab_order',
      entityId: created.id,
      animalId: created.animalId,
      action: 'created',
      newSnapshot: {
        testType: created.testType,
        sampleType: created.sampleType,
        status: created.status,
        resultSummary: created.resultSummary,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create',
      entityType: 'lab_order',
      entityId: created.id,
      summary: `Requested lab test ${created.testType} for ${created.patientName}`,
    });

    res.status(201).json({ order: created });
  } catch (err) {
    console.error('Failed to create lab order:', err);
    res.status(500).json({ error: 'Unable to create laboratory request.' });
  }
});

router.patch('/clinic/laboratory/:id', requireAuth, requirePermission('laboratory.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid lab order ID.' });
    return;
  }
  const parsed = labOrderUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid lab update.' });
    return;
  }
  try {
    const [existingLab] = await db.select().from(labOrders).where(eq(labOrders.id, id)).limit(1);
    if (!existingLab) {
      res.status(404).json({ error: 'Laboratory order not found.' });
      return;
    }

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (parsed.data.status !== undefined) patch['status'] = parsed.data.status;
    if (parsed.data.category !== undefined) patch['category'] = parsed.data.category;
    if (parsed.data.resultSummary !== undefined) patch['resultSummary'] = parsed.data.resultSummary || null;
    if (parsed.data.attachmentUrl !== undefined) patch['attachmentUrl'] = safeFileUrl(parsed.data.attachmentUrl);
    if (parsed.data.completedDate !== undefined) patch['completedDate'] = parsed.data.completedDate || null;
    if (parsed.data.status === 'completed' && !parsed.data.completedDate) {
      patch['completedDate'] = todayIso();
    }
    if (parsed.data.verify || parsed.data.status === 'verified') {
      patch['status'] = 'verified';
      patch['verifiedByUserId'] = req.appUser?.id ?? null;
      patch['verifiedByName'] = actorLabel(req);
      patch['verifiedAt'] = new Date();
      patch['completedDate'] = parsed.data.completedDate || todayIso();
    }

    const [updated] = await db
      .update(labOrders)
      .set(patch)
      .where(eq(labOrders.id, id))
      .returning();
    if (!updated) {
      res.status(404).json({ error: 'Laboratory order not found.' });
      return;
    }

    await recordClinicalAudit({
      entityType: 'lab_order',
      entityId: id,
      animalId: updated.animalId,
      action: parsed.data.verify || parsed.data.status === 'verified' ? 'verified' : 'updated',
      previousSnapshot: { status: existingLab.status, resultSummary: existingLab.resultSummary },
      newSnapshot: {
        status: updated.status,
        resultSummary: updated.resultSummary,
        verifiedByName: updated.verifiedByName,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: parsed.data.verify ? 'verify' : 'update',
      entityType: 'lab_order',
      entityId: id,
      summary: `${parsed.data.verify ? 'Verified' : 'Updated'} lab order #${id} (${updated.testType})`,
    });

    res.json({ order: updated });
  } catch (err) {
    console.error('Failed to update lab order:', err);
    res.status(500).json({ error: 'Unable to update laboratory order.' });
  }
});

// --- Surgery ---
router.get('/clinic/surgeries', requireAuth, requirePermission('consultations.view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: surgeries.id,
        clientMutationId: surgeries.clientMutationId,
        animalId: surgeries.animalId,
        animalName: animals.tagOrName,
        animalCode: animals.animalCode,
        consultationId: surgeries.consultationId,
        procedureName: surgeries.procedureName,
        surgeryDate: surgeries.surgeryDate,
        surgeonName: surgeries.surgeonName,
        anaesthesiaNotes: surgeries.anaesthesiaNotes,
        preOpNotes: surgeries.preOpNotes,
        postOpNotes: surgeries.postOpNotes,
        outcome: surgeries.outcome,
        status: surgeries.status,
        version: surgeries.version,
        createdAt: surgeries.createdAt,
        updatedAt: surgeries.updatedAt,
      })
      .from(surgeries)
      .leftJoin(animals, eq(surgeries.animalId, animals.id))
      .orderBy(desc(surgeries.surgeryDate), desc(surgeries.id))
      .limit(150);
    res.json({ surgeries: rows });
  } catch (err) {
    console.error('Failed to list surgeries:', err);
    res.status(500).json({ error: 'Unable to load surgery records.' });
  }
});

router.post('/clinic/surgeries', requireAuth, requirePermission('consultations.manage'), async (req: AuthRequest, res) => {
  const parsed = surgeryCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid surgery record', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const data = parsed.data;
  try {
    const [created] = await db
      .insert(surgeries)
      .values({
        clientMutationId: data.clientMutationId || null,
        animalId: data.animalId,
        consultationId: data.consultationId || null,
        procedureName: data.procedureName,
        surgeryDate: data.surgeryDate,
        surgeonName: data.surgeonName,
        anaesthesiaNotes: data.anaesthesiaNotes || null,
        preOpNotes: data.preOpNotes || null,
        postOpNotes: data.postOpNotes || null,
        outcome: data.outcome || null,
        status: data.status,
        version: 1,
      })
      .returning();

    await recordClinicalAudit({
      entityType: 'surgery',
      entityId: created.id,
      animalId: created.animalId,
      action: 'created',
      newSnapshot: {
        procedureName: created.procedureName,
        surgeryDate: created.surgeryDate,
        surgeonName: created.surgeonName,
        status: created.status,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'create',
      entityType: 'surgery',
      entityId: created.id,
      summary: `Recorded surgery: ${created.procedureName} (Patient #${created.animalId})`,
    });

    res.status(201).json({ surgery: created });
  } catch (err) {
    console.error('Failed to create surgery record:', err);
    res.status(500).json({ error: 'Unable to record surgery.' });
  }
});

router.patch('/clinic/surgeries/:id', requireAuth, requirePermission('consultations.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid surgery ID.' });
    return;
  }
  const parsed = surgeryUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid surgery update.' });
    return;
  }
  const { baseVersion, ...fields } = parsed.data;
  try {
    const [existingSurg] = await db.select().from(surgeries).where(eq(surgeries.id, id)).limit(1);
    if (!existingSurg) {
      res.status(404).json({ error: 'Surgery record not found.' });
      return;
    }

    const updatedRows = await db
      .update(surgeries)
      .set({ ...fields, version: baseVersion + 1, updatedAt: new Date() })
      .where(and(eq(surgeries.id, id), eq(surgeries.version, baseVersion)))
      .returning();
    if (updatedRows.length === 0) {
      const current = await db.select({ version: surgeries.version }).from(surgeries).where(eq(surgeries.id, id)).limit(1);
      if (current.length === 0) {
        res.status(404).json({ error: 'Surgery record not found.' });
        return;
      }
      res.status(409).json({
        error: 'Record was modified by another user. Refresh before saving to avoid overwriting clinical data.',
        currentVersion: current[0].version,
      });
      return;
    }

    await recordClinicalAudit({
      entityType: 'surgery',
      entityId: id,
      animalId: updatedRows[0].animalId,
      action: 'updated',
      previousSnapshot: { status: existingSurg.status, outcome: existingSurg.outcome, postOpNotes: existingSurg.postOpNotes },
      newSnapshot: { status: updatedRows[0].status, outcome: updatedRows[0].outcome, postOpNotes: updatedRows[0].postOpNotes },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'update',
      entityType: 'surgery',
      entityId: id,
      summary: `Updated surgery #${id} (${updatedRows[0].procedureName})`,
    });

    res.json({ surgery: updatedRows[0] });
  } catch (err) {
    console.error('Failed to update surgery:', err);
    res.status(500).json({ error: 'Unable to update surgery record.' });
  }
});

// --- Hospitalisation ---
router.get('/clinic/hospitalisations', requireAuth, requirePermission('patients.view'), async (_req, res) => {
  try {
    const rows = await db
      .select({
        id: hospitalisations.id,
        animalId: hospitalisations.animalId,
        animalName: animals.tagOrName,
        animalCode: animals.animalCode,
        admissionDate: hospitalisations.admissionDate,
        wardOrCage: hospitalisations.wardOrCage,
        reason: hospitalisations.reason,
        status: hospitalisations.status,
        monitoringNotes: hospitalisations.monitoringNotes,
        treatmentSummary: hospitalisations.treatmentSummary,
        dischargeDate: hospitalisations.dischargeDate,
        dischargeInstructions: hospitalisations.dischargeInstructions,
        admittedByName: hospitalisations.admittedByName,
        dischargedByName: hospitalisations.dischargedByName,
        version: hospitalisations.version,
        createdAt: hospitalisations.createdAt,
        updatedAt: hospitalisations.updatedAt,
      })
      .from(hospitalisations)
      .leftJoin(animals, eq(hospitalisations.animalId, animals.id))
      .orderBy(desc(hospitalisations.admissionDate), desc(hospitalisations.id))
      .limit(150);
    res.json({ hospitalisations: rows });
  } catch (err) {
    console.error('Failed to load hospitalisations:', err);
    res.status(500).json({ error: 'Unable to load hospitalisation records.' });
  }
});

router.post('/clinic/hospitalisations', requireAuth, requirePermission('patients.manage'), async (req: AuthRequest, res) => {
  const parsed = hospitalisationCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid admission details', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const [created] = await db
      .insert(hospitalisations)
      .values({
        animalId: parsed.data.animalId,
        admissionDate: parsed.data.admissionDate,
        wardOrCage: parsed.data.wardOrCage,
        reason: parsed.data.reason,
        monitoringNotes: parsed.data.monitoringNotes || null,
        treatmentSummary: parsed.data.treatmentSummary || null,
        status: 'admitted',
        admittedByName: actorLabel(req),
        version: 1,
      })
      .returning();

    await recordClinicalAudit({
      entityType: 'hospitalisation',
      entityId: created.id,
      animalId: created.animalId,
      action: 'created',
      newSnapshot: {
        wardOrCage: created.wardOrCage,
        reason: created.reason,
        admissionDate: created.admissionDate,
        status: created.status,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: 'admit',
      entityType: 'hospitalisation',
      entityId: created.id,
      summary: `Admitted patient #${created.animalId} to ${created.wardOrCage}`,
    });

    res.status(201).json({ hospitalisation: created });
  } catch (err) {
    console.error('Failed to admit patient:', err);
    res.status(500).json({ error: 'Unable to admit patient.' });
  }
});

router.patch('/clinic/hospitalisations/:id', requireAuth, requirePermission('patients.manage'), async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid hospitalisation ID.' });
    return;
  }
  const parsed = hospitalisationUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid update payload.' });
    return;
  }
  const { baseVersion, ...fields } = parsed.data;
  try {
    const [existingHosp] = await db.select().from(hospitalisations).where(eq(hospitalisations.id, id)).limit(1);
    if (!existingHosp) {
      res.status(404).json({ error: 'Hospitalisation record not found.' });
      return;
    }

    const patch: Record<string, unknown> = {
      updatedAt: new Date(),
      version: baseVersion + 1,
    };
    if (fields.wardOrCage !== undefined) patch['wardOrCage'] = fields.wardOrCage;
    if (fields.monitoringNotes !== undefined) patch['monitoringNotes'] = fields.monitoringNotes || null;
    if (fields.treatmentSummary !== undefined) patch['treatmentSummary'] = fields.treatmentSummary || null;
    if (fields.dischargeInstructions !== undefined) patch['dischargeInstructions'] = fields.dischargeInstructions || null;
    if (fields.status === 'discharged') {
      patch['status'] = 'discharged';
      patch['dischargeDate'] = fields.dischargeDate || todayIso();
      patch['dischargedByName'] = actorLabel(req);
    }

    const updatedRows = await db
      .update(hospitalisations)
      .set(patch)
      .where(and(eq(hospitalisations.id, id), eq(hospitalisations.version, baseVersion)))
      .returning();
    if (updatedRows.length === 0) {
      const current = await db
        .select({ version: hospitalisations.version })
        .from(hospitalisations)
        .where(eq(hospitalisations.id, id))
        .limit(1);
      if (current.length === 0) {
        res.status(404).json({ error: 'Hospitalisation record not found.' });
        return;
      }
      res.status(409).json({
        error: 'Record was modified by another user. Refresh before saving to avoid overwriting clinical data.',
        currentVersion: current[0].version,
      });
      return;
    }

    await recordClinicalAudit({
      entityType: 'hospitalisation',
      entityId: id,
      animalId: updatedRows[0].animalId,
      action: fields.status === 'discharged' ? 'discharged' : 'updated',
      previousSnapshot: {
        status: existingHosp.status,
        monitoringNotes: existingHosp.monitoringNotes,
        treatmentSummary: existingHosp.treatmentSummary,
      },
      newSnapshot: {
        status: updatedRows[0].status,
        monitoringNotes: updatedRows[0].monitoringNotes,
        treatmentSummary: updatedRows[0].treatmentSummary,
        dischargeDate: updatedRows[0].dischargeDate,
      },
      user: req.appUser,
    });

    await logStaffActivity({
      userId: req.appUser?.id,
      actorName: actorLabel(req),
      action: fields.status === 'discharged' ? 'discharge' : 'update',
      entityType: 'hospitalisation',
      entityId: id,
      summary: `${fields.status === 'discharged' ? 'Discharged' : 'Updated'} hospitalisation #${id} (Patient #${updatedRows[0].animalId})`,
    });

    res.json({ hospitalisation: updatedRows[0] });
  } catch (err) {
    console.error('Failed to update hospitalisation:', err);
    res.status(500).json({ error: 'Unable to update hospitalisation record.' });
  }
});

export default router;
