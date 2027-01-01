/**
 * @fileoverview Phase 5 API routes: public appointment booking, slot availability checking,
 * booking reference lookup, contact form submissions, and staff triage/management endpoints.
 *
 * Key business rules:
 * - Only `pending`, `confirmed`, and `rescheduled` appointments occupy a time slot
 *   (`ACTIVE_BOOKING_STATUSES`), preventing double-booking across concurrent requests.
 * - Offline submissions carry `clientMutationId` for idempotent retry handling.
 * - Automated email/SMS providers are optional; when unset, WhatsApp links (`wa.me`)
 *   provide direct confirmation fallback for Uganda phone numbers.
 */
import { clinicToday } from '../lib/clinic-date.ts';
import crypto from 'crypto';
import express from 'express';
import { and, desc, eq, inArray, ne } from 'drizzle-orm';
import { z } from 'zod';
import path from 'path';
import { db } from '../db/index.ts';
import { appointments, contactMessages, serviceRequests, users } from '../db/schema.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import { APPOINTMENT_TIME_SLOTS } from '../types/domain.ts';
import { safeCreateNotification } from '../lib/notifications.ts';

const router = express.Router();

const ACTIVE_BOOKING_STATUSES = ['pending', 'approved', 'confirmed', 'rescheduled', 'in_progress'] as const;
const VALID_TIME_SLOTS = new Set<string>(APPOINTMENT_TIME_SLOTS.map((s) => s.value));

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

function generateBookingRef(prefix: string, dateStr?: string): string {
  const compactDate = (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? dateStr
    : clinicToday()
  ).replace(/-/g, '');
  const randomPart = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${compactDate}-${randomPart}`;
}

function normalizePhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

function getNotificationChannelStatus() {
  const emailConfigured = Boolean(process.env['SMTP_HOST'] || process.env['RESEND_API_KEY']);
  const smsConfigured = Boolean(process.env['SMS_API_KEY'] || process.env['AFRICAS_TALKING_API_KEY']);
  return {
    emailConfigured,
    smsConfigured,
    whatsappReady: true,
    note:
      emailConfigured || smsConfigured
        ? 'Automated notification channels are active where configured.'
        : 'Automated email and SMS providers are not configured yet. Please keep your booking reference and use WhatsApp or phone to follow up directly.',
  };
}

function buildWhatsappConfirmationUrl(phone: string, text: string): string {
  let digits = normalizePhoneDigits(phone);
  if (digits.startsWith('0') && digits.length === 10) {
    digits = `256${digits.slice(1)}`;
  }
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

const createAppointmentSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  customerName: z.string().trim().min(2, 'Please provide your full name').max(120),
  phone: z.string().trim().min(7, 'Please provide a valid phone number').max(30),
  email: z
    .string()
    .trim()
    .email('Please enter a valid email address')
    .max(160)
    .optional()
    .or(z.literal(''))
    .nullable(),
  animalName: z.string().trim().min(1, 'Please enter an animal name or ID').max(100),
  animalSpecies: z.string().trim().min(2, 'Please select an animal species').max(60),
  breed: z.string().trim().max(100).optional().nullable(),
  animalAge: z.string().trim().max(60).optional().nullable(),
  serviceType: z.string().trim().min(2, 'Please choose a service').max(140),
  appointmentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Please choose a valid appointment date (YYYY-MM-DD)'),
  appointmentTime: z
    .string()
    .trim()
    .refine((val) => VALID_TIME_SLOTS.has(val), 'Please select a valid appointment time slot'),
  location: z.string().trim().min(2, 'Please enter your location').max(200),
  description: z
    .string()
    .trim()
    .min(5, 'Please briefly describe your concern')
    .max(2000),
  additionalInfo: z.string().trim().max(1500).optional().nullable(),
  photoUrl: z.string().trim().max(500).optional().nullable(),
});

const updateAppointmentSchema = z.object({
  status: z
    .enum([
      'pending',
      'approved',
      'confirmed',
      'rescheduled',
      'in_progress',
      'completed',
      'cancelled',
      'declined',
      'no_show',
    ])
    .optional(),
  appointmentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date format')
    .optional(),
  appointmentTime: z
    .string()
    .trim()
    .refine((val) => VALID_TIME_SLOTS.has(val), 'Invalid time slot')
    .optional(),
  staffNotes: z.string().trim().max(2000).optional().nullable(),
  declineReason: z.string().trim().max(1000).optional().nullable(),
  assignedUserId: z.number().int().positive().nullable().optional(),
  markArrived: z.boolean().optional(),
  markCompleted: z.boolean().optional(),
});

const staffCreateAppointmentSchema = createAppointmentSchema.extend({
  customerId: z.number().int().positive().nullable().optional(),
  status: z.enum(['pending', 'approved', 'confirmed']).optional().default('confirmed'),
  assignedUserId: z.number().int().positive().nullable().optional(),
  staffNotes: z.string().trim().max(2000).optional().nullable(),
});

const createContactSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  fullName: z.string().trim().min(2, 'Please enter your full name').max(120),
  phone: z.string().trim().min(7, 'Please enter a valid phone number').max(30),
  email: z
    .string()
    .trim()
    .email('Please enter a valid email address')
    .max(160)
    .optional()
    .or(z.literal(''))
    .nullable(),
  subject: z.string().trim().min(2, 'Please enter a subject').max(160),
  message: z.string().trim().min(10, 'Please enter a brief message (at least 10 characters)').max(3000),
});

const updateServiceRequestSchema = z.object({
  status: z.enum(['pending', 'accepted', 'scheduled', 'completed', 'declined', 'cancelled']).optional(),
  staffNotes: z.string().trim().max(2000).optional().nullable(),
  declineReason: z.string().trim().max(1000).optional().nullable(),
  assignedUserId: z.number().int().positive().nullable().optional(),
});

const requireAppointmentView = requirePermission(['appointments.view', 'appointments.manage']);
const requireAppointmentManage = requirePermission('appointments.manage');

// --- Public Availability Check ---
router.get('/public/appointments/availability', async (req, res) => {
  const date = typeof req.query['date'] === 'string' ? req.query['date'].trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    res.status(400).json({ error: 'Please supply a valid date (YYYY-MM-DD).' });
    return;
  }

  try {
    const takenRows = await db
      .select({
        appointmentTime: appointments.appointmentTime,
        status: appointments.status,
      })
      .from(appointments)
      .where(
        and(
          eq(appointments.appointmentDate, date),
          inArray(appointments.status, [...ACTIVE_BOOKING_STATUSES]),
        ),
      );

    const bookedSlots = Array.from(new Set(takenRows.map((r) => r.appointmentTime)));
    res.json({
      date,
      slots: APPOINTMENT_TIME_SLOTS.map((slot) => ({
        ...slot,
        available: !bookedSlots.includes(slot.value),
      })),
      bookedSlots,
    });
  } catch (error) {
    console.error('Failed to check appointment availability:', error);
    res.status(500).json({ error: 'Unable to check slot availability right now.' });
  }
});

// --- Public Appointment Lookup (requires matching booking ref + phone digits) ---
router.get('/public/appointments/lookup', async (req, res) => {
  const ref = typeof req.query['ref'] === 'string' ? req.query['ref'].trim().toUpperCase() : '';
  const phone = typeof req.query['phone'] === 'string' ? req.query['phone'].trim() : '';

  if (ref.length < 6 || normalizePhoneDigits(phone).length < 7) {
    res.status(400).json({ error: 'Please enter both your booking reference and phone number.' });
    return;
  }

  try {
    const inputDigits = normalizePhoneDigits(phone);
    const matchesDigits = (stored: string) => {
      const s = normalizePhoneDigits(stored);
      return s === inputDigits || s.endsWith(inputDigits.slice(-9)) || inputDigits.endsWith(s.slice(-9));
    };

    const apptRows = await db
      .select({
        bookingRef: appointments.bookingRef,
        customerName: appointments.customerName,
        phone: appointments.phone,
        animalName: appointments.animalName,
        animalSpecies: appointments.animalSpecies,
        serviceType: appointments.serviceType,
        appointmentDate: appointments.appointmentDate,
        appointmentTime: appointments.appointmentTime,
        location: appointments.location,
        status: appointments.status,
        staffNotes: appointments.staffNotes,
        declineReason: appointments.declineReason,
        assignedToName: appointments.assignedToName,
        photoUrl: appointments.photoUrl,
        createdAt: appointments.createdAt,
        updatedAt: appointments.updatedAt,
      })
      .from(appointments)
      .where(eq(appointments.bookingRef, ref))
      .limit(1);

    if (apptRows.length > 0 && matchesDigits(apptRows[0].phone)) {
      const row = apptRows[0];
      res.json({
        kind: 'appointment',
        record: {
          bookingRef: row.bookingRef,
          customerName: row.customerName,
          animalName: row.animalName,
          animalSpecies: row.animalSpecies,
          serviceType: row.serviceType,
          appointmentDate: row.appointmentDate,
          appointmentTime: row.appointmentTime,
          location: row.location,
          status: row.status,
          declineReason: row.declineReason,
          assignedToName: row.assignedToName,
          photoUrl: row.photoUrl,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        },
      });
      return;
    }

    const reqRows = await db
      .select({
        bookingRef: serviceRequests.bookingRef,
        fullName: serviceRequests.fullName,
        phone: serviceRequests.phone,
        animalName: serviceRequests.animalName,
        animalType: serviceRequests.animalType,
        serviceType: serviceRequests.serviceType,
        preferredDate: serviceRequests.preferredDate,
        location: serviceRequests.location,
        status: serviceRequests.status,
        declineReason: serviceRequests.declineReason,
        assignedToName: serviceRequests.assignedToName,
        urgency: serviceRequests.urgency,
        requestKind: serviceRequests.requestKind,
        createdAt: serviceRequests.createdAt,
      })
      .from(serviceRequests)
      .where(eq(serviceRequests.bookingRef, ref))
      .limit(1);

    if (reqRows.length > 0 && matchesDigits(reqRows[0].phone)) {
      const row = reqRows[0];
      res.json({
        kind: row.requestKind || 'service_request',
        record: {
          bookingRef: row.bookingRef,
          customerName: row.fullName,
          animalName: row.animalName ?? undefined,
          animalSpecies: row.animalType,
          serviceType: row.serviceType,
          appointmentDate: row.preferredDate,
          location: row.location,
          status: row.status,
          urgency: row.urgency,
          declineReason: row.declineReason,
          assignedToName: row.assignedToName,
          createdAt: row.createdAt,
        },
      });
      return;
    }

    res.status(404).json({
      error: 'No matching booking was found for that reference and phone number.',
    });
  } catch (error) {
    console.error('Failed to look up booking reference:', error);
    res.status(500).json({ error: 'Unable to check booking status right now.' });
  }
});

// --- Public Appointment Booking (no portal account required) ---
router.post('/public/appointments', async (req, res) => {
  const parsed = createAppointmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please check the highlighted appointment fields.',
      issues: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const data = parsed.data;
  const todayIso = clinicToday();
  if (data.appointmentDate < todayIso) {
    res.status(400).json({ error: 'Please select today or a future appointment date.' });
    return;
  }

  try {
    if (data.clientMutationId) {
      const existing = await db
        .select()
        .from(appointments)
        .where(eq(appointments.clientMutationId, data.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({
          appointment: existing[0],
          duplicate: true,
          message: 'Your appointment request has already been received and is awaiting review.',
          notifications: getNotificationChannelStatus(),
        });
        return;
      }
    }

    const result = await db.transaction(async (tx) => {
      const conflict = await tx
        .select({ id: appointments.id, bookingRef: appointments.bookingRef })
        .from(appointments)
        .where(
          and(
            eq(appointments.appointmentDate, data.appointmentDate),
            eq(appointments.appointmentTime, data.appointmentTime),
            inArray(appointments.status, [...ACTIVE_BOOKING_STATUSES]),
          ),
        )
        .limit(1);

      if (conflict.length > 0) {
        return { conflict: true as const };
      }

      const bookingRef = generateBookingRef('HVS', data.appointmentDate);
      const [created] = await tx
        .insert(appointments)
        .values({
          bookingRef,
          clientMutationId: data.clientMutationId ?? null,
          customerName: data.customerName,
          phone: data.phone,
          email: data.email ? data.email.trim() : null,
          animalName: data.animalName,
          animalSpecies: data.animalSpecies,
          breed: data.breed || null,
          animalAge: data.animalAge || null,
          serviceType: data.serviceType,
          appointmentDate: data.appointmentDate,
          appointmentTime: data.appointmentTime,
          location: data.location,
          description: data.description,
          additionalInfo: data.additionalInfo || null,
          photoUrl: safeMediaUrl(data.photoUrl),
          status: 'pending',
        })
        .returning();

      return { conflict: false as const, appointment: created };
    });

    if (result.conflict) {
      res.status(409).json({
        error:
          'That date and time slot is already booked or pending review. Please select another available time.',
      });
      return;
    }

    const appt = result.appointment;
    const whatsappText = `Hello Hope Veterinary Services, I submitted an appointment request.\nRef: ${appt.bookingRef}\nName: ${appt.customerName}\nAnimal: ${appt.animalName} (${appt.animalSpecies})\nService: ${appt.serviceType}\nPreferred Date: ${appt.appointmentDate} at ${appt.appointmentTime}\nLocation: ${appt.location}`;

    safeCreateNotification({
      dedupeKey: `staff:new_appt:${appt.id}`,
      recipientType: 'staff_role',
      requiredPermission: 'appointments.view',
      category: 'new_appointment',
      severity: 'warning',
      title: `New Appointment Request (${appt.bookingRef})`,
      body: `${appt.customerName} requested a ${appt.serviceType} visit for ${appt.animalName} on ${appt.appointmentDate} at ${appt.appointmentTime}.`,
      entityType: 'appointment',
      entityId: appt.id,
      actionModule: 'appointments',
    });

    res.status(201).json({
      appointment: appt,
      duplicate: false,
      message:
        'Your appointment request has been submitted and is pending confirmation from Hope Veterinary Services. It is not confirmed until our team approves it.',
      whatsappShareUrl: `https://wa.me/256766781392?text=${encodeURIComponent(whatsappText)}`,
      notifications: getNotificationChannelStatus(),
    });
  } catch (error) {
    console.error('Failed to create appointment:', error);
    res.status(500).json({
      error: 'Unable to submit your appointment right now. Please call +256766781392.',
    });
  }
});

// --- Public Contact Form ---
router.post('/public/contact', async (req, res) => {
  const parsed = createContactSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please check the highlighted contact fields.',
      issues: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const data = parsed.data;
  try {
    if (data.clientMutationId) {
      const existing = await db
        .select()
        .from(contactMessages)
        .where(eq(contactMessages.clientMutationId, data.clientMutationId))
        .limit(1);
      if (existing.length > 0) {
        res.status(200).json({ contactMessage: existing[0], duplicate: true });
        return;
      }
    }

    const [created] = await db
      .insert(contactMessages)
      .values({
        clientMutationId: data.clientMutationId ?? null,
        fullName: data.fullName,
        phone: data.phone,
        email: data.email ? data.email.trim() : null,
        subject: data.subject,
        message: data.message,
        status: 'new',
      })
      .returning();

    res.status(201).json({
      contactMessage: created,
      duplicate: false,
      message: 'Thank you for contacting Hope Veterinary Services. Our team will respond as soon as possible.',
      notifications: getNotificationChannelStatus(),
    });
  } catch (error) {
    console.error('Failed to save contact message:', error);
    res.status(500).json({
      error: 'Unable to send your message right now. Please call +256766781392.',
    });
  }
});

// --- Admin Appointment Management ---
function buildAppointmentWhatsappMessage(row: typeof appointments.$inferSelect): string {
  if (row.status === 'confirmed') {
    return `Hello ${row.customerName}, your appointment (${row.bookingRef}) with Hope Veterinary Services for ${row.animalName} is CONFIRMED for ${row.appointmentDate} at ${row.appointmentTime}. Location: ${row.location}. Call +256766781392 for any changes.`;
  }
  if (row.status === 'approved') {
    return `Hello ${row.customerName}, your appointment request (${row.bookingRef}) with Hope Veterinary Services for ${row.animalName} on ${row.appointmentDate} at ${row.appointmentTime} has been APPROVED. We will confirm final arrival details shortly.`;
  }
  if (row.status === 'rescheduled') {
    return `Hello ${row.customerName}, your appointment (${row.bookingRef}) with Hope Veterinary Services has been rescheduled to ${row.appointmentDate} at ${row.appointmentTime}. Please confirm if this time works for you.`;
  }
  if (row.status === 'declined') {
    return `Hello ${row.customerName}, we regret that we are unable to accept your appointment request (${row.bookingRef}) for ${row.appointmentDate} at ${row.appointmentTime}.${row.declineReason ? ` Reason: ${row.declineReason}.` : ''} Please call +256766781392 to arrange another time.`;
  }
  if (row.status === 'in_progress') {
    return `Hello ${row.customerName}, your visit (${row.bookingRef}) for ${row.animalName} is now IN PROGRESS with Hope Veterinary Services.`;
  }
  return `Hello ${row.customerName}, regarding your appointment (${row.bookingRef}) with Hope Veterinary Services for ${row.animalName} on ${row.appointmentDate} at ${row.appointmentTime} (status: ${row.status.replace('_', ' ')}).`;
}

router.get(
  '/admin/appointments/assignees',
  requireAuth,
  requireAppointmentView,
  async (_req: AuthRequest, res) => {
    try {
      const staff = await db
        .select({
          id: users.id,
          fullName: users.fullName,
          email: users.email,
          roleSlug: users.roleSlug,
          jobTitle: users.jobTitle,
        })
        .from(users)
        .where(and(eq(users.isActive, true), ne(users.roleSlug, 'customer')))
        .orderBy(users.fullName);
      res.json({
        assignees: staff.map((u) => ({
          id: u.id,
          name: u.fullName?.trim() || u.email,
          roleSlug: u.roleSlug,
          jobTitle: u.jobTitle,
        })),
      });
    } catch (error) {
      console.error('Failed to load assignees:', error);
      res.status(500).json({ error: 'Unable to load staff list.' });
    }
  },
);

router.get(
  '/admin/appointments',
  requireAuth,
  requireAppointmentView,
  async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select()
        .from(appointments)
        .orderBy(desc(appointments.appointmentDate), desc(appointments.createdAt))
        .limit(300);

      // Compute live slot conflict map across active bookings (catches competing offline syncs)
      const slotBuckets = new Map<string, string[]>();
      for (const row of rows) {
        if ((ACTIVE_BOOKING_STATUSES as readonly string[]).includes(row.status)) {
          const key = `${row.appointmentDate}|${row.appointmentTime}`;
          const list = slotBuckets.get(key) ?? [];
          list.push(row.bookingRef);
          slotBuckets.set(key, list);
        }
      }

      res.json({
        appointments: rows.map((row) => {
          const key = `${row.appointmentDate}|${row.appointmentTime}`;
          const slotRefs = slotBuckets.get(key) ?? [];
          const otherRefs = slotRefs.filter((r) => r !== row.bookingRef);
          const computedConflict =
            (ACTIVE_BOOKING_STATUSES as readonly string[]).includes(row.status) && otherRefs.length > 0;
          return {
            ...row,
            hasConflict: Boolean(row.hasConflict || computedConflict),
            conflictNote:
              computedConflict
                ? `Scheduling conflict with ${otherRefs.join(', ')} on ${row.appointmentDate} at ${row.appointmentTime}.`
                : row.conflictNote,
            whatsappReplyUrl: buildWhatsappConfirmationUrl(
              row.phone,
              buildAppointmentWhatsappMessage(row),
            ),
          };
        }),
        notifications: getNotificationChannelStatus(),
      });
    } catch (error) {
      console.error('Failed to load appointments:', error);
      res.status(500).json({ error: 'Unable to load appointments.' });
    }
  },
);

router.post(
  '/admin/appointments',
  requireAuth,
  requireAppointmentManage,
  async (req: AuthRequest, res) => {
    const parsed = staffCreateAppointmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Please check the appointment details.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }
    const data = parsed.data;
    try {
      let assignedToName: string | null = null;
      if (data.assignedUserId) {
        const [assignee] = await db
          .select({ fullName: users.fullName, email: users.email })
          .from(users)
          .where(eq(users.id, data.assignedUserId))
          .limit(1);
        assignedToName = assignee ? assignee.fullName?.trim() || assignee.email : null;
      }

      const result = await db.transaction(async (tx) => {
        const conflict = await tx
          .select({ bookingRef: appointments.bookingRef })
          .from(appointments)
          .where(
            and(
              eq(appointments.appointmentDate, data.appointmentDate),
              eq(appointments.appointmentTime, data.appointmentTime),
              inArray(appointments.status, [...ACTIVE_BOOKING_STATUSES]),
            ),
          )
          .limit(1);
        if (conflict.length > 0) {
          return { conflict: true as const, conflictRef: conflict[0].bookingRef };
        }

        const bookingRef = generateBookingRef('HVS', data.appointmentDate);
        const now = new Date();
        const [created] = await tx
          .insert(appointments)
          .values({
            bookingRef,
            clientMutationId: data.clientMutationId ?? null,
            customerId: data.customerId ?? null,
            customerName: data.customerName,
            phone: data.phone,
            email: data.email ? data.email.trim() : null,
            animalName: data.animalName,
            animalSpecies: data.animalSpecies,
            breed: data.breed || null,
            animalAge: data.animalAge || null,
            serviceType: data.serviceType,
            appointmentDate: data.appointmentDate,
            appointmentTime: data.appointmentTime,
            location: data.location,
            description: data.description,
            additionalInfo: data.additionalInfo || null,
            photoUrl: safeMediaUrl(data.photoUrl),
            status: data.status,
            staffNotes: data.staffNotes || null,
            assignedUserId: data.assignedUserId ?? null,
            assignedToName,
            confirmedAt: data.status === 'confirmed' ? now : null,
            confirmedByUserId: data.status === 'confirmed' ? (req.appUser?.id ?? null) : null,
          })
          .returning();
        return { conflict: false as const, appointment: created };
      });

      if (result.conflict) {
        res.status(409).json({
          error: `Slot already occupied by booking ${result.conflictRef}. Please select another date or time.`,
        });
        return;
      }

      const row = result.appointment;
      res.status(201).json({
        appointment: {
          ...row,
          whatsappReplyUrl: buildWhatsappConfirmationUrl(row.phone, buildAppointmentWhatsappMessage(row)),
        },
      });
    } catch (error) {
      console.error('Failed to create staff appointment:', error);
      res.status(500).json({ error: 'Unable to schedule appointment.' });
    }
  },
);

router.patch(
  '/admin/appointments/:id',
  requireAuth,
  requireAppointmentManage,
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid appointment ID.' });
      return;
    }

    const parsed = updateAppointmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid appointment update.',
        issues: parsed.error.flatten().fieldErrors,
      });
      return;
    }

    try {
      let resolvedAssigneeName: string | null | undefined = undefined;
      if (parsed.data.assignedUserId !== undefined) {
        if (parsed.data.assignedUserId === null) {
          resolvedAssigneeName = null;
        } else {
          const [assignee] = await db
            .select({ fullName: users.fullName, email: users.email })
            .from(users)
            .where(eq(users.id, parsed.data.assignedUserId))
            .limit(1);
          if (!assignee) {
            res.status(400).json({ error: 'Assigned staff member not found.' });
            return;
          }
          resolvedAssigneeName = assignee.fullName?.trim() || assignee.email;
        }
      }

      const outcome = await db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(appointments)
          .where(eq(appointments.id, id))
          .limit(1);

        if (existingRows.length === 0) {
          return { kind: 'not_found' as const };
        }

        const current = existingRows[0];
        const nextStatus = parsed.data.status ?? current.status;
        const nextDate = parsed.data.appointmentDate ?? current.appointmentDate;
        const nextTime = parsed.data.appointmentTime ?? current.appointmentTime;

        const isNextActive = (ACTIVE_BOOKING_STATUSES as readonly string[]).includes(nextStatus);
        if (isNextActive) {
          const conflict = await tx
            .select({ id: appointments.id, bookingRef: appointments.bookingRef })
            .from(appointments)
            .where(
              and(
                ne(appointments.id, id),
                eq(appointments.appointmentDate, nextDate),
                eq(appointments.appointmentTime, nextTime),
                inArray(appointments.status, [...ACTIVE_BOOKING_STATUSES]),
              ),
            )
            .limit(1);

          if (conflict.length > 0) {
            return {
              kind: 'conflict' as const,
              conflictRef: conflict[0].bookingRef,
            };
          }
        }

        const now = new Date();
        const patch: Record<string, unknown> = {
          status: nextStatus,
          appointmentDate: nextDate,
          appointmentTime: nextTime,
          hasConflict: false,
          conflictNote: null,
          updatedAt: now,
        };
        if (parsed.data.staffNotes !== undefined) {
          patch['staffNotes'] = parsed.data.staffNotes || null;
        }
        if (parsed.data.declineReason !== undefined) {
          patch['declineReason'] = parsed.data.declineReason || null;
        }
        if (parsed.data.assignedUserId !== undefined) {
          patch['assignedUserId'] = parsed.data.assignedUserId;
          patch['assignedToName'] = resolvedAssigneeName;
        }
        if (
          (nextStatus === 'confirmed' || nextStatus === 'approved') &&
          !current.confirmedAt
        ) {
          patch['confirmedAt'] = now;
          patch['confirmedByUserId'] = req.appUser?.id ?? null;
        }
        if (parsed.data.markArrived || (nextStatus === 'in_progress' && !current.arrivedAt)) {
          patch['arrivedAt'] = current.arrivedAt ?? now;
        }
        if (parsed.data.markCompleted || (nextStatus === 'completed' && !current.completedAt)) {
          patch['completedAt'] = current.completedAt ?? now;
        }

        const [updated] = await tx
          .update(appointments)
          .set(patch)
          .where(eq(appointments.id, id))
          .returning();

        return { kind: 'ok' as const, appointment: updated };
      });

      if (outcome.kind === 'not_found') {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }
      if (outcome.kind === 'conflict') {
        res.status(409).json({
          error: `Slot already occupied by booking ${outcome.conflictRef}. Please choose another date or time.`,
        });
        return;
      }

      const row = outcome.appointment;
      if (row.customerId) {
        const cat =
          row.status === 'cancelled' || row.status === 'declined'
            ? 'appointment_cancelled'
            : row.status === 'rescheduled'
              ? 'appointment_rescheduled'
              : 'appointment_confirmed';
        const label =
          cat === 'appointment_cancelled'
            ? 'Appointment Cancelled'
            : cat === 'appointment_rescheduled'
              ? 'Appointment Rescheduled'
              : 'Appointment Confirmed';
        safeCreateNotification({
          recipientType: 'customer',
          recipientCustomerId: row.customerId,
          category: cat,
          severity: cat === 'appointment_cancelled' ? 'warning' : 'info',
          title: `${label} (${row.bookingRef})`,
          body: `Your appointment ${row.bookingRef} for ${row.animalName} is now ${row.status} — ${row.appointmentDate} at ${row.appointmentTime}.${row.declineReason ? ` Note: ${row.declineReason}` : ''}`,
          entityType: 'appointment',
          entityId: row.id,
          actionModule: 'appointments',
          createdByUserId: req.appUser?.id ?? null,
          createdByName: req.appUser?.fullName || req.appUser?.email || 'Clinic Staff',
          requestedChannels: ['email', 'sms', 'whatsapp'],
        });
      }
      res.json({
        appointment: {
          ...row,
          whatsappReplyUrl: buildWhatsappConfirmationUrl(
            row.phone,
            buildAppointmentWhatsappMessage(row),
          ),
        },
        notifications: getNotificationChannelStatus(),
      });
    } catch (error) {
      console.error('Failed to update appointment:', error);
      res.status(500).json({ error: 'Unable to update appointment.' });
    }
  },
);

// --- Admin Service Request Management (On-Call & Enquiries) ---
router.patch(
  '/admin/service-requests/:id',
  requireAuth,
  requireAppointmentManage,
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid request ID.' });
      return;
    }

    const parsed = updateServiceRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid service request update.' });
      return;
    }

    try {
      const now = new Date();
      const patch: Record<string, unknown> = { updatedAt: now };
      if (parsed.data.status !== undefined) {
        patch['status'] = parsed.data.status;
        if (parsed.data.status !== 'pending') {
          patch['respondedAt'] = now;
        }
      }
      if (parsed.data.staffNotes !== undefined) {
        patch['staffNotes'] = parsed.data.staffNotes || null;
      }
      if (parsed.data.declineReason !== undefined) {
        patch['declineReason'] = parsed.data.declineReason || null;
      }
      if (parsed.data.assignedUserId !== undefined) {
        if (parsed.data.assignedUserId === null) {
          patch['assignedUserId'] = null;
          patch['assignedToName'] = null;
        } else {
          const [assignee] = await db
            .select({ fullName: users.fullName, email: users.email })
            .from(users)
            .where(eq(users.id, parsed.data.assignedUserId))
            .limit(1);
          if (!assignee) {
            res.status(400).json({ error: 'Assigned staff member not found.' });
            return;
          }
          patch['assignedUserId'] = parsed.data.assignedUserId;
          patch['assignedToName'] = assignee.fullName?.trim() || assignee.email;
        }
      }

      const [updated] = await db
        .update(serviceRequests)
        .set(patch)
        .where(eq(serviceRequests.id, id))
        .returning();

      if (!updated) {
        res.status(404).json({ error: 'Service request not found.' });
        return;
      }

      if (updated.customerId) {
        safeCreateNotification({
          recipientType: 'customer',
          recipientCustomerId: updated.customerId,
          category: 'on_call_update',
          severity: updated.status === 'cancelled' ? 'warning' : 'info',
          title: `On-Call Request Update (${updated.bookingRef})`,
          body: `Your service request ${updated.bookingRef} status is now "${updated.status}".${updated.assignedToName ? ` Assigned to: ${updated.assignedToName}.` : ''}${updated.declineReason ? ` Reason: ${updated.declineReason}` : ''}`,
          isConfidentialClinical: true,
          entityType: 'service_request',
          entityId: updated.id,
          actionModule: 'appointments',
          createdByUserId: req.appUser?.id ?? null,
          createdByName: req.appUser?.fullName || req.appUser?.email || 'Clinic Staff',
          requestedChannels: ['email', 'sms', 'whatsapp'],
        });
      }

      res.json({ request: updated });
    } catch (error) {
      console.error('Failed to update service request:', error);
      res.status(500).json({ error: 'Unable to update service request.' });
    }
  },
);

// --- Admin Contact Messages ---
router.get(
  '/admin/contact-messages',
  requireAuth,
  requireAppointmentView,
  async (_req: AuthRequest, res) => {
    try {
      const rows = await db
        .select()
        .from(contactMessages)
        .orderBy(desc(contactMessages.createdAt))
        .limit(150);
      res.json({ messages: rows });
    } catch (error) {
      console.error('Failed to fetch contact messages:', error);
      res.status(500).json({ error: 'Unable to load contact messages.' });
    }
  },
);

router.patch(
  '/admin/contact-messages/:id',
  requireAuth,
  requireAppointmentManage,
  async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid message ID.' });
      return;
    }
    const statusParsed = z.enum(['new', 'read', 'replied']).safeParse(req.body?.status);
    if (!statusParsed.success) {
      res.status(400).json({ error: 'Invalid message status.' });
      return;
    }
    try {
      const [updated] = await db
        .update(contactMessages)
        .set({ status: statusParsed.data })
        .where(eq(contactMessages.id, id))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Message not found.' });
        return;
      }
      res.json({ contactMessage: updated });
    } catch (error) {
      console.error('Failed to update contact message:', error);
      res.status(500).json({ error: 'Unable to update message status.' });
    }
  },
);

export default router;
