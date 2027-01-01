/**
 * @fileoverview API routes: authenticated Customer Portal endpoints.
 *
 * Security invariant (CRITICAL — do not weaken):
 * Every endpoint resolves ownership EXCLUSIVELY through `resolveOwnCustomer(req.appUser)`
 * using `customers.user_id = users.id`. Never match customer records by email or phone
 * strings, which would risk cross-account exposure of private clinical or billing records.
 *
 * Features: profile management, dashboard summary, animal photo uploads, animal registry
 * & QR-coded digital health passport, appointments (with 2-hour cancellation window),
 * service requests, read-only invoices/payments, and reminders/notifications.
 */
import { recordClinicalAudit } from './clinical.ts';
import { UPLOADS_DIR } from '../server/config.ts';
import { clinicToday } from '../lib/clinic-date.ts';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import express from 'express';
import QRCode from 'qrcode';
import { and, desc, eq, inArray, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { safeCreateNotification } from '../lib/notifications.ts';
import { claimSlot } from '../services/booking-slots.ts';
import {
  animals,
  appointments,
  consultations,
  customerApprovalHistory,
  customers,
  dewormings,
  followUpVisits,
  invoiceItems,
  invoices,
  payments,
  prescriptions,
  serviceRequests,
  users,
  vaccinations,
} from '../db/schema.ts';
import { requireAuth, type AuthRequest, type AuthUserRecord } from '../middleware/auth.ts';
import { generateAnimalCode } from './clinical.ts';
import { hasValidFileSignature } from '../lib/upload-security.ts';
import { normalizePhone } from './customer-approval.ts';
import { APPOINTMENT_TIME_SLOTS, type CustomerNotificationItem } from '../types/domain.ts';

const router = express.Router();


const VALID_TIME_SLOTS = new Set<string>(APPOINTMENT_TIME_SLOTS.map((s) => s.value));
const CANCELLATION_WINDOW_HOURS = 2;

function todayIso(): string {
  return clinicToday();
}

function addDaysIso(baseDate: string, days: number): string {
  const d = new Date(`${baseDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function parseId(raw: string | string[] | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function safeMediaUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/uploads/')) {
    return `/uploads/${path.basename(trimmed)}`;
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

function makeRef(prefix: string, dateStr?: string): string {
  const compactDate = (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : todayIso()).replace(/-/g, '');
  return `${prefix}-${compactDate}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

/**
 * Strict owner resolver: binds exclusively via authenticated users.id -> customers.userId.
 * Never links by unverified email or phone strings to prevent cross-account data exposure.
 * New non-staff self-registered accounts always begin in `pending_approval`.
 */
async function resolveOwnCustomer(appUser: AuthUserRecord) {
  const existing = await db
    .select()
    .from(customers)
    .where(eq(customers.userId, appUser.id))
    .limit(1);

  if (existing.length > 0) {
    return existing[0];
  }

  const initialStatus = appUser.isStaff ? 'approved' : 'pending_approval';
  const source = appUser.isStaff ? 'staff' : 'google_self_registered';
  const phoneNorm = appUser.phone ? normalizePhone(appUser.phone) : '';

  const [created] = await db
    .insert(customers)
    .values({
      userId: appUser.id,
      fullName: appUser.fullName?.trim() || (appUser.email && !appUser.email.endsWith('@phone.hopevet.local') ? appUser.email.split('@')[0] : 'Customer'),
      phone: appUser.phone?.trim() || '',
      phoneNormalized: phoneNorm || null,
      email: appUser.email && !appUser.email.endsWith('@phone.hopevet.local') ? appUser.email : null,
      location: '',
      customerType: 'individual',
      approvalStatus: initialStatus,
      registrationSource: source,
    })
    .onConflictDoNothing()
    .returning();

  // Two requests can arrive together on first sign-in; the unique index keeps one record.
  if (!created) {
    const [winner] = await db.select().from(customers).where(eq(customers.userId, appUser.id)).limit(1);
    return winner;
  }

  if (!appUser.isStaff) {
    await db.insert(customerApprovalHistory).values({
      customerId: created.id,
      previousStatus: null,
      newStatus: initialStatus,
      action: 'registered',
      reason: 'Customer account created and placed in veterinarian review queue.',
      actorUserId: appUser.id,
      actorName: created.fullName,
      actorRole: 'customer',
    });
  }

  return created;
}

function serializeCustomerProfile(customer: typeof customers.$inferSelect) {
  return {
    id: customer.id,
    fullName: customer.fullName,
    phone: customer.phone,
    email: customer.email,
    location: customer.location,
    customerType: customer.customerType,
    altContactName: customer.altContactName,
    altContactPhone: customer.altContactPhone,
    preferredContactMethod: customer.preferredContactMethod,
    approvalStatus: customer.approvalStatus,
    contactVerified: customer.contactVerified,
    contactVerifiedAt: customer.contactVerifiedAt,
    registrationSource: customer.registrationSource,
    decisionReason: customer.decisionReason,
    infoRequestResponse: customer.infoRequestResponse,
    privacyAcceptedAt: customer.privacyAcceptedAt,
    termsAcceptedAt: customer.termsAcceptedAt,
    approvedAt: customer.approvedAt,
    reviewedByName: customer.reviewedByName,
    reviewedAt: customer.reviewedAt,
    suspendedAt: customer.suspendedAt,
    createdAt: customer.createdAt,
  };
}

/**
 * Server-side approval status gate.
 * Strictly blocks unapproved, rejected, suspended, or info-requested customers from
 * reading/writing confidential animal medical records, prescriptions, appointments,
 * or financial data — regardless of frontend state.
 */
async function ensureApprovedCustomer(req: AuthRequest, res: express.Response) {
  const customer = await resolveOwnCustomer(req.appUser!);
  if (!req.appUser!.isStaff && customer.approvalStatus !== 'approved') {
    const messages: Record<string, string> = {
      pending_approval: 'Your account is awaiting veterinarian approval before clinical and billing records can be accessed.',
      needs_info: 'The veterinarian requested additional information before approving your account.',
      rejected: 'Your registration was not approved. Please contact Hope Veterinary Services for assistance.',
      suspended: 'Your customer account is currently suspended. Please contact Hope Veterinary Services.',
    };
    res.status(403).json({
      error: messages[customer.approvalStatus] ?? 'Account is not approved for portal access.',
      code: 'ACCOUNT_NOT_APPROVED',
      approvalStatus: customer.approvalStatus,
      decisionReason: customer.decisionReason,
    });
    return null;
  }
  return customer;
}

/** Keeps the first row for each key; with rows sorted newest first, that is the current dose. */
function newestPer<T>(rows: T[], key: (row: T) => string | number): T[] {
  const seen = new Set<string | number>();
  return rows.filter((row) => !seen.has(key(row)) && seen.add(key(row)));
}

function buildCustomerNotifications(params: {
  upcomingAppointments: Array<{ id: number; bookingRef: string; animalName: string; appointmentDate: string; appointmentTime: string; status: string }>;
  vaccinations: Array<{ id: number; animalName: string; vaccineName: string; nextDueDate: string | null }>;
  dewormings: Array<{ id: number; animalName: string; productName: string; nextDueDate: string | null }>;
  followUps: Array<{ id: number; animalName: string; dueDate: string; reason: string; status: string }>;
  invoices: Array<{ id: number; invoiceNumber: string; outstandingUgx: string; dueDate: string | null; status: string; isReversed: boolean }>;
  payments: Array<{ id: number; paymentNumber: string; amountUgx: string; paymentDate: string; verificationStatus: string; isReversal: boolean }>;
}): CustomerNotificationItem[] {
  const today = todayIso();
  const soon = addDaysIso(today, 30);
  const list: CustomerNotificationItem[] = [];

  for (const appt of params.upcomingAppointments) {
    if (appt.appointmentDate >= today && ['pending', 'approved', 'confirmed', 'rescheduled', 'in_progress'].includes(appt.status)) {
      list.push({
        id: `appt-${appt.id}`,
        kind: 'appointment',
        severity: appt.appointmentDate === today ? 'urgent' : ['confirmed', 'approved', 'in_progress'].includes(appt.status) ? 'info' : 'warning',
        title: `Appointment ${appt.status.replace('_', ' ')} · ${appt.animalName}`,
        description: `${appt.bookingRef} scheduled for ${appt.appointmentDate} at ${appt.appointmentTime}.`,
        date: appt.appointmentDate,
      });
    }
  }

  for (const vax of params.vaccinations) {
    if (vax.nextDueDate && vax.nextDueDate <= soon) {
      const overdue = vax.nextDueDate < today;
      list.push({
        id: `vax-${vax.id}`,
        kind: 'vaccination',
        severity: overdue ? 'urgent' : 'warning',
        title: `${overdue ? 'Overdue' : 'Upcoming'} vaccination · ${vax.animalName}`,
        description: `${vax.vaccineName} ${overdue ? 'was due on' : 'is due on'} ${vax.nextDueDate}.`,
        date: vax.nextDueDate,
      });
    }
  }

  for (const dw of params.dewormings) {
    if (dw.nextDueDate && dw.nextDueDate <= soon) {
      const overdue = dw.nextDueDate < today;
      list.push({
        id: `dw-${dw.id}`,
        kind: 'deworming',
        severity: overdue ? 'urgent' : 'warning',
        title: `${overdue ? 'Overdue' : 'Upcoming'} deworming · ${dw.animalName}`,
        description: `${dw.productName} ${overdue ? 'was due on' : 'is due on'} ${dw.nextDueDate}.`,
        date: dw.nextDueDate,
      });
    }
  }

  for (const fu of params.followUps) {
    if (fu.status === 'scheduled' && fu.dueDate <= soon) {
      const overdue = fu.dueDate < today;
      list.push({
        id: `fu-${fu.id}`,
        kind: 'follow_up',
        severity: overdue ? 'urgent' : 'info',
        title: `Follow-up visit ${overdue ? 'overdue' : 'scheduled'} · ${fu.animalName}`,
        description: `${fu.reason} (${fu.dueDate}).`,
        date: fu.dueDate,
      });
    }
  }

  for (const inv of params.invoices) {
    const out = Number(inv.outstandingUgx) || 0;
    if (!inv.isReversed && inv.status !== 'void' && out > 0) {
      list.push({
        id: `inv-${inv.id}`,
        kind: 'invoice',
        severity: inv.dueDate && inv.dueDate < today ? 'urgent' : 'warning',
        title: `Outstanding invoice ${inv.invoiceNumber}`,
        description: `Balance due: UGX ${Math.round(out).toLocaleString('en-UG')}${inv.dueDate ? ` (due ${inv.dueDate})` : ''}.`,
        date: inv.dueDate ?? today,
      });
    }
  }

  for (const pay of params.payments.slice(0, 5)) {
    if (!pay.isReversal && pay.verificationStatus === 'verified') {
      list.push({
        id: `pay-${pay.id}`,
        kind: 'payment',
        severity: 'info',
        title: `Receipt verified · ${pay.paymentNumber}`,
        description: `Payment of UGX ${Math.round(Number(pay.amountUgx) || 0).toLocaleString('en-UG')} verified on ${pay.paymentDate}.`,
        date: pay.paymentDate,
      });
    }
  }

  return list.sort((a, b) => a.date.localeCompare(b.date)).slice(0, 30);
}

// --- Account Status & Self-Registration (accessible before approval) ---
router.get('/customer/status', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await resolveOwnCustomer(req.appUser!);
    const history = await db
      .select({
        id: customerApprovalHistory.id,
        previousStatus: customerApprovalHistory.previousStatus,
        newStatus: customerApprovalHistory.newStatus,
        action: customerApprovalHistory.action,
        reason: customerApprovalHistory.reason,
        actorName: customerApprovalHistory.actorName,
        actorRole: customerApprovalHistory.actorRole,
        createdAt: customerApprovalHistory.createdAt,
      })
      .from(customerApprovalHistory)
      .where(eq(customerApprovalHistory.customerId, customer.id))
      .orderBy(desc(customerApprovalHistory.createdAt))
      .limit(20);

    res.json({
      customer: serializeCustomerProfile(customer),
      history,
    });
  } catch (err) {
    console.error('Customer status fetch failed:', err);
    res.status(500).json({ error: 'Unable to check registration status.' });
  }
});

const selfRegisterSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  phone: z.string().trim().min(7, 'Valid phone number is required').max(30),
  email: z.string().trim().email('Invalid email address').max(160).optional().or(z.literal('')).nullable(),
  location: z.string().trim().min(2, 'Physical address or location is required').max(200),
  customerType: z.enum(['individual', 'farm', 'commercial']).optional().default('individual'),
  altContactName: z.string().trim().max(120).optional().or(z.literal('')).nullable(),
  altContactPhone: z.string().trim().max(30).optional().or(z.literal('')).nullable(),
  preferredContactMethod: z.enum(['phone', 'whatsapp', 'sms', 'email']).optional().default('phone'),
  privacyAccepted: z.literal(true, {
    message: 'You must accept the Privacy Policy.',
  }),
  termsAccepted: z.literal(true, {
    message: 'You must accept the Terms of Service.',
  }),
});

router.post('/customer/register', requireAuth, async (req: AuthRequest, res) => {
  const parsed = selfRegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please complete all required registration fields and accept our Privacy Policy and Terms.',
      issues: parsed.error.flatten().fieldErrors,
    });
    return;
  }
  const d = parsed.data;
  const phoneNorm = normalizePhone(d.phone);
  const cleanEmail = d.email
    ? d.email.trim().toLowerCase()
    : req.appUser!.email && !req.appUser!.email.endsWith('@phone.hopevet.local')
      ? req.appUser!.email.trim().toLowerCase()
      : null;

  try {
    // Another signed-in account already owns these details: registering twice is refused.
    // A clinic record with no account is different. It is most likely this person from an
    // earlier visit, so the request goes to the review queue, where staff check identity
    // and link the two records. Nothing from the clinic record is revealed here.
    const sameContact = [];
    if (phoneNorm.length >= 7) {
      sameContact.push(eq(customers.phoneNormalized, phoneNorm));
    }
    if (cleanEmail) {
      sameContact.push(sql`lower(${customers.email}) = ${cleanEmail}`);
    }
    if (sameContact.length > 0) {
      const ownedByOther = await db
        .select({ id: customers.id })
        .from(customers)
        .where(and(or(...sameContact), ne(customers.userId, req.appUser!.id)))
        .limit(1);
      if (ownedByOther.length > 0) {
        res.status(409).json({
          error:
            'An online account already uses this phone number or email address. Please sign in with that account or call the clinic.',
        });
        return;
      }
    }

    const existingOwn = await db
      .select()
      .from(customers)
      .where(eq(customers.userId, req.appUser!.id))
      .limit(1);

    const now = new Date();
    let saved: typeof customers.$inferSelect;
    if (existingOwn.length > 0) {
      // Never allow self-registration endpoint to downgrade/bypass an approved or suspended account
      const currentStatus = existingOwn[0].approvalStatus;
      const nextStatus =
        currentStatus === 'approved' || currentStatus === 'suspended'
          ? currentStatus
          : 'pending_approval';
      const [updated] = await db
        .update(customers)
        .set({
          fullName: d.fullName,
          phone: d.phone,
          phoneNormalized: phoneNorm || null,
          email: cleanEmail,
          location: d.location,
          customerType: d.customerType,
          altContactName: d.altContactName?.trim() || null,
          altContactPhone: d.altContactPhone?.trim() || null,
          preferredContactMethod: d.preferredContactMethod,
          privacyAcceptedAt: existingOwn[0].privacyAcceptedAt ?? now,
          termsAcceptedAt: existingOwn[0].termsAcceptedAt ?? now,
          approvalStatus: nextStatus,
          registrationSource: 'self_registered',
          updatedAt: now,
        })
        .where(and(eq(customers.id, existingOwn[0].id), eq(customers.userId, req.appUser!.id)))
        .returning();
      saved = updated;
    } else {
      const [created] = await db
        .insert(customers)
        .values({
          userId: req.appUser!.id,
          fullName: d.fullName,
          phone: d.phone,
          phoneNormalized: phoneNorm || null,
          email: cleanEmail,
          location: d.location,
          customerType: d.customerType,
          altContactName: d.altContactName?.trim() || null,
          altContactPhone: d.altContactPhone?.trim() || null,
          preferredContactMethod: d.preferredContactMethod,
          privacyAcceptedAt: now,
          termsAcceptedAt: now,
          approvalStatus: req.appUser!.isStaff ? 'approved' : 'pending_approval',
          contactVerified: false,
          registrationSource: 'self_registered',
        })
        .returning();
      saved = created;

      await db.insert(customerApprovalHistory).values({
        customerId: saved.id,
        previousStatus: null,
        newStatus: saved.approvalStatus,
        action: 'registered',
        reason: 'Customer completed self-registration form.',
        actorUserId: req.appUser!.id,
        actorName: d.fullName,
        actorRole: 'customer',
      });
    }

    await db
      .update(users)
      .set({
        fullName: d.fullName,
        phone: d.phone,
        updatedAt: now,
      })
      .where(eq(users.id, req.appUser!.id));

    safeCreateNotification({
      dedupeKey: `staff:cust_reg:${saved.id}`,
      recipientType: 'staff_role',
      requiredPermission: 'customers.approve',
      category: 'customer_registration',
      severity: 'warning',
      title: 'New Customer Registration',
      body: `${d.fullName} completed online self-registration and is awaiting approval.`,
      entityType: 'customer',
      entityId: saved.id,
      actionModule: 'customer_approvals',
    });

    res.status(201).json({
      customer: serializeCustomerProfile(saved),
      message: 'Registration submitted. Your account is pending veterinarian approval.',
    });
  } catch (err) {
    console.error('Customer self-registration failed:', err);
    res.status(500).json({ error: 'Unable to complete registration right now.' });
  }
});

router.post('/customer/respond-info', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z
    .object({
      response: z.string().trim().min(5, 'Please provide the requested details.').max(1500),
      phone: z.string().trim().min(7).max(30).optional(),
      location: z.string().trim().min(2).max(200).optional(),
      altContactName: z.string().trim().max(120).optional().nullable(),
      altContactPhone: z.string().trim().max(30).optional().nullable(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid response.' });
    return;
  }
  try {
    const customer = await resolveOwnCustomer(req.appUser!);
    if (customer.approvalStatus !== 'needs_info') {
      res.status(409).json({ error: 'No additional information is currently requested for your account.' });
      return;
    }
    const now = new Date();
    const patch: Record<string, unknown> = {
      approvalStatus: 'pending_approval',
      infoRequestResponse: parsed.data.response,
      updatedAt: now,
    };
    if (parsed.data.phone) {
      patch['phone'] = parsed.data.phone;
      patch['phoneNormalized'] = normalizePhone(parsed.data.phone) || null;
    }
    if (parsed.data.location) patch['location'] = parsed.data.location;
    if (parsed.data.altContactName !== undefined) patch['altContactName'] = parsed.data.altContactName || null;
    if (parsed.data.altContactPhone !== undefined) patch['altContactPhone'] = parsed.data.altContactPhone || null;

    const [updated] = await db
      .update(customers)
      .set(patch)
      .where(and(eq(customers.id, customer.id), eq(customers.userId, req.appUser!.id)))
      .returning();

    await db.insert(customerApprovalHistory).values({
      customerId: customer.id,
      previousStatus: 'needs_info',
      newStatus: 'pending_approval',
      action: 'info_submitted',
      reason: parsed.data.response,
      actorUserId: req.appUser!.id,
      actorName: customer.fullName,
      actorRole: 'customer',
    });

    res.json({ customer: serializeCustomerProfile(updated) });
  } catch (err) {
    console.error('Customer info response failed:', err);
    res.status(500).json({ error: 'Unable to submit your response.' });
  }
});

// --- Profile ---
router.get('/customer/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await resolveOwnCustomer(req.appUser!);
    res.json({
      customer: serializeCustomerProfile(customer),
    });
  } catch (err) {
    console.error('Customer profile fetch failed:', err);
    res.status(500).json({ error: 'Unable to load customer profile.' });
  }
});

// Explicitly whitelist permitted customer-editable fields — approval/verification fields can NEVER be modified here
const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: z.string().trim().min(7).max(30),
  location: z.string().trim().max(200).optional().default(''),
  customerType: z.enum(['individual', 'farm', 'commercial']).optional().default('individual'),
  altContactName: z.string().trim().max(120).optional().or(z.literal('')).nullable(),
  altContactPhone: z.string().trim().max(30).optional().or(z.literal('')).nullable(),
  preferredContactMethod: z.enum(['phone', 'whatsapp', 'sms', 'email']).optional(),
});

router.patch('/customer/profile', requireAuth, async (req: AuthRequest, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide valid profile details.', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  try {
    const customer = await resolveOwnCustomer(req.appUser!);
    const phoneNorm = normalizePhone(parsed.data.phone);
    const updateValues: Record<string, unknown> = {
      fullName: parsed.data.fullName,
      phone: parsed.data.phone,
      phoneNormalized: phoneNorm || null,
      location: parsed.data.location,
      customerType: parsed.data.customerType,
      updatedAt: new Date(),
    };
    if (parsed.data.altContactName !== undefined) {
      updateValues['altContactName'] = parsed.data.altContactName?.trim() || null;
    }
    if (parsed.data.altContactPhone !== undefined) {
      updateValues['altContactPhone'] = parsed.data.altContactPhone?.trim() || null;
    }
    if (parsed.data.preferredContactMethod !== undefined) {
      updateValues['preferredContactMethod'] = parsed.data.preferredContactMethod;
    }

    const [updated] = await db
      .update(customers)
      .set(updateValues)
      .where(and(eq(customers.id, customer.id), eq(customers.userId, req.appUser!.id)))
      .returning();

    await db
      .update(users)
      .set({
        fullName: parsed.data.fullName,
        phone: parsed.data.phone,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.appUser!.id));

    res.json({
      customer: serializeCustomerProfile(updated),
    });
  } catch (err) {
    console.error('Customer profile update failed:', err);
    res.status(500).json({ error: 'Unable to update your profile.' });
  }
});

// --- Dashboard (Approved Accounts Only) ---
router.get('/customer/dashboard', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const today = todayIso();
    const soon = addDaysIso(today, 30);

    const [myAnimals, myAppointments, myRequests, myInvoices, myPayments] = await Promise.all([
      db
        .select()
        .from(animals)
        .where(eq(animals.customerId, customer.id))
        .orderBy(desc(animals.createdAt)),
      db
        .select()
        .from(appointments)
        .where(eq(appointments.customerId, customer.id))
        .orderBy(desc(appointments.appointmentDate), desc(appointments.appointmentTime))
        .limit(50),
      db
        .select()
        .from(serviceRequests)
        .where(eq(serviceRequests.customerId, customer.id))
        .orderBy(desc(serviceRequests.createdAt))
        .limit(30),
      db
        .select()
        .from(invoices)
        .where(eq(invoices.customerId, customer.id))
        .orderBy(desc(invoices.createdAt))
        .limit(50),
      db
        .select()
        .from(payments)
        .where(eq(payments.customerId, customer.id))
        .orderBy(desc(payments.createdAt))
        .limit(50),
    ]);

    const animalIds = myAnimals.map((a) => a.id);
    const animalNameMap = new Map(myAnimals.map((a) => [a.id, a.tagOrName]));

    const [consultRows, vaxRows, dwRows, fuRows, rxRows] =
      animalIds.length > 0
        ? await Promise.all([
            db
              .select({
                id: consultations.id,
                animalId: consultations.animalId,
                visitDate: consultations.visitDate,
                presentingComplaint: consultations.presentingComplaint,
                clinicalFindings: consultations.clinicalFindings,
                temperatureC: consultations.temperatureC,
                pulseBpm: consultations.pulseBpm,
                respiratoryRateRpm: consultations.respiratoryRateRpm,
                weightKg: consultations.weightKg,
                diagnosis: consultations.diagnosis,
                treatmentPlan: consultations.treatmentPlan,
                followUpDate: consultations.followUpDate,
                followUpRecommendations: consultations.followUpRecommendations,
                status: consultations.status,
                signedByName: consultations.signedByName,
                signedAt: consultations.signedAt,
              })
              .from(consultations)
              .where(
                and(
                  inArray(consultations.animalId, animalIds),
                  inArray(consultations.status, ['signed', 'completed']),
                ),
              )
              .orderBy(desc(consultations.visitDate))
              .limit(15),
            db
              .select()
              .from(vaccinations)
              .where(inArray(vaccinations.animalId, animalIds))
              .orderBy(desc(vaccinations.dateAdministered)),
            db
              .select()
              .from(dewormings)
              .where(inArray(dewormings.animalId, animalIds))
              .orderBy(desc(dewormings.dateAdministered)),
            db
              .select()
              .from(followUpVisits)
              .where(inArray(followUpVisits.animalId, animalIds))
              .orderBy(desc(followUpVisits.dueDate)),
            db
              .select({
                id: prescriptions.id,
                animalId: prescriptions.animalId,
                consultationId: prescriptions.consultationId,
                medicationName: prescriptions.medicationName,
                strength: prescriptions.strength,
                dosage: prescriptions.dosage,
                route: prescriptions.route,
                frequency: prescriptions.frequency,
                duration: prescriptions.duration,
                quantity: prescriptions.quantity,
                dispensedQty: prescriptions.dispensedQty,
                withdrawalPeriod: prescriptions.withdrawalPeriod,
                instructions: prescriptions.instructions,
                status: prescriptions.status,
                createdAt: prescriptions.createdAt,
              })
              .from(prescriptions)
              .where(inArray(prescriptions.animalId, animalIds))
              .orderBy(desc(prescriptions.createdAt))
              .limit(10),
          ])
        : [[], [], [], [], []];

    const upcomingAppts = myAppointments.filter(
      (a) => a.appointmentDate >= today && ['pending', 'approved', 'confirmed', 'rescheduled', 'in_progress'].includes(a.status),
    );
    // A later dose replaces the earlier reminder.
    const currentVax = newestPer(vaxRows, (v) => `${v.animalId}:${v.vaccineName.toLowerCase()}`);
    const currentDewormings = newestPer(dwRows, (d) => d.animalId);
    const vaxDue = currentVax.filter((v) => v.nextDueDate && v.nextDueDate <= soon);
    const outstandingBalanceUgx = myInvoices
      .filter((i) => !i.isReversed && i.status !== 'void')
      .reduce((sum, i) => sum + Number(i.outstandingUgx), 0);

    const invIds = myInvoices.slice(0, 10).map((i) => i.id);
    const invItems =
      invIds.length > 0
        ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invIds))
        : [];
    const itemsByInv = new Map<number, typeof invItems>();
    for (const item of invItems) {
      const list = itemsByInv.get(item.invoiceId) ?? [];
      list.push(item);
      itemsByInv.set(item.invoiceId, list);
    }

    const mappedInvoices = myInvoices.slice(0, 10).map((inv) => ({
      id: inv.id,
      invoiceNumber: inv.invoiceNumber,
      invoiceType: inv.invoiceType,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      subtotalUgx: inv.subtotalUgx,
      discountUgx: inv.discountUgx,
      taxRatePct: inv.taxRatePct,
      taxUgx: inv.taxUgx,
      totalUgx: inv.totalUgx,
      amountPaidUgx: inv.amountPaidUgx,
      outstandingUgx:
        inv.isReversed || inv.status === 'void'
          ? '0'
          : inv.outstandingUgx,
      paymentMethod: inv.paymentMethod,
      status: inv.status,
      isReversed: inv.isReversed,
      notes: inv.notes,
      items: (itemsByInv.get(inv.id) ?? []).map((it) => ({
        id: it.id,
        description: it.description,
        revenueStream: it.revenueStream,
        quantity: it.quantity,
        unitPriceUgx: it.unitPriceUgx,
        discountUgx: it.discountUgx,
        lineTotalUgx: it.lineTotalUgx,
      })),
    }));

    const notifications = buildCustomerNotifications({
      upcomingAppointments: upcomingAppts,
      vaccinations: currentVax.map((v) => ({
        id: v.id,
        animalName: animalNameMap.get(v.animalId) ?? 'Animal',
        vaccineName: v.vaccineName,
        nextDueDate: v.nextDueDate,
      })),
      dewormings: currentDewormings.map((d) => ({
        id: d.id,
        animalName: animalNameMap.get(d.animalId) ?? 'Animal',
        productName: d.productName,
        nextDueDate: d.nextDueDate,
      })),
      followUps: fuRows.map((f) => ({
        id: f.id,
        animalName: animalNameMap.get(f.animalId) ?? 'Animal',
        dueDate: f.dueDate,
        reason: f.reason,
        status: f.status,
      })),
      invoices: myInvoices.map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        outstandingUgx: i.outstandingUgx,
        dueDate: i.dueDate,
        status: i.status,
        isReversed: i.isReversed,
      })),
      payments: myPayments.map((p) => ({
        id: p.id,
        paymentNumber: p.paymentNumber,
        amountUgx: p.amountUgx,
        paymentDate: p.paymentDate,
        verificationStatus: p.verificationStatus,
        isReversal: p.isReversal,
      })),
    });

    res.json({
      dashboard: {
        customer: serializeCustomerProfile(customer),
        summary: {
          registeredAnimals: myAnimals.length,
          upcomingAppointments: upcomingAppts.length,
          recentConsultations: consultRows.length,
          vaccinationsDue: vaxDue.length,
          outstandingBalanceUgx,
          openRequests: myRequests.filter((r) => ['pending', 'accepted', 'scheduled'].includes(r.status)).length,
        },
        animals: myAnimals,
        upcomingAppointments: upcomingAppts,
        recentConsultations: consultRows.slice(0, 8).map((c) => ({
          ...c,
          animalName: animalNameMap.get(c.animalId) ?? 'Animal',
        })),
        activePrescriptions: rxRows.map((rx) => ({
          ...rx,
          animalName: animalNameMap.get(rx.animalId) ?? 'Animal',
        })),
        vaccinationsDue: vaxDue.map((v) => ({
          id: v.id,
          animalId: v.animalId,
          animalName: animalNameMap.get(v.animalId) ?? 'Animal',
          vaccineName: v.vaccineName,
          batchNumber: v.batchNumber,
          dateAdministered: v.dateAdministered,
          nextDueDate: v.nextDueDate,
          administeredByName: v.administeredByName,
          notes: v.notes,
        })),
        recentInvoices: mappedInvoices,
        notifications,
        syncedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    console.error('Customer dashboard failed:', err);
    res.status(500).json({ error: 'Unable to load customer dashboard.' });
  }
});

// --- Customer Animal Photo Upload (Hardened & Approved Accounts Only) ---
router.post('/customer/uploads/animal-photo', requireAuth, async (req: AuthRequest, res) => {
  const customer = await ensureApprovedCustomer(req, res);
  if (!customer) return;
  const parsed = z.object({ dataUrl: z.string().min(30).max(3_500_000) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid photo payload.' });
    return;
  }
  const match = parsed.data.dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    res.status(400).json({ error: 'Only JPEG, PNG, or WebP animal photographs are allowed.' });
    return;
  }
  const mime = match[1];
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 2 * 1024 * 1024) {
    res.status(400).json({ error: 'Photo must be 2 MB or smaller.' });
    return;
  }
  if (!hasValidFileSignature(buffer, mime)) {
    res.status(400).json({ error: 'Uploaded file does not match a valid JPEG, PNG, or WebP image.' });
    return;
  }
  const filename = `hv-cust-pet-u${req.appUser!.id}-${crypto.randomUUID()}.${ext}`;
  const fullPath = path.resolve(UPLOADS_DIR, path.basename(filename));
  if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) {
    res.status(400).json({ error: 'Invalid file destination.' });
    return;
  }
  try {
    fs.writeFileSync(fullPath, buffer);
    res.status(201).json({ url: `/uploads/${path.basename(filename)}` });
  } catch (err) {
    console.error('Customer animal photo upload failed:', err);
    res.status(500).json({ error: 'Unable to save photograph.' });
  }
});

// --- Animals CRUD (Strict Owner Isolation) ---
const customerAnimalCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  tagOrName: z.string().trim().min(1, 'Animal name or tag is required').max(120),
  species: z.string().trim().min(2).max(60),
  breed: z.string().trim().max(100).optional().nullable(),
  sex: z.enum(['male', 'female', 'unknown']).optional().default('unknown'),
  dateOfBirth: z.string().trim().max(20).optional().nullable(),
  estimatedAge: z.string().trim().max(60).optional().nullable(),
  weightKg: z.union([z.number().nonnegative(), z.string()]).optional().nullable(),
  colorOrMarkings: z.string().trim().max(160).optional().nullable(),
  identificationMarks: z.string().trim().max(200).optional().nullable(),
  microchipOrTag: z.string().trim().max(100).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
  isGroupOrFlock: z.boolean().optional().default(false),
  headCount: z.number().int().min(1).max(100000).optional().default(1),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const customerAnimalUpdateSchema = customerAnimalCreateSchema
  .omit({ clientMutationId: true })
  .partial();

router.get('/customer/animals', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const rows = await db
      .select()
      .from(animals)
      .where(eq(animals.customerId, customer.id))
      .orderBy(desc(animals.createdAt));
    res.json({ animals: rows });
  } catch (err) {
    console.error('Customer animals list failed:', err);
    res.status(500).json({ error: 'Unable to load your animals.' });
  }
});

router.post('/customer/animals', requireAuth, async (req: AuthRequest, res) => {
  const parsed = customerAnimalCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid animal details.', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    if (d.clientMutationId) {
      const existing = await db
        .select()
        .from(animals)
        .where(and(eq(animals.clientMutationId, d.clientMutationId), eq(animals.customerId, customer.id)))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({ animal: existing[0], duplicate: true });
        return;
      }
    }

    const weightVal =
      d.weightKg !== null && d.weightKg !== undefined && String(d.weightKg).trim() !== ''
        ? Number(d.weightKg)
        : null;

    const [created] = await db
      .insert(animals)
      .values({
        animalCode: generateAnimalCode(),
        clientMutationId: d.clientMutationId || null,
        customerId: customer.id,
        tagOrName: d.tagOrName,
        species: d.species,
        breed: d.breed || null,
        sex: d.sex,
        dateOfBirth: d.dateOfBirth || null,
        estimatedAge: d.estimatedAge || null,
        weightKg: weightVal !== null && Number.isFinite(weightVal) ? String(weightVal) : null,
        colorOrMarkings: d.colorOrMarkings || null,
        identificationMarks: d.identificationMarks || null,
        microchipOrTag: d.microchipOrTag || null,
        photoUrl: safeMediaUrl(d.photoUrl),
        registrationDate: todayIso(),
        isGroupOrFlock: d.isGroupOrFlock,
        headCount: d.headCount,
        status: 'active',
        notes: d.notes || null,
      })
      .returning();

    res.status(201).json({ animal: created, duplicate: false });
  } catch (err) {
    console.error('Customer animal registration failed:', err);
    res.status(500).json({ error: 'Unable to register animal right now.' });
  }
});

router.patch('/customer/animals/:id', requireAuth, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = customerAnimalUpdateSchema.safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Invalid animal update details.' });
    return;
  }
  const d = parsed.data;
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (d.tagOrName !== undefined) patch['tagOrName'] = d.tagOrName;
    if (d.species !== undefined) patch['species'] = d.species;
    if (d.breed !== undefined) patch['breed'] = d.breed || null;
    if (d.sex !== undefined) patch['sex'] = d.sex;
    if (d.dateOfBirth !== undefined) patch['dateOfBirth'] = d.dateOfBirth || null;
    if (d.estimatedAge !== undefined) patch['estimatedAge'] = d.estimatedAge || null;
    if (d.weightKg !== undefined) {
      const w = d.weightKg !== null && String(d.weightKg).trim() !== '' ? Number(d.weightKg) : null;
      patch['weightKg'] = w !== null && Number.isFinite(w) ? String(w) : null;
    }
    if (d.colorOrMarkings !== undefined) patch['colorOrMarkings'] = d.colorOrMarkings || null;
    if (d.identificationMarks !== undefined) patch['identificationMarks'] = d.identificationMarks || null;
    if (d.microchipOrTag !== undefined) patch['microchipOrTag'] = d.microchipOrTag || null;
    if (d.photoUrl !== undefined) patch['photoUrl'] = safeMediaUrl(d.photoUrl);
    if (d.isGroupOrFlock !== undefined) patch['isGroupOrFlock'] = d.isGroupOrFlock;
    if (d.headCount !== undefined) patch['headCount'] = d.headCount;
    if (d.notes !== undefined) patch['notes'] = d.notes || null;

    const updated = await db.transaction(async (tx) => {
      const mine = and(eq(animals.id, id), eq(animals.customerId, customer.id));
      const [before] = await tx.select().from(animals).where(mine).for('update');
      if (!before) return null;
      // A new version number makes a staff edit saved offline show up as a conflict.
      const [after] = await tx.update(animals).set({ ...patch, version: before.version + 1 }).where(mine).returning();
      const changed = Object.keys(patch).filter((key) => key !== 'updatedAt') as (keyof typeof before)[];
      const pick = (row: typeof before) => Object.fromEntries(changed.map((key) => [key, row[key]]));
      await recordClinicalAudit({
        executor: tx,
        entityType: 'animals',
        entityId: id,
        animalId: id,
        action: 'updated_by_owner',
        previousSnapshot: pick(before),
        newSnapshot: pick(after),
        user: req.appUser,
      });
      return after;
    });

    if (!updated) {
      res.status(404).json({ error: 'Animal not found in your account.' });
      return;
    }
    res.json({ animal: updated });
  } catch (err) {
    console.error('Customer animal update failed:', err);
    res.status(500).json({ error: 'Unable to update animal details.' });
  }
});

router.get('/customer/animals/:id/passport', requireAuth, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid animal ID.' });
    return;
  }
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const [animal] = await db
      .select()
      .from(animals)
      .where(and(eq(animals.id, id), eq(animals.customerId, customer.id)))
      .limit(1);

    if (!animal) {
      res.status(404).json({ error: 'Animal not found in your account.' });
      return;
    }

    const [consultRows, rxRows, vaxRows, dwRows, fuRows] = await Promise.all([
      db
        .select({
          id: consultations.id,
          animalId: consultations.animalId,
          visitDate: consultations.visitDate,
          presentingComplaint: consultations.presentingComplaint,
          clinicalFindings: consultations.clinicalFindings,
          temperatureC: consultations.temperatureC,
          pulseBpm: consultations.pulseBpm,
          respiratoryRateRpm: consultations.respiratoryRateRpm,
          weightKg: consultations.weightKg,
          diagnosis: consultations.diagnosis,
          treatmentPlan: consultations.treatmentPlan,
          followUpDate: consultations.followUpDate,
          followUpRecommendations: consultations.followUpRecommendations,
          status: consultations.status,
          signedByName: consultations.signedByName,
          signedAt: consultations.signedAt,
        })
        .from(consultations)
        .where(
          and(eq(consultations.animalId, animal.id), inArray(consultations.status, ['signed', 'completed'])),
        )
        .orderBy(desc(consultations.visitDate)),
      db
        .select({
          id: prescriptions.id,
          animalId: prescriptions.animalId,
          consultationId: prescriptions.consultationId,
          medicationName: prescriptions.medicationName,
          strength: prescriptions.strength,
          dosage: prescriptions.dosage,
          route: prescriptions.route,
          frequency: prescriptions.frequency,
          duration: prescriptions.duration,
          quantity: prescriptions.quantity,
          dispensedQty: prescriptions.dispensedQty,
          withdrawalPeriod: prescriptions.withdrawalPeriod,
          instructions: prescriptions.instructions,
          status: prescriptions.status,
          createdAt: prescriptions.createdAt,
        })
        .from(prescriptions)
        .where(and(eq(prescriptions.animalId, animal.id), ne(prescriptions.status, 'cancelled')))
        .orderBy(desc(prescriptions.createdAt)),
      db
        .select()
        .from(vaccinations)
        .where(eq(vaccinations.animalId, animal.id))
        .orderBy(desc(vaccinations.dateAdministered)),
      db
        .select()
        .from(dewormings)
        .where(eq(dewormings.animalId, animal.id))
        .orderBy(desc(dewormings.dateAdministered)),
      db
        .select()
        .from(followUpVisits)
        .where(eq(followUpVisits.animalId, animal.id))
        .orderBy(desc(followUpVisits.dueDate)),
    ]);

    const qrPayload = JSON.stringify({
      clinic: 'Hope Veterinary Services',
      code: animal.animalCode ?? `ANM-${animal.id}`,
      name: animal.tagOrName,
      species: animal.species,
    });
    let qrDataUrl: string | null = null;
    try {
      qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 180, margin: 1 });
    } catch {
      qrDataUrl = null;
    }

    res.json({
      passport: {
        customer: {
          id: customer.id,
          fullName: customer.fullName,
          phone: customer.phone,
          email: customer.email,
          location: customer.location,
          customerType: customer.customerType,
        },
        animal,
        qrDataUrl,
        consultations: consultRows,
        prescriptions: rxRows,
        vaccinations: vaxRows.map((v) => ({
          id: v.id,
          animalId: v.animalId,
          animalName: animal.tagOrName,
          vaccineName: v.vaccineName,
          batchNumber: v.batchNumber,
          dateAdministered: v.dateAdministered,
          nextDueDate: v.nextDueDate,
          administeredByName: v.administeredByName,
          notes: v.notes,
        })),
        dewormings: dwRows.map((d) => ({
          id: d.id,
          animalId: d.animalId,
          animalName: animal.tagOrName,
          productName: d.productName,
          batchNumber: d.batchNumber,
          dateAdministered: d.dateAdministered,
          nextDueDate: d.nextDueDate,
          administeredByName: d.administeredByName,
          notes: d.notes,
        })),
        followUpVisits: fuRows.map((f) => ({
          id: f.id,
          animalId: f.animalId,
          animalName: animal.tagOrName,
          dueDate: f.dueDate,
          reason: f.reason,
          status: f.status,
          notes: f.notes,
        })),
      },
    });
  } catch (err) {
    console.error('Customer animal passport failed:', err);
    res.status(500).json({ error: 'Unable to load animal health passport.' });
  }
});

// --- Appointments (Owned & Policy-Controlled) ---
const customerApptCreateSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  animalName: z.string().trim().min(1).max(100),
  animalSpecies: z.string().trim().min(2).max(60),
  breed: z.string().trim().max(100).optional().nullable(),
  animalAge: z.string().trim().max(60).optional().nullable(),
  serviceType: z.string().trim().min(2).max(140),
  appointmentDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
  appointmentTime: z.string().trim().refine((v) => VALID_TIME_SLOTS.has(v), 'Invalid time slot'),
  location: z.string().trim().min(2).max(200),
  description: z.string().trim().min(5).max(2000),
  additionalInfo: z.string().trim().max(1500).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
});

router.get('/customer/appointments', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const [apptRows, reqRows] = await Promise.all([
      db
        .select()
        .from(appointments)
        .where(eq(appointments.customerId, customer.id))
        .orderBy(desc(appointments.appointmentDate), desc(appointments.appointmentTime)),
      db
        .select()
        .from(serviceRequests)
        .where(eq(serviceRequests.customerId, customer.id))
        .orderBy(desc(serviceRequests.createdAt)),
    ]);
    res.json({ appointments: apptRows, requests: reqRows });
  } catch (err) {
    console.error('Customer appointments fetch failed:', err);
    res.status(500).json({ error: 'Unable to load your appointments.' });
  }
});

router.post('/customer/appointments', requireAuth, async (req: AuthRequest, res) => {
  const parsed = customerApptCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all required appointment fields.', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  if (d.appointmentDate < todayIso()) {
    res.status(400).json({ error: 'Please choose today or a later date.' });
    return;
  }
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const result = await db.transaction(async (tx) => {
      if (d.clientMutationId) {
        const dup = await tx
          .select()
          .from(appointments)
          .where(and(eq(appointments.clientMutationId, d.clientMutationId), eq(appointments.customerId, customer.id)))
          .limit(1);
        if (dup.length > 0) return { appointment: dup[0], duplicate: true, status: 200 as const };
      }

      const holder = await claimSlot(tx, { date: d.appointmentDate, time: d.appointmentTime });
      if (holder) {
        return { error: 'This date and time slot is already booked. Please choose another available slot.', status: 409 as const };
      }

      const [created] = await tx
        .insert(appointments)
        .values({
          bookingRef: makeRef('HVS', d.appointmentDate),
          clientMutationId: d.clientMutationId || null,
          customerId: customer.id,
          customerName: customer.fullName,
          phone: customer.phone || 'Not provided',
          email: customer.email || req.appUser!.email,
          animalName: d.animalName,
          animalSpecies: d.animalSpecies,
          breed: d.breed || null,
          animalAge: d.animalAge || null,
          serviceType: d.serviceType,
          appointmentDate: d.appointmentDate,
          appointmentTime: d.appointmentTime,
          location: d.location,
          description: d.description,
          additionalInfo: d.additionalInfo || null,
          photoUrl: safeMediaUrl(d.photoUrl),
          status: 'pending',
        })
        .returning();

      return { appointment: created, duplicate: false, status: 201 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (!result.duplicate) {
      const a = result.appointment;
      safeCreateNotification({
        dedupeKey: `staff:new_appt:${a.id}`,
        recipientType: 'staff_role',
        requiredPermission: 'appointments.view',
        category: 'new_appointment',
        severity: 'warning',
        title: `New Customer Appointment (${a.bookingRef})`,
        body: `${customer.fullName} requested ${a.serviceType} for ${a.animalName} on ${a.appointmentDate} at ${a.appointmentTime}.`,
        entityType: 'appointment',
        entityId: a.id,
        actionModule: 'appointments',
      });
      safeCreateNotification({
        dedupeKey: `cust:appt_req:${a.id}`,
        recipientType: 'customer',
        recipientCustomerId: customer.id,
        category: 'appointment_request',
        severity: 'info',
        title: `Appointment Request Received (${a.bookingRef})`,
        body: `Your booking request ${a.bookingRef} for ${a.animalName} on ${a.appointmentDate} at ${a.appointmentTime} is awaiting clinic confirmation.`,
        entityType: 'appointment',
        entityId: a.id,
        actionModule: 'appointments',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
    }
    res.status(result.status).json({ appointment: result.appointment, duplicate: result.duplicate });
  } catch (err) {
    console.error('Customer appointment creation failed:', err);
    res.status(500).json({ error: 'Unable to submit appointment request.' });
  }
});

router.post('/customer/appointments/:id/reschedule', requireAuth, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z
    .object({
      appointmentDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
      appointmentTime: z.string().trim().refine((v) => VALID_TIME_SLOTS.has(v), 'Invalid time slot'),
      reason: z.string().trim().max(400).optional(),
    })
    .safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Provide a valid new date and time slot.' });
    return;
  }
  if (parsed.data.appointmentDate < todayIso()) {
    res.status(400).json({ error: 'Please choose today or a later date.' });
    return;
  }
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const result = await db.transaction(async (tx) => {
      const [orig] = await tx
        .select()
        .from(appointments)
        .where(and(eq(appointments.id, id), eq(appointments.customerId, customer.id)))
        .limit(1);
      if (!orig) return { error: 'Appointment not found in your account.', status: 404 as const };
      if (!['pending', 'approved', 'confirmed', 'rescheduled'].includes(orig.status)) {
        return { error: `Appointments with status "${orig.status}" cannot be rescheduled.`, status: 409 as const };
      }

      const holder = await claimSlot(tx, {
        date: parsed.data.appointmentDate,
        time: parsed.data.appointmentTime,
        ignoreAppointmentId: id,
      });
      if (holder) {
        return { error: 'That time slot is unavailable. Please select another slot.', status: 409 as const };
      }

      const noteLine = `[Customer reschedule request on ${todayIso()}: ${parsed.data.reason?.trim() || 'Requested new date/time'}]`;
      const [updated] = await tx
        .update(appointments)
        .set({
          appointmentDate: parsed.data.appointmentDate,
          appointmentTime: parsed.data.appointmentTime,
          status: 'pending',
          additionalInfo: orig.additionalInfo ? `${orig.additionalInfo}\n${noteLine}` : noteLine,
          updatedAt: new Date(),
        })
        .where(and(eq(appointments.id, id), eq(appointments.customerId, customer.id)))
        .returning();

      return { appointment: updated, status: 200 as const };
    });

    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    const u = result.appointment;
    safeCreateNotification({
      recipientType: 'customer',
      recipientCustomerId: customer.id,
      category: 'appointment_rescheduled',
      severity: 'info',
      title: `Appointment Reschedule Requested (${u.bookingRef})`,
      body: `Your appointment ${u.bookingRef} has been moved to ${u.appointmentDate} at ${u.appointmentTime} and is awaiting staff re-confirmation.`,
      entityType: 'appointment',
      entityId: u.id,
      actionModule: 'appointments',
    });
    safeCreateNotification({
      recipientType: 'staff_role',
      requiredPermission: 'appointments.view',
      category: 'new_appointment',
      severity: 'info',
      title: `Customer Rescheduled (${u.bookingRef})`,
      body: `${customer.fullName} requested to reschedule ${u.bookingRef} to ${u.appointmentDate} at ${u.appointmentTime}.`,
      entityType: 'appointment',
      entityId: u.id,
      actionModule: 'appointments',
    });
    res.json({ appointment: result.appointment });
  } catch (err) {
    console.error('Customer reschedule failed:', err);
    res.status(500).json({ error: 'Unable to reschedule appointment.' });
  }
});

router.post('/customer/appointments/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z.object({ reason: z.string().trim().max(300).optional() }).safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Invalid cancellation request.' });
    return;
  }
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const [orig] = await db
      .select()
      .from(appointments)
      .where(and(eq(appointments.id, id), eq(appointments.customerId, customer.id)))
      .limit(1);
    if (!orig) {
      res.status(404).json({ error: 'Appointment not found in your account.' });
      return;
    }
    if (!['pending', 'approved', 'confirmed', 'rescheduled'].includes(orig.status)) {
      res.status(409).json({ error: 'Only active appointments can be cancelled online.' });
      return;
    }

    // Clinic cancellation policy: at least 2 hours before appointment start time
    const apptStart = new Date(`${orig.appointmentDate}T${orig.appointmentTime}:00+03:00`);
    const hoursUntil = (apptStart.getTime() - Date.now()) / 3_600_000;
    if ((orig.status === 'confirmed' || orig.status === 'approved') && Number.isFinite(hoursUntil) && hoursUntil < CANCELLATION_WINDOW_HOURS) {
      res.status(409).json({
        error: `Confirmed appointments within ${CANCELLATION_WINDOW_HOURS} hours cannot be cancelled online. Please call +256766781392 directly.`,
      });
      return;
    }

    const cancelNote = `[Cancelled by customer on ${todayIso()}${parsed.data.reason ? `: ${parsed.data.reason}` : ''}]`;
    const [updated] = await db
      .update(appointments)
      .set({
        status: 'cancelled',
        additionalInfo: orig.additionalInfo ? `${orig.additionalInfo}\n${cancelNote}` : cancelNote,
        updatedAt: new Date(),
      })
      .where(and(eq(appointments.id, id), eq(appointments.customerId, customer.id)))
      .returning();

    safeCreateNotification({
      recipientType: 'customer',
      recipientCustomerId: customer.id,
      category: 'appointment_cancelled',
      severity: 'warning',
      title: `Appointment Cancelled (${updated.bookingRef})`,
      body: `Your appointment ${updated.bookingRef} for ${updated.animalName} on ${updated.appointmentDate} has been cancelled.`,
      entityType: 'appointment',
      entityId: updated.id,
      actionModule: 'appointments',
    });
    safeCreateNotification({
      recipientType: 'staff_role',
      requiredPermission: 'appointments.view',
      category: 'new_appointment',
      severity: 'warning',
      title: `Appointment Cancelled by Client (${updated.bookingRef})`,
      body: `${customer.fullName} cancelled appointment ${updated.bookingRef}.`,
      entityType: 'appointment',
      entityId: updated.id,
      actionModule: 'appointments',
    });
    res.json({ appointment: updated });
  } catch (err) {
    console.error('Customer cancellation failed:', err);
    res.status(500).json({ error: 'Unable to cancel appointment.' });
  }
});

// --- Customer On-Call & Product Enquiries ---
const customerRequestSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional().nullable(),
  requestKind: z.enum(['on_call', 'product_enquiry', 'appointment']).default('on_call'),
  location: z.string().trim().min(2).max(200),
  animalName: z.string().trim().max(120).optional().nullable(),
  animalType: z.string().trim().min(2).max(80),
  animalCount: z.number().int().min(1).max(100000).optional().default(1),
  serviceType: z.string().trim().min(2).max(140),
  urgency: z.enum(['routine', 'soon', 'urgent', 'emergency']).optional().default('routine'),
  preferredContactMethod: z.enum(['phone', 'whatsapp']).optional().default('phone'),
  preferredDate: z.string().trim().max(30).optional().nullable(),
  notes: z.string().trim().max(2000).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
});

router.post('/customer/service-requests', requireAuth, async (req: AuthRequest, res) => {
  const parsed = customerRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete the required request fields.', issues: parsed.error.flatten().fieldErrors });
    return;
  }
  const d = parsed.data;
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    if (d.clientMutationId) {
      const dup = await db
        .select()
        .from(serviceRequests)
        .where(and(eq(serviceRequests.clientMutationId, d.clientMutationId), eq(serviceRequests.customerId, customer.id)))
        .limit(1);
      if (dup.length > 0) {
        res.status(200).json({ request: dup[0], duplicate: true });
        return;
      }
    }
    const prefix = d.requestKind === 'on_call' ? 'HVS-OC' : d.requestKind === 'product_enquiry' ? 'HVS-ENQ' : 'HVS-RQ';
    const [created] = await db
      .insert(serviceRequests)
      .values({
        bookingRef: makeRef(prefix),
        clientMutationId: d.clientMutationId || null,
        customerId: customer.id,
        requestKind: d.requestKind,
        fullName: customer.fullName,
        phone: customer.phone || 'Not provided',
        email: customer.email || req.appUser!.email,
        location: d.location,
        animalName: d.animalName?.trim() || null,
        animalType: d.animalType,
        animalCount: d.animalCount,
        serviceType: d.serviceType,
        urgency: d.urgency,
        preferredContactMethod: d.preferredContactMethod,
        preferredDate: d.preferredDate || null,
        notes: d.notes || null,
        photoUrl: safeMediaUrl(d.photoUrl),
        status: 'pending',
      })
      .returning();

    if (d.requestKind === 'on_call' || d.urgency === 'urgent' || d.urgency === 'emergency') {
      safeCreateNotification({
        dedupeKey: `staff:emerg_req:${created.id}`,
        recipientType: 'staff_role',
        requiredPermission: 'appointments.view',
        category: 'emergency_request',
        severity: d.urgency === 'emergency' ? 'urgent' : 'warning',
        title: `${d.urgency === 'emergency' ? 'EMERGENCY' : 'On-Call'} Request (${created.bookingRef})`,
        body: `${customer.fullName} requested ${d.serviceType} (${d.urgency}) at ${d.location}.`,
        isConfidentialClinical: true,
        entityType: 'service_request',
        entityId: created.id,
        actionModule: 'appointments',
      });
    }
    safeCreateNotification({
      dedupeKey: `cust:req_received:${created.id}`,
      recipientType: 'customer',
      recipientCustomerId: customer.id,
      category: 'on_call_update',
      severity: 'info',
      title: `Service Request Received (${created.bookingRef})`,
      body: `Your ${d.requestKind.replace('_', ' ')} request ${created.bookingRef} has been submitted and is awaiting staff review.`,
      isConfidentialClinical: true,
      entityType: 'service_request',
      entityId: created.id,
      actionModule: 'appointments',
    });
    res.status(201).json({ request: created, duplicate: false });
  } catch (err) {
    console.error('Customer service request failed:', err);
    res.status(500).json({ error: 'Unable to submit your request.' });
  }
});

// --- Customer Finance (Read-Only Invoices, Receipts, Payments, Balances) ---
router.get('/customer/finance', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const [invRows, payRows] = await Promise.all([
      db
        .select()
        .from(invoices)
        .where(eq(invoices.customerId, customer.id))
        .orderBy(desc(invoices.createdAt)),
      db
        .select({
          id: payments.id,
          paymentNumber: payments.paymentNumber,
          invoiceId: payments.invoiceId,
          paymentDate: payments.paymentDate,
          amountUgx: payments.amountUgx,
          paymentMethod: payments.paymentMethod,
          reference: payments.reference,
          verificationStatus: payments.verificationStatus,
          isReversal: payments.isReversal,
          notes: payments.notes,
          createdAt: payments.createdAt,
        })
        .from(payments)
        .where(eq(payments.customerId, customer.id))
        .orderBy(desc(payments.createdAt)),
    ]);

    const invIds = invRows.map((i) => i.id);
    const invItems =
      invIds.length > 0
        ? await db.select().from(invoiceItems).where(inArray(invoiceItems.invoiceId, invIds))
        : [];
    const itemsByInv = new Map<number, typeof invItems>();
    const invNumMap = new Map(invRows.map((i) => [i.id, i.invoiceNumber]));
    for (const item of invItems) {
      const list = itemsByInv.get(item.invoiceId) ?? [];
      list.push(item);
      itemsByInv.set(item.invoiceId, list);
    }

    const mappedInvoices = invRows.map((inv) => {
      const out =
        inv.isReversed || inv.status === 'void'
          ? 0
          : Number(inv.outstandingUgx);
      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceType: inv.invoiceType,
        consultationId: inv.consultationId,
        issueDate: inv.issueDate,
        dueDate: inv.dueDate,
        subtotalUgx: inv.subtotalUgx,
        discountUgx: inv.discountUgx,
        taxRatePct: inv.taxRatePct,
        taxUgx: inv.taxUgx,
        totalUgx: inv.totalUgx,
        amountPaidUgx: inv.amountPaidUgx,
        outstandingUgx: String(out),
        paymentMethod: inv.paymentMethod,
        status: inv.status,
        isReversed: inv.isReversed,
        notes: inv.notes,
        items: (itemsByInv.get(inv.id) ?? []).map((it) => ({
          id: it.id,
          description: it.description,
          revenueStream: it.revenueStream,
          quantity: it.quantity,
          unitPriceUgx: it.unitPriceUgx,
          discountUgx: it.discountUgx,
          lineTotalUgx: it.lineTotalUgx,
        })),
      };
    });

    const outstandingBalanceUgx = mappedInvoices.reduce(
      (sum, i) => sum + (Number(i.outstandingUgx) || 0),
      0,
    );
    const totalPaidUgx = payRows
      .filter((p) => p.verificationStatus === 'verified')
      .reduce((sum, p) => sum + (Number(p.amountUgx) || 0), 0);
    const pendingVerificationUgx = payRows
      .filter((p) => p.verificationStatus === 'unverified' && !p.isReversal)
      .reduce((sum, p) => sum + (Number(p.amountUgx) || 0), 0);

    res.json({
      customer: {
        id: customer.id,
        fullName: customer.fullName,
        phone: customer.phone,
        email: customer.email,
        location: customer.location,
        customerType: customer.customerType,
      },
      summary: {
        totalInvoicedUgx: mappedInvoices
          .filter((i) => !i.isReversed && i.status !== 'void')
          .reduce((s, i) => s + (Number(i.totalUgx) || 0), 0),
        totalPaidUgx,
        pendingVerificationUgx,
        outstandingBalanceUgx,
      },
      invoices: mappedInvoices,
      payments: payRows.map((p) => ({
        ...p,
        invoiceNumber: p.invoiceId ? (invNumMap.get(p.invoiceId) ?? null) : null,
      })),
    });
  } catch (err) {
    console.error('Customer finance fetch failed:', err);
    res.status(500).json({ error: 'Unable to load your invoices and payment history.' });
  }
});

// --- Customer Notifications ---
router.get('/customer/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const customer = await ensureApprovedCustomer(req, res);
    if (!customer) return;
    const myAnimals = await db.select().from(animals).where(eq(animals.customerId, customer.id));
    const animalIds = myAnimals.map((a) => a.id);
    const animalNameMap = new Map(myAnimals.map((a) => [a.id, a.tagOrName]));

    const [myAppointments, myInvoices, myPayments, vaxRows, dwRows, fuRows] = await Promise.all([
      db.select().from(appointments).where(eq(appointments.customerId, customer.id)),
      db.select().from(invoices).where(eq(invoices.customerId, customer.id)),
      db.select().from(payments).where(eq(payments.customerId, customer.id)).orderBy(desc(payments.createdAt)).limit(20),
      animalIds.length > 0 ? db.select().from(vaccinations).where(inArray(vaccinations.animalId, animalIds)).orderBy(desc(vaccinations.dateAdministered)) : Promise.resolve([]),
      animalIds.length > 0 ? db.select().from(dewormings).where(inArray(dewormings.animalId, animalIds)).orderBy(desc(dewormings.dateAdministered)) : Promise.resolve([]),
      animalIds.length > 0 ? db.select().from(followUpVisits).where(inArray(followUpVisits.animalId, animalIds)) : Promise.resolve([]),
    ]);

    const notifications = buildCustomerNotifications({
      upcomingAppointments: myAppointments,
      vaccinations: newestPer(vaxRows, (v) => `${v.animalId}:${v.vaccineName.toLowerCase()}`).map((v) => ({
        id: v.id,
        animalName: animalNameMap.get(v.animalId) ?? 'Animal',
        vaccineName: v.vaccineName,
        nextDueDate: v.nextDueDate,
      })),
      dewormings: newestPer(dwRows, (d) => d.animalId).map((d) => ({
        id: d.id,
        animalName: animalNameMap.get(d.animalId) ?? 'Animal',
        productName: d.productName,
        nextDueDate: d.nextDueDate,
      })),
      followUps: fuRows.map((f) => ({
        id: f.id,
        animalName: animalNameMap.get(f.animalId) ?? 'Animal',
        dueDate: f.dueDate,
        reason: f.reason,
        status: f.status,
      })),
      invoices: myInvoices.map((i) => ({
        id: i.id,
        invoiceNumber: i.invoiceNumber,
        outstandingUgx: i.outstandingUgx,
        dueDate: i.dueDate,
        status: i.status,
        isReversed: i.isReversed,
      })),
      payments: myPayments.map((p) => ({
        id: p.id,
        paymentNumber: p.paymentNumber,
        amountUgx: p.amountUgx,
        paymentDate: p.paymentDate,
        verificationStatus: p.verificationStatus,
        isReversal: p.isReversal,
      })),
    });

    res.json({ notifications });
  } catch (err) {
    console.error('Customer notifications failed:', err);
    res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

export default router;
