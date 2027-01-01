/**
 * @fileoverview Customer self-registration intake (offline sync) & Veterinarian Customer
 * Approval Dashboard routes.
 *
 * Security invariants:
 * - All `/api/vet/customer-approvals/*` endpoints strictly require `requireAuth` AND
 *   `requirePermission('customers.approve')` (granted ONLY to `admin` and `veterinarian`
 *   by default, separate from receptionists, assistants, cashiers, and customers).
 * - Public offline registration (`POST /api/public/customer-registrations`) NEVER accepts
 *   or stores passwords, enforces `approvalStatus: 'pending_approval'`, and checks for
 *   duplicate normalized phone numbers or email addresses.
 * - Every approval decision writes an immutable entry to `customer_approval_history` and
 *   an operational log in `staff_activity_logs`.
 * - Approvals can ONLY happen online via authenticated, server-verified endpoints.
 */
import express from 'express';
import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import { animals, customerApprovalHistory, customers } from '../db/schema.ts';
import { logStaffActivity } from '../db/users.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import { safeCreateNotification } from '../lib/notifications.ts';

const router = express.Router();

/** Normalizes Ugandan/international phone numbers to digits for duplicate matching. */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 10) {
    return `256${digits.slice(1)}`;
  }
  return digits;
}

function parseId(raw: string | string[] | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

const VALID_STATUS_FILTERS = [
  'pending_approval',
  'needs_info',
  'approved',
  'rejected',
  'suspended',
] as const;

/**
 * Public intake for offline-captured customer self-registrations.
 * Accepts non-sensitive registration details only (strictly rejects/ignores passwords)
 * and always creates the account with `approvalStatus: 'pending_approval'`.
 */
const offlineRegistrationSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  fullName: z.string().trim().min(2, 'Full name is required').max(120),
  phone: z.string().trim().min(7, 'Valid phone number is required').max(30),
  email: z.string().trim().email('Invalid email address').max(160).optional().or(z.literal('')).nullable(),
  location: z.string().trim().min(2, 'Address or location is required').max(200),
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

router.post('/public/customer-registrations', async (req, res) => {
  const parsed = offlineRegistrationSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Please complete all required registration fields and accept our policies.',
      issues: parsed.error.flatten().fieldErrors,
    });
    return;
  }

  const d = parsed.data;
  const phoneNorm = normalizePhone(d.phone);
  const cleanEmail = d.email ? d.email.trim().toLowerCase() : null;

  try {
    // Idempotency check for offline retries
    if (d.clientMutationId) {
      const existingByMut = await db
        .select({
          id: customers.id,
          approvalStatus: customers.approvalStatus,
          fullName: customers.fullName,
        })
        .from(customers)
        .where(eq(customers.clientMutationId, d.clientMutationId))
        .limit(1);
      if (existingByMut.length > 0) {
        res.status(200).json({
          registration: existingByMut[0],
          duplicate: true,
        });
        return;
      }
    }

    // Duplicate prevention across normalized phone and email
    const dupConditions = [];
    if (phoneNorm.length >= 7) {
      dupConditions.push(eq(customers.phoneNormalized, phoneNorm));
    }
    if (cleanEmail) {
      dupConditions.push(sql`lower(${customers.email}) = ${cleanEmail}`);
    }
    if (dupConditions.length > 0) {
      const existingDup = await db
        .select({ id: customers.id, approvalStatus: customers.approvalStatus })
        .from(customers)
        .where(or(...dupConditions))
        .limit(1);
      if (existingDup.length > 0) {
        res.status(409).json({
          error:
            'An account or registration request with this phone number or email already exists. Please sign in or contact Hope Veterinary Services.',
        });
        return;
      }
    }

    const now = new Date();
    const [created] = await db
      .insert(customers)
      .values({
        clientMutationId: d.clientMutationId ?? null,
        userId: null, // Unlinked until verified online sign-in / staff verification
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
        approvalStatus: 'pending_approval',
        contactVerified: false,
        registrationSource: 'offline_registration',
      })
      .returning({
        id: customers.id,
        fullName: customers.fullName,
        approvalStatus: customers.approvalStatus,
      });

    await db.insert(customerApprovalHistory).values({
      customerId: created.id,
      previousStatus: null,
      newStatus: 'pending_approval',
      action: 'offline_submitted',
      reason: 'Initial customer registration captured offline and submitted upon reconnection.',
      actorUserId: null,
      actorName: d.fullName,
      actorRole: 'applicant',
    });

    safeCreateNotification({
      dedupeKey: `staff:cust_reg:${created.id}`,
      recipientType: 'staff_role',
      requiredPermission: 'customers.approve',
      category: 'customer_registration',
      severity: 'warning',
      title: 'New Customer Registration',
      body: `${d.fullName} submitted a customer registration (pending veterinarian approval).`,
      entityType: 'customer',
      entityId: created.id,
      actionModule: 'customer_approvals',
    });

    res.status(201).json({
      registration: created,
      duplicate: false,
      message: 'Your registration was submitted and is awaiting veterinarian approval.',
    });
  } catch (err) {
    console.error('Offline customer registration failed:', err);
    res.status(500).json({ error: 'Unable to submit registration right now. Please try again.' });
  }
});

// --- Veterinarian / Administrator Customer Approval Routes ---

/**
 * Clinic records with the same phone or email that no online account owns yet. A returning
 * client who registers online usually already has one, with their animals and balances on it.
 */
async function findClinicMatches(application: typeof customers.$inferSelect) {
  if (!application.userId || !['pending_approval', 'needs_info'].includes(application.approvalStatus)) {
    return [];
  }
  const sameContact = [];
  const phone = application.phoneNormalized ?? normalizePhone(application.phone);
  if (phone.length >= 7) sameContact.push(eq(customers.phoneNormalized, phone));
  if (application.email) {
    sameContact.push(sql`lower(${customers.email}) = ${application.email.toLowerCase()}`);
  }
  if (sameContact.length === 0) return [];
  return db
    .select({
      id: customers.id,
      fullName: customers.fullName,
      phone: customers.phone,
      email: customers.email,
      location: customers.location,
      createdAt: customers.createdAt,
      animalCount: sql<number>`(select count(*)::int from ${animals} where ${animals.customerId} = ${customers.id})`,
    })
    .from(customers)
    .where(
      and(
        or(...sameContact),
        isNull(customers.userId),
        ne(customers.id, application.id),
        ne(customers.approvalStatus, 'merged'),
      ),
    )
    .orderBy(customers.id)
    .limit(5);
}

const approveGuard = [requireAuth, requirePermission('customers.approve')];

router.get('/vet/customer-approvals', ...approveGuard, async (req: AuthRequest, res) => {
  try {
    const statusParam = typeof req.query.status === 'string' ? req.query.status.trim() : 'pending_approval';
    const search = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const conditions = [];
    if (statusParam !== 'all' && (VALID_STATUS_FILTERS as readonly string[]).includes(statusParam)) {
      conditions.push(eq(customers.approvalStatus, statusParam));
    }
    if (search.length >= 2) {
      const pattern = `%${search}%`;
      conditions.push(
        or(
          ilike(customers.fullName, pattern),
          ilike(customers.phone, pattern),
          ilike(customers.email, pattern),
          ilike(customers.location, pattern),
        ),
      );
    }

    const [rows, allStatuses] = await Promise.all([
      db
        .select({
          id: customers.id,
          userId: customers.userId,
          fullName: customers.fullName,
          phone: customers.phone,
          email: customers.email,
          location: customers.location,
          customerType: customers.customerType,
          altContactName: customers.altContactName,
          altContactPhone: customers.altContactPhone,
          preferredContactMethod: customers.preferredContactMethod,
          approvalStatus: customers.approvalStatus,
          contactVerified: customers.contactVerified,
          contactVerifiedAt: customers.contactVerifiedAt,
          contactVerifiedByName: customers.contactVerifiedByName,
          registrationSource: customers.registrationSource,
          decisionReason: customers.decisionReason,
          infoRequestResponse: customers.infoRequestResponse,
          privacyAcceptedAt: customers.privacyAcceptedAt,
          termsAcceptedAt: customers.termsAcceptedAt,
          reviewedByName: customers.reviewedByName,
          reviewedAt: customers.reviewedAt,
          approvedAt: customers.approvedAt,
          suspendedAt: customers.suspendedAt,
          createdAt: customers.createdAt,
          updatedAt: customers.updatedAt,
        })
        .from(customers)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(customers.createdAt))
        .limit(200),
      db
        .select({
          approvalStatus: customers.approvalStatus,
          cnt: sql<number>`count(*)::int`,
        })
        .from(customers)
        .groupBy(customers.approvalStatus),
    ]);

    const counts: Record<string, number> = {
      pending_approval: 0,
      needs_info: 0,
      approved: 0,
      rejected: 0,
      suspended: 0,
      all: 0,
    };
    for (const r of allStatuses) {
      const c = Number(r.cnt ?? 0);
      counts[r.approvalStatus] = c;
      counts['all'] += c;
    }

    res.json({ items: rows, counts });
  } catch (err) {
    console.error('Customer approvals list failed:', err);
    res.status(500).json({ error: 'Unable to load customer approval requests.' });
  }
});

router.get('/vet/customer-approvals/:id', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  try {
    const [customer] = await db
      .select()
      .from(customers)
      .where(eq(customers.id, id))
      .limit(1);
    if (!customer) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }

    const [history, animalCountRows, clinicMatches] = await Promise.all([
      db
        .select()
        .from(customerApprovalHistory)
        .where(eq(customerApprovalHistory.customerId, id))
        .orderBy(desc(customerApprovalHistory.createdAt)),
      db
        .select({ cnt: sql<number>`count(*)::int` })
        .from(animals)
        .where(eq(animals.customerId, id)),
      findClinicMatches(customer),
    ]);

    res.json({
      customer,
      animalCount: Number(animalCountRows[0]?.cnt ?? 0),
      history,
      clinicMatches,
    });
  } catch (err) {
    console.error('Customer approval detail failed:', err);
    res.status(500).json({ error: 'Unable to load customer profile.' });
  }
});

router.post('/vet/customer-approvals/:id/verify-contact', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  const parsed = z.object({ verified: z.boolean().default(true), note: z.string().trim().max(400).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid verification payload.' });
    return;
  }
  const actorName = req.appUser!.fullName || req.appUser!.email;
  try {
    const [existing] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(customers)
      .set({
        contactVerified: parsed.data.verified,
        contactVerifiedAt: parsed.data.verified ? now : null,
        contactVerifiedByName: parsed.data.verified ? actorName : null,
        updatedAt: now,
      })
      .where(eq(customers.id, id))
      .returning();

    await db.insert(customerApprovalHistory).values({
      customerId: id,
      previousStatus: existing.approvalStatus,
      newStatus: existing.approvalStatus,
      action: 'contact_verified',
      reason: parsed.data.note || (parsed.data.verified ? 'Contact details verified by veterinarian.' : 'Contact verification cleared.'),
      actorUserId: req.appUser!.id,
      actorName,
      actorRole: req.appUser!.roleName || req.appUser!.roleSlug,
    });

    await logStaffActivity({
      userId: req.appUser!.id,
      actorName,
      action: 'verify_customer_contact',
      entityType: 'customers',
      entityId: id,
      summary: `${parsed.data.verified ? 'Verified' : 'Unverified'} contact details for ${existing.fullName}.`,
    });

    res.json({ customer: updated });
  } catch (err) {
    console.error('Verify customer contact failed:', err);
    res.status(500).json({ error: 'Unable to update contact verification.' });
  }
});

router.post('/vet/customer-approvals/:id/approve', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  const parsed = z.object({ note: z.string().trim().max(500).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid approval note.' });
    return;
  }
  const actorName = req.appUser!.fullName || req.appUser!.email;
  try {
    const [existing] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    if (existing.approvalStatus === 'merged') {
      res.status(409).json({ error: 'This registration was already linked to another clinic record.' });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(customers)
      .set({
        approvalStatus: 'approved',
        decisionReason: null,
        reviewedByUserId: req.appUser!.id,
        reviewedByName: actorName,
        reviewedAt: now,
        approvedAt: now,
        suspendedAt: null,
        updatedAt: now,
      })
      .where(eq(customers.id, id))
      .returning();

    await db.insert(customerApprovalHistory).values({
      customerId: id,
      previousStatus: existing.approvalStatus,
      newStatus: 'approved',
      action: 'approved',
      reason: parsed.data.note || 'Account approved and customer portal activated.',
      actorUserId: req.appUser!.id,
      actorName,
      actorRole: req.appUser!.roleName || req.appUser!.roleSlug,
    });

    await logStaffActivity({
      userId: req.appUser!.id,
      actorName,
      action: 'approve_customer',
      entityType: 'customers',
      entityId: id,
      summary: `Approved customer account for ${existing.fullName}.`,
    });

    safeCreateNotification({
      recipientType: 'customer',
      recipientCustomerId: id,
      category: 'account_approval',
      severity: 'info',
      title: 'Account Approved — Welcome to Hope Veterinary Services',
      body: `Your customer account has been approved${parsed.data.note ? `: ${parsed.data.note}` : '. You now have full access to your Client Portal.'}`,
      entityType: 'customer',
      entityId: id,
      actionModule: 'dashboard',
      createdByUserId: req.appUser!.id,
      createdByName: actorName,
      requestedChannels: ['email', 'sms', 'whatsapp'],
    });

    res.json({ customer: updated });
  } catch (err) {
    console.error('Approve customer failed:', err);
    res.status(500).json({ error: 'Unable to approve customer account.' });
  }
});

/**
 * Approves an online application by attaching its login to the client's existing clinic
 * record. The clinic record keeps its animals, history and balance; the application is kept
 * as `merged` for the audit trail.
 */
router.post('/vet/customer-approvals/:id/link', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  const parsed = z
    .object({ clinicCustomerId: z.number().int().positive(), note: z.string().trim().max(500).optional() })
    .safeParse(req.body);
  if (!id || !parsed.success) {
    res.status(400).json({ error: 'Choose the clinic record to link.' });
    return;
  }
  const { clinicCustomerId, note } = parsed.data;
  const actorName = req.appUser!.fullName || req.appUser!.email;
  const outcome = await db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(customers)
      .where(inArray(customers.id, [id, clinicCustomerId]))
      .orderBy(customers.id)
      .for('update');
    const application = rows.find((r) => r.id === id);
    const clinicRecord = rows.find((r) => r.id === clinicCustomerId);
    if (!application || !clinicRecord || id === clinicCustomerId) {
      return { status: 404 as const, error: 'Customer record not found.' };
    }
    if (!application.userId || !['pending_approval', 'needs_info'].includes(application.approvalStatus)) {
      return { status: 409 as const, error: 'Only a registration awaiting review can be linked.' };
    }
    const samePhone =
      Boolean(application.phoneNormalized) && application.phoneNormalized === clinicRecord.phoneNormalized;
    const sameEmail =
      Boolean(application.email) && application.email?.toLowerCase() === clinicRecord.email?.toLowerCase();
    if (clinicRecord.userId || clinicRecord.approvalStatus === 'merged' || (!samePhone && !sameEmail)) {
      return {
        status: 409 as const,
        error: 'That clinic record already has an online account or its contact details do not match.',
      };
    }

    const now = new Date();
    const reviewed = { reviewedByUserId: req.appUser!.id, reviewedByName: actorName, reviewedAt: now, updatedAt: now };
    // Release the login first: one login may own only one customer record.
    await tx
      .update(customers)
      .set({
        ...reviewed,
        userId: null,
        approvalStatus: 'merged',
        decisionReason: `Linked to clinic record #${clinicCustomerId}.`,
      })
      .where(eq(customers.id, id));
    const [linked] = await tx
      .update(customers)
      .set({
        ...reviewed,
        userId: application.userId,
        approvalStatus: 'approved',
        decisionReason: null,
        approvedAt: now,
        suspendedAt: null,
        email: clinicRecord.email ?? application.email,
        altContactName: clinicRecord.altContactName ?? application.altContactName,
        altContactPhone: clinicRecord.altContactPhone ?? application.altContactPhone,
        privacyAcceptedAt: application.privacyAcceptedAt,
        termsAcceptedAt: application.termsAcceptedAt,
      })
      .where(eq(customers.id, clinicCustomerId))
      .returning();

    const actor = {
      actorUserId: req.appUser!.id,
      actorName,
      actorRole: req.appUser!.roleName || req.appUser!.roleSlug,
    };
    await tx.insert(customerApprovalHistory).values([
      {
        ...actor,
        customerId: id,
        previousStatus: application.approvalStatus,
        newStatus: 'merged',
        action: 'linked',
        reason: note || `Linked to existing clinic record #${clinicCustomerId}.`,
      },
      {
        ...actor,
        customerId: clinicCustomerId,
        previousStatus: clinicRecord.approvalStatus,
        newStatus: 'approved',
        action: 'linked',
        reason: note || `Online account from registration #${id} linked to this record.`,
      },
    ]);
    return { status: 200 as const, customer: linked };
  });

  if ('error' in outcome) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }
  await logStaffActivity({
    userId: req.appUser!.id,
    actorName,
    action: 'link_customer_account',
    entityType: 'customers',
    entityId: clinicCustomerId,
    summary: `Linked the online account of ${outcome.customer.fullName} to their clinic record.`,
  });
  safeCreateNotification({
    recipientType: 'customer',
    recipientCustomerId: clinicCustomerId,
    category: 'account_approval',
    severity: 'info',
    title: 'Account approved',
    body: 'Your account is approved and linked to your records at the clinic. You can now see your animals and their history.',
    entityType: 'customer',
    entityId: clinicCustomerId,
    actionModule: 'dashboard',
    createdByUserId: req.appUser!.id,
    createdByName: actorName,
    requestedChannels: ['email', 'sms', 'whatsapp'],
  });
  res.json({ customer: outcome.customer });
});

router.post('/vet/customer-approvals/:id/reject', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  const parsed = z
    .object({ reason: z.string().trim().min(5, 'Please provide a clear rejection reason.').max(600) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Rejection reason is required.' });
    return;
  }
  const actorName = req.appUser!.fullName || req.appUser!.email;
  try {
    const [existing] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(customers)
      .set({
        approvalStatus: 'rejected',
        decisionReason: parsed.data.reason,
        reviewedByUserId: req.appUser!.id,
        reviewedByName: actorName,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(customers.id, id))
      .returning();

    await db.insert(customerApprovalHistory).values({
      customerId: id,
      previousStatus: existing.approvalStatus,
      newStatus: 'rejected',
      action: 'rejected',
      reason: parsed.data.reason,
      actorUserId: req.appUser!.id,
      actorName,
      actorRole: req.appUser!.roleName || req.appUser!.roleSlug,
    });

    await logStaffActivity({
      userId: req.appUser!.id,
      actorName,
      action: 'reject_customer',
      entityType: 'customers',
      entityId: id,
      summary: `Rejected customer registration for ${existing.fullName}: ${parsed.data.reason}`,
    });

    safeCreateNotification({
      recipientType: 'customer',
      recipientCustomerId: id,
      category: 'account_rejection',
      severity: 'urgent',
      title: 'Account Registration Update',
      body: `Your registration could not be approved at this time. Reason: ${parsed.data.reason}`,
      entityType: 'customer',
      entityId: id,
      actionModule: 'dashboard',
      createdByUserId: req.appUser!.id,
      createdByName: actorName,
      requestedChannels: ['email', 'sms', 'whatsapp'],
    });

    res.json({ customer: updated });
  } catch (err) {
    console.error('Reject customer failed:', err);
    res.status(500).json({ error: 'Unable to reject customer application.' });
  }
});

router.post('/vet/customer-approvals/:id/request-info', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  const parsed = z
    .object({ reason: z.string().trim().min(5, 'Specify what additional information is needed.').max(600) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Message is required.' });
    return;
  }
  const actorName = req.appUser!.fullName || req.appUser!.email;
  try {
    const [existing] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(customers)
      .set({
        approvalStatus: 'needs_info',
        decisionReason: parsed.data.reason,
        reviewedByUserId: req.appUser!.id,
        reviewedByName: actorName,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(customers.id, id))
      .returning();

    await db.insert(customerApprovalHistory).values({
      customerId: id,
      previousStatus: existing.approvalStatus,
      newStatus: 'needs_info',
      action: 'info_requested',
      reason: parsed.data.reason,
      actorUserId: req.appUser!.id,
      actorName,
      actorRole: req.appUser!.roleName || req.appUser!.roleSlug,
    });

    await logStaffActivity({
      userId: req.appUser!.id,
      actorName,
      action: 'request_customer_info',
      entityType: 'customers',
      entityId: id,
      summary: `Requested additional info from ${existing.fullName}.`,
    });

    safeCreateNotification({
      recipientType: 'customer',
      recipientCustomerId: id,
      category: 'account_info_request',
      severity: 'warning',
      title: 'Additional Information Needed',
      body: `Please provide additional information so we can complete your account review: ${parsed.data.reason}`,
      entityType: 'customer',
      entityId: id,
      actionModule: 'dashboard',
      createdByUserId: req.appUser!.id,
      createdByName: actorName,
      requestedChannels: ['email', 'sms', 'whatsapp'],
    });

    res.json({ customer: updated });
  } catch (err) {
    console.error('Request customer info failed:', err);
    res.status(500).json({ error: 'Unable to send information request.' });
  }
});

router.post('/vet/customer-approvals/:id/suspend', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  const parsed = z
    .object({ reason: z.string().trim().min(5, 'Please provide a suspension reason.').max(600) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Suspension reason is required.' });
    return;
  }
  const actorName = req.appUser!.fullName || req.appUser!.email;
  try {
    const [existing] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(customers)
      .set({
        approvalStatus: 'suspended',
        decisionReason: parsed.data.reason,
        suspendedAt: now,
        reviewedByUserId: req.appUser!.id,
        reviewedByName: actorName,
        reviewedAt: now,
        updatedAt: now,
      })
      .where(eq(customers.id, id))
      .returning();

    await db.insert(customerApprovalHistory).values({
      customerId: id,
      previousStatus: existing.approvalStatus,
      newStatus: 'suspended',
      action: 'suspended',
      reason: parsed.data.reason,
      actorUserId: req.appUser!.id,
      actorName,
      actorRole: req.appUser!.roleName || req.appUser!.roleSlug,
    });

    await logStaffActivity({
      userId: req.appUser!.id,
      actorName,
      action: 'suspend_customer',
      entityType: 'customers',
      entityId: id,
      summary: `Suspended customer account for ${existing.fullName}: ${parsed.data.reason}`,
    });

    res.json({ customer: updated });
  } catch (err) {
    console.error('Suspend customer failed:', err);
    res.status(500).json({ error: 'Unable to suspend customer account.' });
  }
});

router.post('/vet/customer-approvals/:id/reactivate', ...approveGuard, async (req: AuthRequest, res) => {
  const id = parseId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid customer ID.' });
    return;
  }
  const parsed = z.object({ note: z.string().trim().max(500).optional() }).safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reactivation note.' });
    return;
  }
  const actorName = req.appUser!.fullName || req.appUser!.email;
  try {
    const [existing] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const now = new Date();
    const [updated] = await db
      .update(customers)
      .set({
        approvalStatus: 'approved',
        decisionReason: null,
        suspendedAt: null,
        reviewedByUserId: req.appUser!.id,
        reviewedByName: actorName,
        reviewedAt: now,
        approvedAt: existing.approvedAt ?? now,
        updatedAt: now,
      })
      .where(eq(customers.id, id))
      .returning();

    await db.insert(customerApprovalHistory).values({
      customerId: id,
      previousStatus: existing.approvalStatus,
      newStatus: 'approved',
      action: 'reactivated',
      reason: parsed.data.note || 'Account reactivated by veterinarian.',
      actorUserId: req.appUser!.id,
      actorName,
      actorRole: req.appUser!.roleName || req.appUser!.roleSlug,
    });

    await logStaffActivity({
      userId: req.appUser!.id,
      actorName,
      action: 'reactivate_customer',
      entityType: 'customers',
      entityId: id,
      summary: `Reactivated customer account for ${existing.fullName}.`,
    });

    safeCreateNotification({
      recipientType: 'customer',
      recipientCustomerId: id,
      category: 'account_approval',
      severity: 'info',
      title: 'Account Reactivated',
      body: `Your Hope Veterinary Services account has been reactivated${parsed.data.note ? `: ${parsed.data.note}` : '. You can now access the Client Portal.'}`,
      entityType: 'customer',
      entityId: id,
      actionModule: 'dashboard',
      createdByUserId: req.appUser!.id,
      createdByName: actorName,
      requestedChannels: ['email', 'sms', 'whatsapp'],
    });

    res.json({ customer: updated });
  } catch (err) {
    console.error('Reactivate customer failed:', err);
    res.status(500).json({ error: 'Unable to reactivate customer account.' });
  }
});

// Quick endpoint for sidebar badge count (requires customers.approve)
router.get('/vet/customer-approvals-pending-count', ...approveGuard, async (_req, res) => {
  try {
    const rows = await db
      .select({ cnt: sql<number>`count(*)::int` })
      .from(customers)
      .where(inArray(customers.approvalStatus, ['pending_approval', 'needs_info']));
    res.json({ pendingCount: Number(rows[0]?.cnt ?? 0) });
  } catch (err) {
    console.error('Pending approvals count failed:', err);
    res.status(500).json({ error: 'Unable to load pending count.' });
  }
});

export default router;
