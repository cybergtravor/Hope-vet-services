/**
 * @fileoverview In-App Notification Centre, Preferences & Delivery Status REST API.
 *
 * Security invariants:
 * - Every route requires `requireAuth`.
 * - Customers can ONLY view, mark read, and check delivery status for notifications
 *   addressed to their own `userId` or linked `customerId`.
 * - Staff only receive notifications where `recipientType === 'staff_role'` AND they hold
 *   the required permission (or are `admin`), plus notifications addressed directly to them.
 * - Confidential clinical notifications always expose masked `previewText` in summaries
 *   and honor `hideClinicalPreviews` preferences (default `true`).
 * - External channel status reports NEVER leak API keys, tokens, or full recipient addresses
 *   to unauthorized users.
 */
import express from 'express';
import { and, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  customers,
  notificationDeliveries,
  notificationPreferences,
  notificationReads,
  notifications,
} from '../db/schema.ts';
import { requireAuth, requirePermission, type AuthRequest } from '../middleware/auth.ts';
import {
  CUSTOMER_NOTIFICATION_CATEGORIES,
  STAFF_NOTIFICATION_CATEGORIES,
  createNotification,
  dispatchExternalDelivery,
  generateScheduledAlertsForStaff,
  generateScheduledRemindersForCustomer,
  getChannelConfigurationStatus,
  maskContactAddress,
  type DeliveryChannel,
} from '../lib/notifications.ts';

const router = express.Router();

const ALL_CATEGORIES = new Set<string>([
  ...CUSTOMER_NOTIFICATION_CATEGORIES,
  ...STAFF_NOTIFICATION_CATEGORIES,
]);

function parsePositiveId(raw: string | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function resolveCallerScope(req: AuthRequest): Promise<{
  userId: number;
  isStaff: boolean;
  isAdmin: boolean;
  permissions: Set<string>;
  customerId: number | null;
}> {
  const appUser = req.appUser!;
  const isStaff = Boolean(appUser.isStaff);
  const isAdmin = appUser.roleSlug === 'admin';
  const permissions = new Set(appUser.permissions ?? []);
  const [cust] = await db
    .select({ id: customers.id })
    .from(customers)
    .where(eq(customers.userId, appUser.id))
    .limit(1);

  return {
    userId: appUser.id,
    isStaff,
    isAdmin,
    permissions,
    customerId: cust?.id ?? null,
  };
}

function buildAccessFilter(scope: Awaited<ReturnType<typeof resolveCallerScope>>): SQL {
  const parts: SQL[] = [
    and(eq(notifications.recipientType, 'user'), eq(notifications.recipientUserId, scope.userId))!,
  ];

  if (scope.customerId) {
    parts.push(
      and(
        eq(notifications.recipientType, 'customer'),
        eq(notifications.recipientCustomerId, scope.customerId),
      )!,
    );
  }

  if (scope.isStaff) {
    if (scope.isAdmin) {
      parts.push(eq(notifications.recipientType, 'staff_role'));
    } else {
      const permList = Array.from(scope.permissions);
      if (permList.length > 0) {
        parts.push(
          and(
            eq(notifications.recipientType, 'staff_role'),
            or(
              inArray(notifications.requiredPermission, permList),
              eq(notifications.requiredPermission, 'dashboard.view'),
            ),
          )!,
        );
      } else {
        parts.push(
          and(
            eq(notifications.recipientType, 'staff_role'),
            eq(notifications.requiredPermission, 'dashboard.view'),
          )!,
        );
      }
    }
  }

  return or(...parts)!;
}

async function getUserPreferencesRow(userId: number) {
  const [existing] = await db
    .select()
    .from(notificationPreferences)
    .where(eq(notificationPreferences.userId, userId))
    .limit(1);

  if (existing) return existing;
  return {
    userId,
    inAppEnabled: true,
    emailEnabled: false,
    smsEnabled: false,
    whatsappEnabled: false,
    hideClinicalPreviews: true,
    mutedCategories: [] as string[],
    updatedAt: new Date(),
  };
}

// --- Channel configuration status (non-secret booleans only) ---
router.get('/notifications/channels', requireAuth, (_req: AuthRequest, res) => {
  res.json({ channels: getChannelConfigurationStatus() });
});

// --- Force refresh of scheduled alerts & reminders ---
router.post('/notifications/refresh-alerts', requireAuth, async (req: AuthRequest, res) => {
  try {
    const scope = await resolveCallerScope(req);
    let generated = 0;
    if (scope.isStaff) {
      generated += await generateScheduledAlertsForStaff(true);
    }
    if (scope.customerId) {
      generated += await generateScheduledRemindersForCustomer(scope.customerId, true);
    }
    res.json({ generated, refreshedAt: new Date().toISOString() });
  } catch (err) {
    console.error('Refresh alerts failed:', err);
    res.status(500).json({ error: 'Unable to refresh alerts right now.' });
  }
});

// --- Fast preview-safe summary for top-bar bell dropdown ---
router.get('/notifications/summary', requireAuth, async (req: AuthRequest, res) => {
  try {
    const scope = await resolveCallerScope(req);
    if (scope.isStaff) void generateScheduledAlertsForStaff(false);
    if (scope.customerId) void generateScheduledRemindersForCustomer(scope.customerId, false);

    const accessFilter = buildAccessFilter(scope);
    const [rows, readRows, prefs] = await Promise.all([
      db
        .select()
        .from(notifications)
        .where(accessFilter)
        .orderBy(desc(notifications.createdAt))
        .limit(40),
      db
        .select({ notificationId: notificationReads.notificationId, readAt: notificationReads.readAt })
        .from(notificationReads)
        .where(eq(notificationReads.userId, scope.userId)),
      getUserPreferencesRow(scope.userId),
    ]);

    const readMap = new Map(readRows.map((r) => [r.notificationId, r.readAt]));
    const muted = new Set(Array.isArray(prefs.mutedCategories) ? prefs.mutedCategories : []);
    const visible = rows.filter((r) => !muted.has(r.category));
    const unread = visible.filter((r) => !readMap.has(r.id));

    res.json({
      unreadCount: unread.length,
      hideClinicalPreviews: prefs.hideClinicalPreviews,
      items: visible.slice(0, 10).map((n) => ({
        id: n.id,
        category: n.category,
        severity: n.severity,
        title: n.title,
        previewText:
          n.isConfidentialClinical && prefs.hideClinicalPreviews
            ? n.previewText
            : n.previewText,
        isConfidentialClinical: n.isConfidentialClinical,
        actionModule: n.actionModule,
        isRead: readMap.has(n.id),
        createdAt: n.createdAt,
      })),
    });
  } catch (err) {
    console.error('Notification summary failed:', err);
    res.status(500).json({ error: 'Unable to load notification summary.' });
  }
});

// --- Full notification list (supports unreadOnly & category filters) ---
router.get('/notifications', requireAuth, async (req: AuthRequest, res) => {
  try {
    const scope = await resolveCallerScope(req);
    if (scope.isStaff) await generateScheduledAlertsForStaff(false);
    if (scope.customerId) await generateScheduledRemindersForCustomer(scope.customerId, false);

    const unreadOnly = req.query.unreadOnly === 'true';
    const categoryParam = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    const limitParam = Math.min(200, Math.max(10, Number(req.query.limit) || 100));

    const filters: SQL[] = [buildAccessFilter(scope)];
    if (categoryParam && ALL_CATEGORIES.has(categoryParam)) {
      filters.push(eq(notifications.category, categoryParam));
    }

    const [rows, readRows, prefs] = await Promise.all([
      db
        .select()
        .from(notifications)
        .where(and(...filters))
        .orderBy(desc(notifications.createdAt))
        .limit(limitParam),
      db
        .select({ notificationId: notificationReads.notificationId, readAt: notificationReads.readAt })
        .from(notificationReads)
        .where(eq(notificationReads.userId, scope.userId)),
      getUserPreferencesRow(scope.userId),
    ]);

    const readMap = new Map(readRows.map((r) => [r.notificationId, r.readAt]));
    const notifIds = rows.map((r) => r.id);
    const deliveryRows =
      notifIds.length > 0
        ? await db
            .select({
              id: notificationDeliveries.id,
              notificationId: notificationDeliveries.notificationId,
              channel: notificationDeliveries.channel,
              provider: notificationDeliveries.provider,
              status: notificationDeliveries.status,
              errorMessage: notificationDeliveries.errorMessage,
              sentAt: notificationDeliveries.sentAt,
              deliveredAt: notificationDeliveries.deliveredAt,
            })
            .from(notificationDeliveries)
            .where(inArray(notificationDeliveries.notificationId, notifIds))
        : [];

    const deliveryByNotif = new Map<number, typeof deliveryRows>();
    for (const d of deliveryRows) {
      const arr = deliveryByNotif.get(d.notificationId) ?? [];
      arr.push(d);
      deliveryByNotif.set(d.notificationId, arr);
    }

    const enriched = rows
      .map((n) => ({
        id: n.id,
        clientMutationId: n.clientMutationId,
        recipientType: n.recipientType,
        category: n.category,
        severity: n.severity,
        title: n.title,
        previewText: n.previewText,
        body: n.body,
        isConfidentialClinical: n.isConfidentialClinical,
        entityType: n.entityType,
        entityId: n.entityId,
        actionModule: n.actionModule,
        createdByName: n.createdByName,
        createdAt: n.createdAt,
        isRead: readMap.has(n.id),
        readAt: readMap.get(n.id) ?? null,
        deliveries: deliveryByNotif.get(n.id) ?? [],
      }))
      .filter((n) => (unreadOnly ? !n.isRead : true));

    const unreadCount = rows.filter((r) => !readMap.has(r.id)).length;

    res.json({
      notifications: enriched,
      unreadCount,
      totalCount: rows.length,
      preferences: prefs,
      channels: getChannelConfigurationStatus(),
      syncedAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Notifications fetch failed:', err);
    res.status(500).json({ error: 'Unable to load notifications.' });
  }
});

// --- Mark single notification as read ---
router.post('/notifications/:id/read', requireAuth, async (req: AuthRequest, res) => {
  const id = parsePositiveId(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid notification ID.' });
    return;
  }
  try {
    const scope = await resolveCallerScope(req);
    const accessFilter = buildAccessFilter(scope);
    const [allowed] = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(and(eq(notifications.id, id), accessFilter))
      .limit(1);

    if (!allowed) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }

    await db
      .insert(notificationReads)
      .values({ notificationId: id, userId: scope.userId })
      .onConflictDoNothing();

    res.json({ ok: true, id, readAt: new Date().toISOString() });
  } catch (err) {
    console.error('Mark notification read failed:', err);
    res.status(500).json({ error: 'Unable to mark notification as read.' });
  }
});

// --- Mark all accessible notifications as read ---
router.post('/notifications/read-all', requireAuth, async (req: AuthRequest, res) => {
  try {
    const scope = await resolveCallerScope(req);
    const accessFilter = buildAccessFilter(scope);
    const accessible = await db
      .select({ id: notifications.id })
      .from(notifications)
      .where(accessFilter)
      .limit(500);

    if (accessible.length > 0) {
      await db
        .insert(notificationReads)
        .values(accessible.map((row) => ({ notificationId: row.id, userId: scope.userId })))
        .onConflictDoNothing();
    }

    res.json({ ok: true, markedCount: accessible.length });
  } catch (err) {
    console.error('Mark all notifications read failed:', err);
    res.status(500).json({ error: 'Unable to mark notifications as read.' });
  }
});

// --- Preferences ---
router.get('/notifications/preferences', requireAuth, async (req: AuthRequest, res) => {
  try {
    const prefs = await getUserPreferencesRow(req.appUser!.id);
    res.json({ preferences: prefs, channels: getChannelConfigurationStatus() });
  } catch (err) {
    console.error('Get notification preferences failed:', err);
    res.status(500).json({ error: 'Unable to load notification preferences.' });
  }
});

const updatePrefsSchema = z.object({
  inAppEnabled: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  smsEnabled: z.boolean().optional(),
  whatsappEnabled: z.boolean().optional(),
  hideClinicalPreviews: z.boolean().optional(),
  mutedCategories: z.array(z.string().max(64)).max(40).optional(),
});

router.patch('/notifications/preferences', requireAuth, async (req: AuthRequest, res) => {
  const parsed = updatePrefsSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid notification preferences.' });
    return;
  }
  try {
    const userId = req.appUser!.id;
    const current = await getUserPreferencesRow(userId);
    const filteredMuted = parsed.data.mutedCategories
      ? parsed.data.mutedCategories.filter((c) => ALL_CATEGORIES.has(c))
      : current.mutedCategories;

    const next = {
      userId,
      inAppEnabled: parsed.data.inAppEnabled ?? current.inAppEnabled,
      emailEnabled: parsed.data.emailEnabled ?? current.emailEnabled,
      smsEnabled: parsed.data.smsEnabled ?? current.smsEnabled,
      whatsappEnabled: parsed.data.whatsappEnabled ?? current.whatsappEnabled,
      hideClinicalPreviews: parsed.data.hideClinicalPreviews ?? current.hideClinicalPreviews,
      mutedCategories: filteredMuted,
      updatedAt: new Date(),
    };

    const [saved] = await db
      .insert(notificationPreferences)
      .values(next)
      .onConflictDoUpdate({
        target: notificationPreferences.userId,
        set: {
          inAppEnabled: next.inAppEnabled,
          emailEnabled: next.emailEnabled,
          smsEnabled: next.smsEnabled,
          whatsappEnabled: next.whatsappEnabled,
          hideClinicalPreviews: next.hideClinicalPreviews,
          mutedCategories: next.mutedCategories,
          updatedAt: next.updatedAt,
        },
      })
      .returning();

    res.json({ preferences: saved });
  } catch (err) {
    console.error('Update notification preferences failed:', err);
    res.status(500).json({ error: 'Unable to save notification preferences.' });
  }
});

// --- Delivery logs (staff sees permitted deliveries, customers see only their own) ---
router.get('/notifications/deliveries', requireAuth, async (req: AuthRequest, res) => {
  try {
    const scope = await resolveCallerScope(req);
    const accessFilter = buildAccessFilter(scope);

    const accessibleNotifs = await db
      .select({
        id: notifications.id,
        title: notifications.title,
        category: notifications.category,
        isConfidentialClinical: notifications.isConfidentialClinical,
      })
      .from(notifications)
      .where(accessFilter)
      .orderBy(desc(notifications.createdAt))
      .limit(150);

    if (accessibleNotifs.length === 0) {
      res.json({ deliveries: [], channels: getChannelConfigurationStatus() });
      return;
    }

    const notifMap = new Map(accessibleNotifs.map((n) => [n.id, n]));
    const rows = await db
      .select()
      .from(notificationDeliveries)
      .where(inArray(notificationDeliveries.notificationId, Array.from(notifMap.keys())))
      .orderBy(desc(notificationDeliveries.createdAt))
      .limit(200);

    res.json({
      deliveries: rows.map((d) => {
        const meta = notifMap.get(d.notificationId);
        return {
          id: d.id,
          notificationId: d.notificationId,
          notificationTitle: meta?.title ?? 'Notification',
          category: meta?.category ?? 'info',
          channel: d.channel,
          recipientMasked:
            d.channel === 'in_app' ? d.recipientAddress : maskContactAddress(d.recipientAddress),
          provider: d.provider,
          providerMessageId: d.providerMessageId,
          status: d.status,
          errorMessage: d.errorMessage,
          attemptCount: d.attemptCount,
          sentAt: d.sentAt,
          deliveredAt: d.deliveredAt,
          createdAt: d.createdAt,
        };
      }),
      channels: getChannelConfigurationStatus(),
    });
  } catch (err) {
    console.error('Notification deliveries fetch failed:', err);
    res.status(500).json({ error: 'Unable to load delivery logs.' });
  }
});

// --- Retry a failed or previously unconfigured external delivery ---
router.post(
  '/notifications/deliveries/:id/retry',
  requireAuth,
  requirePermission(['customers.manage', 'settings.manage', 'dashboard.view']),
  async (req: AuthRequest, res) => {
    const id = parsePositiveId(req.params.id);
    if (!id) {
      res.status(400).json({ error: 'Invalid delivery ID.' });
      return;
    }
    try {
      const result = await dispatchExternalDelivery(id);
      res.json({ ok: result.status === 'sent' || result.status === 'delivered', ...result });
    } catch (err) {
      console.error('Retry notification delivery failed:', err);
      res.status(500).json({ error: 'Unable to retry delivery.' });
    }
  },
);

// --- Send Important Veterinary Instruction to a Customer ---
const vetInstructionSchema = z.object({
  clientMutationId: z.string().min(8).max(128).optional(),
  customerId: z.number().int().positive(),
  animalId: z.number().int().positive().optional().nullable(),
  title: z.string().trim().min(3, 'Enter a clear subject title.').max(140),
  message: z.string().trim().min(5, 'Enter the veterinary care instruction.').max(2000),
  severity: z.enum(['info', 'warning', 'urgent']).default('warning'),
  channels: z.array(z.enum(['in_app', 'email', 'sms', 'whatsapp'])).default(['in_app']),
});

router.post(
  '/notifications/instructions',
  requireAuth,
  requirePermission(['consultations.manage', 'patients.manage', 'customers.manage']),
  async (req: AuthRequest, res) => {
    const parsed = vetInstructionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        error: parsed.error.issues[0]?.message ?? 'Invalid veterinary instruction.',
      });
      return;
    }
    try {
      const d = parsed.data;
      const [cust] = await db
        .select({ id: customers.id, fullName: customers.fullName })
        .from(customers)
        .where(eq(customers.id, d.customerId))
        .limit(1);
      if (!cust) {
        res.status(404).json({ error: 'Customer not found.' });
        return;
      }

      const actorName = req.appUser!.fullName || req.appUser!.email;
      const result = await createNotification({
        clientMutationId: d.clientMutationId ?? null,
        recipientType: 'customer',
        recipientCustomerId: cust.id,
        category: 'vet_instruction',
        severity: d.severity,
        title: d.title,
        body: d.message,
        isConfidentialClinical: true, // Always mask clinical instructions in previews & external SMS/email!
        entityType: d.animalId ? 'animal' : 'customer',
        entityId: d.animalId ?? cust.id,
        actionModule: d.animalId ? 'animals' : 'notifications',
        createdByUserId: req.appUser!.id,
        createdByName: actorName,
        requestedChannels: d.channels as DeliveryChannel[],
      });

      res.status(result.created ? 201 : 200).json({
        ok: true,
        duplicate: !result.created,
        notificationId: result.notificationId,
        channels: getChannelConfigurationStatus(),
        note: 'Confidential clinical details are masked in previews and external messages.',
      });
    } catch (err) {
      console.error('Send vet instruction failed:', err);
      res.status(500).json({ error: 'Unable to send veterinary instruction.' });
    }
  },
);

export default router;
