/**
 * @fileoverview Server-side Notification, Privacy Masking & External Delivery Service.
 *
 * Security & honesty invariants:
 * - Confidential clinical categories ALWAYS generate safe, non-disclosing `previewText`
 *   and masked external channel messages so diagnoses, prescriptions, symptoms, and lab
 *   details are never exposed in SMS, WhatsApp, email, or collapsed preview banners.
 * - External providers (Email via Resend, SMS via Africa's Talking, WhatsApp Cloud API)
 *   are invoked ONLY when server-side env vars are properly configured. Unconfigured
 *   channels are recorded honestly as `skipped_unconfigured` — delivery is NEVER fabricated.
 * - No secrets or API keys are ever returned to clients or written to logs.
 */
import { clinicToday } from './clinic-date.ts';
import crypto from 'crypto';
import { and, eq, inArray, lte, ne, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  animals,
  appointments,
  customers,
  dewormings,
  followUpVisits,
  invoices,
  notificationDeliveries,
  notificationPreferences,
  notifications,
  products,
  serviceRequests,
  syncLogs,
  vaccinations,
} from '../db/schema.ts';

export const CUSTOMER_NOTIFICATION_CATEGORIES = [
  'account_approval',
  'account_rejection',
  'account_info_request',
  'appointment_request',
  'appointment_confirmed',
  'appointment_rescheduled',
  'appointment_cancelled',
  'on_call_update',
  'vaccination_reminder',
  'deworming_reminder',
  'follow_up_visit',
  'invoice_created',
  'payment_receipt',
  'vet_instruction',
] as const;

export const STAFF_NOTIFICATION_CATEGORIES = [
  'customer_registration',
  'pending_approval',
  'new_appointment',
  'emergency_request',
  'upcoming_appointment',
  'pending_follow_up',
  'low_inventory',
  'expiring_product',
  'sync_failed',
  'outstanding_payment',
  'customer_feedback',
] as const;

export type NotificationCategory =
  | (typeof CUSTOMER_NOTIFICATION_CATEGORIES)[number]
  | (typeof STAFF_NOTIFICATION_CATEGORIES)[number];

export type NotificationSeverity = 'info' | 'warning' | 'urgent';
export type DeliveryChannel = 'in_app' | 'email' | 'sms' | 'whatsapp';
export type DeliveryStatus =
  | 'queued'
  | 'pending_provider'
  | 'sent'
  | 'delivered'
  | 'failed'
  | 'skipped_unconfigured'
  | 'skipped_preference'
  | 'skipped_offline';

const CONFIDENTIAL_CATEGORIES = new Set<string>([
  'vet_instruction',
  'follow_up_visit',
  'pending_follow_up',
  'vaccination_reminder',
  'deworming_reminder',
  'emergency_request',
  'on_call_update',
]);

export interface ChannelConfigurationStatus {
  inApp: { configured: boolean; label: string };
  email: { configured: boolean; provider: string; label: string; missingEnv: string[] };
  sms: { configured: boolean; provider: string; label: string; missingEnv: string[] };
  whatsapp: { configured: boolean; provider: string; label: string; missingEnv: string[] };
}

export function getChannelConfigurationStatus(): ChannelConfigurationStatus {
  const emailMissing: string[] = [];
  if (!process.env['RESEND_API_KEY']) emailMissing.push('RESEND_API_KEY');
  if (!process.env['EMAIL_FROM']) emailMissing.push('EMAIL_FROM');

  const smsMissing: string[] = [];
  if (!process.env['AFRICAS_TALKING_API_KEY']) smsMissing.push('AFRICAS_TALKING_API_KEY');
  if (!process.env['AFRICAS_TALKING_USERNAME']) smsMissing.push('AFRICAS_TALKING_USERNAME');

  const waMissing: string[] = [];
  if (!process.env['WHATSAPP_ACCESS_TOKEN']) waMissing.push('WHATSAPP_ACCESS_TOKEN');
  if (!process.env['WHATSAPP_PHONE_NUMBER_ID']) waMissing.push('WHATSAPP_PHONE_NUMBER_ID');

  return {
    inApp: { configured: true, label: 'Active (Hope Vet In-App Notification Centre)' },
    email: {
      configured: emailMissing.length === 0,
      provider: 'resend',
      label:
        emailMissing.length === 0
          ? 'Configured (Resend API)'
          : 'Not configured (requires RESEND_API_KEY and EMAIL_FROM)',
      missingEnv: emailMissing,
    },
    sms: {
      configured: smsMissing.length === 0,
      provider: 'africas_talking',
      label:
        smsMissing.length === 0
          ? "Configured (Africa's Talking SMS)"
          : "Not configured (requires AFRICAS_TALKING_API_KEY and AFRICAS_TALKING_USERNAME)",
      missingEnv: smsMissing,
    },
    whatsapp: {
      configured: waMissing.length === 0,
      provider: 'whatsapp_cloud',
      label:
        waMissing.length === 0
          ? 'Configured (WhatsApp Business Cloud API)'
          : 'Not configured (requires WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID)',
      missingEnv: waMissing,
    },
  };
}

export function isConfidentialCategory(category: string, explicitFlag?: boolean): boolean {
  return Boolean(explicitFlag) || CONFIDENTIAL_CATEGORIES.has(category);
}

/**
 * Generates a privacy-safe preview string that never leaks clinical diagnoses,
 * medicine dosages, lab findings, or private patient notes in external channels
 * or collapsed notification trays.
 */
export function buildSafePreview(params: {
  category: string;
  isConfidentialClinical: boolean;
  previewText?: string;
  body: string;
}): string {
  if (params.isConfidentialClinical) {
    switch (params.category) {
      case 'vet_instruction':
        return 'New confidential veterinary instruction available. Sign in to the Hope Veterinary portal to view details.';
      case 'follow_up_visit':
        return 'You have an upcoming animal follow-up reminder. Sign in to your Client Portal for schedule details.';
      case 'pending_follow_up':
        return 'Clinical follow-up review due. Sign in to the Staff Portal to view patient details.';
      case 'vaccination_reminder':
        return 'Vaccination reminder available for your animal. Sign in to your Client Portal for details.';
      case 'deworming_reminder':
        return 'Deworming reminder available for your animal. Sign in to your Client Portal for details.';
      case 'on_call_update':
        return 'Your on-call veterinary request has an update. Sign in to view the latest status.';
      case 'emergency_request':
        return 'Urgent on-call request received. Open the Staff Portal immediately to triage.';
      default:
        return 'You have a confidential update from Hope Veterinary Services. Sign in to view details securely.';
    }
  }
  const source = (params.previewText ?? params.body).replace(/\s+/g, ' ').trim();
  return source.length > 160 ? `${source.slice(0, 157)}...` : source;
}

export function maskContactAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const trimmed = address.trim();
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    if (!local || !domain) return '***';
    return `${local.slice(0, 2)}***@${domain}`;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 6) {
    return `***${digits.slice(-4)}`;
  }
  return '***';
}

function normalizeUgPhoneE164(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('0') && digits.length === 10) return `+256${digits.slice(1)}`;
  if (digits.startsWith('256') && digits.length >= 12) return `+${digits}`;
  if (digits.length >= 9) return `+${digits}`;
  return null;
}

function isSyntheticPhoneEmail(email: string | null | undefined): boolean {
  if (!email) return true;
  return email.toLowerCase().endsWith('@phone.hopevet.local');
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function dispatchExternalDelivery(deliveryId: number): Promise<{
  status: DeliveryStatus;
  providerMessageId?: string | null;
  errorMessage?: string | null;
}> {
  const [delivery] = await db
    .select()
    .from(notificationDeliveries)
    .where(eq(notificationDeliveries.id, deliveryId))
    .limit(1);
  if (!delivery) return { status: 'failed', errorMessage: 'Delivery record not found.' };

  const [notif] = await db
    .select()
    .from(notifications)
    .where(eq(notifications.id, delivery.notificationId))
    .limit(1);
  if (!notif) return { status: 'failed', errorMessage: 'Parent notification not found.' };

  // Never send raw confidential clinical bodies over external channels.
  const externalText = notif.isConfidentialClinical
    ? notif.previewText
    : `${notif.title}: ${notif.previewText}`;

  const config = getChannelConfigurationStatus();
  const now = new Date();

  try {
    if (delivery.channel === 'email') {
      if (!config.email.configured) {
        await db
          .update(notificationDeliveries)
          .set({
            provider: 'unconfigured',
            status: 'skipped_unconfigured',
            errorMessage: 'Email provider not configured (RESEND_API_KEY / EMAIL_FROM missing).',
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'skipped_unconfigured', errorMessage: 'Email provider not configured.' };
      }
      if (!delivery.recipientAddress || isSyntheticPhoneEmail(delivery.recipientAddress)) {
        await db
          .update(notificationDeliveries)
          .set({
            status: 'failed',
            errorMessage: 'No deliverable email address on file.',
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'failed', errorMessage: 'No deliverable email address on file.' };
      }

      const res = await fetchWithTimeout('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env['RESEND_API_KEY']}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env['EMAIL_FROM'],
          to: [delivery.recipientAddress],
          subject: `Hope Veterinary Services — ${notif.title}`,
          text: `${externalText}\n\nPlease sign in to your Hope Veterinary Services portal to view full details.\n(Automated notice — do not share sensitive information by replying.)`,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok || !json.id) {
        const errMsg = json.message || `Email provider rejected request (HTTP ${res.status}).`;
        await db
          .update(notificationDeliveries)
          .set({
            provider: 'resend',
            status: 'failed',
            attemptCount: delivery.attemptCount + 1,
            errorMessage: errMsg,
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'failed', errorMessage: errMsg };
      }
      await db
        .update(notificationDeliveries)
        .set({
          provider: 'resend',
          providerMessageId: json.id,
          status: 'sent',
          attemptCount: delivery.attemptCount + 1,
          sentAt: now,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(notificationDeliveries.id, deliveryId));
      return { status: 'sent', providerMessageId: json.id };
    }

    if (delivery.channel === 'sms') {
      if (!config.sms.configured) {
        await db
          .update(notificationDeliveries)
          .set({
            provider: 'unconfigured',
            status: 'skipped_unconfigured',
            errorMessage:
              "SMS provider not configured (AFRICAS_TALKING_API_KEY / AFRICAS_TALKING_USERNAME missing).",
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'skipped_unconfigured', errorMessage: 'SMS provider not configured.' };
      }
      const phone = normalizeUgPhoneE164(delivery.recipientAddress);
      if (!phone) {
        await db
          .update(notificationDeliveries)
          .set({
            status: 'failed',
            errorMessage: 'No valid phone number on file for SMS.',
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'failed', errorMessage: 'No valid phone number on file for SMS.' };
      }
      const username = process.env['AFRICAS_TALKING_USERNAME']!;
      const endpoint =
        username.toLowerCase() === 'sandbox'
          ? 'https://api.sandbox.africastalking.com/version1/messaging'
          : 'https://api.africastalking.com/version1/messaging';
      const form = new URLSearchParams({
        username,
        to: phone,
        message: `Hope Vet: ${externalText}`.slice(0, 320),
      });
      if (process.env['AFRICAS_TALKING_SENDER_ID']) {
        form.set('from', process.env['AFRICAS_TALKING_SENDER_ID']);
      }
      const res = await fetchWithTimeout(endpoint, {
        method: 'POST',
        headers: {
          apiKey: process.env['AFRICAS_TALKING_API_KEY']!,
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      const json = (await res.json().catch(() => ({}))) as {
        SMSMessageData?: {
          Recipients?: Array<{ statusCode?: number; status?: string; messageId?: string }>;
        };
      };
      const recipient = json.SMSMessageData?.Recipients?.[0];
      const ok = res.ok && recipient && (recipient.statusCode === 100 || recipient.statusCode === 101);
      if (!ok) {
        const errMsg = recipient?.status || `SMS gateway failed (HTTP ${res.status}).`;
        await db
          .update(notificationDeliveries)
          .set({
            provider: 'africas_talking',
            status: 'failed',
            attemptCount: delivery.attemptCount + 1,
            errorMessage: errMsg,
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'failed', errorMessage: errMsg };
      }
      await db
        .update(notificationDeliveries)
        .set({
          provider: 'africas_talking',
          providerMessageId: recipient.messageId ?? null,
          status: 'sent',
          attemptCount: delivery.attemptCount + 1,
          sentAt: now,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(notificationDeliveries.id, deliveryId));
      return { status: 'sent', providerMessageId: recipient.messageId ?? null };
    }

    if (delivery.channel === 'whatsapp') {
      if (!config.whatsapp.configured) {
        await db
          .update(notificationDeliveries)
          .set({
            provider: 'unconfigured',
            status: 'skipped_unconfigured',
            errorMessage:
              'WhatsApp Business Cloud API not configured (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID missing).',
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return {
          status: 'skipped_unconfigured',
          errorMessage: 'WhatsApp provider not configured.',
        };
      }
      const phone = normalizeUgPhoneE164(delivery.recipientAddress)?.replace('+', '');
      if (!phone) {
        await db
          .update(notificationDeliveries)
          .set({
            status: 'failed',
            errorMessage: 'No valid WhatsApp phone number on file.',
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'failed', errorMessage: 'No valid WhatsApp phone number on file.' };
      }
      const waUrl = `https://graph.facebook.com/v20.0/${encodeURIComponent(process.env['WHATSAPP_PHONE_NUMBER_ID']!)}/messages`;
      const res = await fetchWithTimeout(waUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env['WHATSAPP_ACCESS_TOKEN']}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'text',
          text: { body: `Hope Veterinary Services\n${externalText}` },
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string };
      };
      const waId = json.messages?.[0]?.id;
      if (!res.ok || !waId) {
        const errMsg = json.error?.message || `WhatsApp API failed (HTTP ${res.status}).`;
        await db
          .update(notificationDeliveries)
          .set({
            provider: 'whatsapp_cloud',
            status: 'failed',
            attemptCount: delivery.attemptCount + 1,
            errorMessage: errMsg,
            updatedAt: now,
          })
          .where(eq(notificationDeliveries.id, deliveryId));
        return { status: 'failed', errorMessage: errMsg };
      }
      await db
        .update(notificationDeliveries)
        .set({
          provider: 'whatsapp_cloud',
          providerMessageId: waId,
          status: 'sent',
          attemptCount: delivery.attemptCount + 1,
          sentAt: now,
          errorMessage: null,
          updatedAt: now,
        })
        .where(eq(notificationDeliveries.id, deliveryId));
      return { status: 'sent', providerMessageId: waId };
    }

    return { status: 'delivered' };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Network error calling notification provider.';
    await db
      .update(notificationDeliveries)
      .set({
        status: 'failed',
        attemptCount: delivery.attemptCount + 1,
        errorMessage: errMsg,
        updatedAt: new Date(),
      })
      .where(eq(notificationDeliveries.id, deliveryId));
    return { status: 'failed', errorMessage: errMsg };
  }
}

export interface CreateNotificationInput {
  clientMutationId?: string | null;
  dedupeKey?: string | null;
  recipientType: 'user' | 'customer' | 'staff_role';
  recipientUserId?: number | null;
  recipientCustomerId?: number | null;
  requiredPermission?: string | null;
  category: NotificationCategory;
  severity?: NotificationSeverity;
  title: string;
  previewText?: string;
  body: string;
  isConfidentialClinical?: boolean;
  entityType?: string | null;
  entityId?: number | null;
  actionModule?: string | null;
  createdByUserId?: number | null;
  createdByName?: string | null;
  /** Optional explicit external channels to attempt (respecting user preferences & provider config). */
  requestedChannels?: DeliveryChannel[];
  /** Override email/phone when recipient is not yet linked to a customer row. */
  overrideEmail?: string | null;
  overridePhone?: string | null;
}

export async function createNotification(input: CreateNotificationInput): Promise<{
  created: boolean;
  notificationId: number | null;
}> {
  try {
    // Check deduplication before inserting
    if (input.clientMutationId) {
      const existing = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.clientMutationId, input.clientMutationId))
        .limit(1);
      if (existing.length > 0) return { created: false, notificationId: existing[0].id };
    }
    if (input.dedupeKey) {
      const existing = await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.dedupeKey, input.dedupeKey))
        .limit(1);
      if (existing.length > 0) return { created: false, notificationId: existing[0].id };
    }

    const confidential = isConfidentialCategory(input.category, input.isConfidentialClinical);
    const previewText = buildSafePreview({
      category: input.category,
      isConfidentialClinical: confidential,
      previewText: input.previewText,
      body: input.body,
    });

    // Resolve customer contact info & linked user preferences when applicable
    let targetUserId = input.recipientUserId ?? null;
    let targetEmail = input.overrideEmail ?? null;
    let targetPhone = input.overridePhone ?? null;

    if (input.recipientType === 'customer' && input.recipientCustomerId) {
      const [cust] = await db
        .select({
          userId: customers.userId,
          email: customers.email,
          phone: customers.phone,
        })
        .from(customers)
        .where(eq(customers.id, input.recipientCustomerId))
        .limit(1);
      if (cust) {
        targetUserId = targetUserId ?? cust.userId ?? null;
        targetEmail = targetEmail ?? cust.email ?? null;
        targetPhone = targetPhone ?? cust.phone ?? null;
      }
    }

    let prefs: typeof notificationPreferences.$inferSelect | null = null;
    if (targetUserId) {
      const [foundPrefs] = await db
        .select()
        .from(notificationPreferences)
        .where(eq(notificationPreferences.userId, targetUserId))
        .limit(1);
      prefs = foundPrefs ?? null;
    }

    const mutedList = Array.isArray(prefs?.mutedCategories) ? prefs!.mutedCategories : [];
    const isMuted = mutedList.includes(input.category);

    const [inserted] = await db
      .insert(notifications)
      .values({
        clientMutationId: input.clientMutationId ?? null,
        dedupeKey: input.dedupeKey ?? null,
        recipientType: input.recipientType,
        recipientUserId: input.recipientType === 'user' ? targetUserId : null,
        recipientCustomerId: input.recipientCustomerId ?? null,
        requiredPermission: input.requiredPermission ?? null,
        category: input.category,
        severity: input.severity ?? 'info',
        title: input.title.trim().slice(0, 140),
        previewText,
        body: input.body.trim().slice(0, 2000),
        isConfidentialClinical: confidential,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        actionModule: input.actionModule ?? null,
        createdByUserId: input.createdByUserId ?? null,
        createdByName: input.createdByName ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: notifications.id });

    if (!inserted) return { created: false, notificationId: null };

    const now = new Date();
    // Always record honest in-app delivery status
    await db.insert(notificationDeliveries).values({
      notificationId: inserted.id,
      channel: 'in_app',
      recipientAddress: input.recipientType === 'staff_role' ? `perm:${input.requiredPermission ?? 'dashboard.view'}` : `user:${targetUserId ?? 'customer'}`,
      provider: 'in_app',
      status: isMuted || (prefs && !prefs.inAppEnabled) ? 'skipped_preference' : 'delivered',
      deliveredAt: isMuted || (prefs && !prefs.inAppEnabled) ? null : now,
      updatedAt: now,
    });

    // Dispatch requested external channels honestly (never fabricating success)
    const externalChannels = (input.requestedChannels ?? []).filter((c) => c !== 'in_app');
    const config = getChannelConfigurationStatus();

    for (const channel of externalChannels) {
      if (isMuted) {
        await db.insert(notificationDeliveries).values({
          notificationId: inserted.id,
          channel,
          recipientAddress: channel === 'email' ? targetEmail : targetPhone,
          provider: 'none',
          status: 'skipped_preference',
          errorMessage: 'Category muted in user notification preferences.',
        });
        continue;
      }

      const enabledByPref =
        channel === 'email'
          ? Boolean(prefs?.emailEnabled)
          : channel === 'sms'
            ? Boolean(prefs?.smsEnabled)
            : Boolean(prefs?.whatsappEnabled);

      // For account decisions, always evaluate channel configuration even if user hasn't set prefs yet
      const isMandatoryLifecycle =
        input.category === 'account_approval' ||
        input.category === 'account_rejection' ||
        input.category === 'account_info_request';

      if (prefs && !enabledByPref && !isMandatoryLifecycle) {
        await db.insert(notificationDeliveries).values({
          notificationId: inserted.id,
          channel,
          recipientAddress: channel === 'email' ? targetEmail : targetPhone,
          provider: 'none',
          status: 'skipped_preference',
          errorMessage: `Channel disabled in user preferences.`,
        });
        continue;
      }

      const address = channel === 'email' ? targetEmail : targetPhone;
      if (!address) continue;

      const channelCfg = config[channel];
      const [delRow] = await db
        .insert(notificationDeliveries)
        .values({
          notificationId: inserted.id,
          channel,
          recipientAddress: address,
          provider: channelCfg.configured ? channelCfg.provider : 'unconfigured',
          status: channelCfg.configured ? 'queued' : 'skipped_unconfigured',
          errorMessage: channelCfg.configured
            ? null
            : `${channel.toUpperCase()} provider not configured (${channelCfg.missingEnv.join(', ')} missing).`,
        })
        .returning({ id: notificationDeliveries.id });

      if (channelCfg.configured && delRow) {
        // Fire-and-forget external dispatch so API calls stay responsive
        void dispatchExternalDelivery(delRow.id).catch((e) => {
          console.error(`External ${channel} dispatch failed:`, e);
        });
      }
    }

    return { created: true, notificationId: inserted.id };
  } catch (err) {
    console.error('createNotification failed:', err);
    return { created: false, notificationId: null };
  }
}

export function safeCreateNotification(input: CreateNotificationInput): void {
  void createNotification(input).catch((err) => {
    console.error('Background notification creation failed:', err);
  });
}

function addDaysIso(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Throttle periodic automated alert scans per process to prevent unnecessary DB churn
let lastStaffAlertScanMs = 0;
const lastCustomerScanMap = new Map<number, number>();

export async function generateScheduledAlertsForStaff(force = false): Promise<number> {
  const nowMs = Date.now();
  if (!force && nowMs - lastStaffAlertScanMs < 60_000) return 0;
  lastStaffAlertScanMs = nowMs;

  const todayIso = clinicToday();
  const tomorrowIso = addDaysIso(todayIso, 1);
  const plus14Iso = addDaysIso(todayIso, 14);
  const plus30Iso = addDaysIso(todayIso, 30);
  let createdCount = 0;

  try {
    const [
      pendingApprovals,
      upcomingAppts,
      dueFollowUps,
      activeProducts,
      failedSyncs,
      unpaidInvoices,
      pendingEmergencies,
    ] = await Promise.all([
      db
        .select({ cnt: sql<number>`count(*)::int` })
        .from(customers)
        .where(inArray(customers.approvalStatus, ['pending_approval', 'needs_info'])),
      db
        .select({
          id: appointments.id,
          bookingRef: appointments.bookingRef,
          customerName: appointments.customerName,
          appointmentDate: appointments.appointmentDate,
          appointmentTime: appointments.appointmentTime,
        })
        .from(appointments)
        .where(
          and(
            inArray(appointments.status, ['confirmed', 'approved', 'pending']),
            lte(appointments.appointmentDate, tomorrowIso),
            sql`${appointments.appointmentDate} >= ${todayIso}`,
          ),
        )
        .limit(20),
      db
        .select({
          id: followUpVisits.id,
          animalId: followUpVisits.animalId,
          dueDate: followUpVisits.dueDate,
        })
        .from(followUpVisits)
        .where(
          and(
            inArray(followUpVisits.status, ['scheduled', 'missed']),
            lte(followUpVisits.dueDate, plus14Iso),
          ),
        )
        .limit(25),
      db.select().from(products).where(eq(products.isActive, true)).limit(300),
      db
        .select({ cnt: sql<number>`count(*)::int` })
        .from(syncLogs)
        .where(inArray(syncLogs.status, ['error', 'conflict'])),
      db
        .select({
          id: invoices.id,
          invoiceNumber: invoices.invoiceNumber,
          totalUgx: invoices.totalUgx,
          amountPaidUgx: invoices.amountPaidUgx,
          dueDate: invoices.dueDate,
        })
        .from(invoices)
        .where(and(eq(invoices.isReversed, false), ne(invoices.status, 'void'), ne(invoices.status, 'paid')))
        .limit(50),
      db
        .select({
          id: serviceRequests.id,
          bookingRef: serviceRequests.bookingRef,
          urgency: serviceRequests.urgency,
        })
        .from(serviceRequests)
        .where(and(eq(serviceRequests.requestKind, 'on_call'), eq(serviceRequests.status, 'pending')))
        .limit(20),
    ]);

    const approvalCnt = Number(pendingApprovals[0]?.cnt ?? 0);
    if (approvalCnt > 0) {
      const r = await createNotification({
        dedupeKey: `staff:pending_approval:${todayIso}:${approvalCnt}`,
        recipientType: 'staff_role',
        requiredPermission: 'customers.approve',
        category: 'pending_approval',
        severity: 'warning',
        title: 'Pending Customer Approvals',
        body: `${approvalCnt} customer registration(s) are waiting for veterinarian review and approval.`,
        entityType: 'customer',
        actionModule: 'customer_approvals',
      });
      if (r.created) createdCount++;
    }

    for (const appt of upcomingAppts) {
      const r = await createNotification({
        dedupeKey: `staff:upcoming_appt:${appt.id}:${appt.appointmentDate}`,
        recipientType: 'staff_role',
        requiredPermission: 'appointments.view',
        category: 'upcoming_appointment',
        severity: appt.appointmentDate === todayIso ? 'warning' : 'info',
        title: `Upcoming Appointment (${appt.appointmentDate})`,
        body: `Booking ${appt.bookingRef} for ${appt.customerName} is scheduled for ${appt.appointmentDate} at ${appt.appointmentTime}.`,
        entityType: 'appointment',
        entityId: appt.id,
        actionModule: 'appointments',
      });
      if (r.created) createdCount++;
    }

    for (const req of pendingEmergencies) {
      const r = await createNotification({
        dedupeKey: `staff:emergency_req:${req.id}:${todayIso}`,
        recipientType: 'staff_role',
        requiredPermission: 'appointments.view',
        category: 'emergency_request',
        severity: 'urgent',
        title: `Pending On-Call Request (${req.bookingRef})`,
        body: `On-call service request ${req.bookingRef} (${req.urgency}) requires staff triage and response.`,
        isConfidentialClinical: true,
        entityType: 'service_request',
        entityId: req.id,
        actionModule: 'appointments',
      });
      if (r.created) createdCount++;
    }

    if (dueFollowUps.length > 0) {
      const r = await createNotification({
        dedupeKey: `staff:follow_ups:${todayIso}:${dueFollowUps.length}`,
        recipientType: 'staff_role',
        requiredPermission: 'patients.view',
        category: 'pending_follow_up',
        severity: 'warning',
        title: 'Pending Clinical Follow-Ups',
        body: `${dueFollowUps.length} animal follow-up visit(s) are due within 14 days or missed. Review in Patients & Clinic.`,
        isConfidentialClinical: true,
        entityType: 'follow_up',
        actionModule: 'patients',
      });
      if (r.created) createdCount++;
    }

    const lowStock = activeProducts.filter((p) => p.stockQty <= p.reorderLevel);
    if (lowStock.length > 0) {
      const names = lowStock.slice(0, 4).map((p) => `${p.name} (${p.stockQty} left)`).join(', ');
      const r = await createNotification({
        dedupeKey: `staff:low_inventory:${todayIso}:${lowStock.length}`,
        recipientType: 'staff_role',
        requiredPermission: 'inventory.view',
        category: 'low_inventory',
        severity: 'warning',
        title: 'Low Inventory Alert',
        body: `${lowStock.length} product(s) are at or below reorder threshold: ${names}${lowStock.length > 4 ? '…' : ''}.`,
        entityType: 'product',
        actionModule: 'inventory',
      });
      if (r.created) createdCount++;
    }

    const expiring = activeProducts.filter((p) => Boolean(p.expiryDate) && p.expiryDate! <= plus30Iso);
    if (expiring.length > 0) {
      const names = expiring.slice(0, 4).map((p) => `${p.name} (exp ${p.expiryDate})`).join(', ');
      const r = await createNotification({
        dedupeKey: `staff:expiring_product:${todayIso}:${expiring.length}`,
        recipientType: 'staff_role',
        requiredPermission: 'inventory.view',
        category: 'expiring_product',
        severity: 'urgent',
        title: 'Expiring Products Alert',
        body: `${expiring.length} product(s) expire within 30 days or are already expired: ${names}${expiring.length > 4 ? '…' : ''}.`,
        entityType: 'product',
        actionModule: 'inventory',
      });
      if (r.created) createdCount++;
    }

    const syncErrCnt = Number(failedSyncs[0]?.cnt ?? 0);
    if (syncErrCnt > 0) {
      const r = await createNotification({
        dedupeKey: `staff:sync_failed:${todayIso}:${syncErrCnt}`,
        recipientType: 'staff_role',
        requiredPermission: 'dashboard.view',
        category: 'sync_failed',
        severity: 'urgent',
        title: 'Failed Synchronisation Records',
        body: `${syncErrCnt} offline sync operation(s) recorded an error or conflict on the server. Review in Offline & Sync Center.`,
        entityType: 'sync_queue',
        actionModule: 'sync',
      });
      if (r.created) createdCount++;
    }

    const outstanding = unpaidInvoices.filter(
      (i) => Number(i.totalUgx) - Number(i.amountPaidUgx) > 0.01,
    );
    if (outstanding.length > 0) {
      const totalDue = outstanding.reduce(
        (s, i) => s + Math.max(0, Number(i.totalUgx) - Number(i.amountPaidUgx)),
        0,
      );
      const r = await createNotification({
        dedupeKey: `staff:outstanding_payment:${todayIso}:${outstanding.length}`,
        recipientType: 'staff_role',
        requiredPermission: 'finance.view',
        category: 'outstanding_payment',
        severity: 'warning',
        title: 'Outstanding Customer Payments',
        body: `${outstanding.length} invoice(s) have unpaid balances totalling UGX ${Math.round(totalDue).toLocaleString()}.`,
        entityType: 'invoice',
        actionModule: 'finance',
      });
      if (r.created) createdCount++;
    }
  } catch (err) {
    console.error('generateScheduledAlertsForStaff error:', err);
  }
  return createdCount;
}

export async function generateScheduledRemindersForCustomer(
  customerId: number,
  force = false,
): Promise<number> {
  const nowMs = Date.now();
  const prev = lastCustomerScanMap.get(customerId) ?? 0;
  if (!force && nowMs - prev < 60_000) return 0;
  lastCustomerScanMap.set(customerId, nowMs);

  const todayIso = clinicToday();
  const plus14Iso = addDaysIso(todayIso, 14);
  let createdCount = 0;

  try {
    const myAnimals = await db
      .select({ id: animals.id, tagOrName: animals.tagOrName })
      .from(animals)
      .where(eq(animals.customerId, customerId));
    if (myAnimals.length === 0) return 0;
    const animalIds = myAnimals.map((a) => a.id);
    const nameMap = new Map(myAnimals.map((a) => [a.id, a.tagOrName]));

    const [vaxRows, dwRows, fuRows] = await Promise.all([
      db
        .select()
        .from(vaccinations)
        .where(
          and(
            inArray(vaccinations.animalId, animalIds),
            sql`${vaccinations.nextDueDate} IS NOT NULL`,
            lte(vaccinations.nextDueDate, plus14Iso),
          ),
        ),
      db
        .select()
        .from(dewormings)
        .where(
          and(
            inArray(dewormings.animalId, animalIds),
            sql`${dewormings.nextDueDate} IS NOT NULL`,
            lte(dewormings.nextDueDate, plus14Iso),
          ),
        ),
      db
        .select()
        .from(followUpVisits)
        .where(
          and(
            inArray(followUpVisits.animalId, animalIds),
            inArray(followUpVisits.status, ['scheduled', 'missed']),
            lte(followUpVisits.dueDate, plus14Iso),
          ),
        ),
    ]);

    for (const v of vaxRows) {
      const aName = nameMap.get(v.animalId) ?? 'your animal';
      const r = await createNotification({
        dedupeKey: `cust:${customerId}:vax:${v.id}:${v.nextDueDate}`,
        recipientType: 'customer',
        recipientCustomerId: customerId,
        category: 'vaccination_reminder',
        severity: v.nextDueDate! <= todayIso ? 'urgent' : 'warning',
        title: `Vaccination Reminder — ${aName}`,
        body: `${aName} is due for ${v.vaccineName} on ${v.nextDueDate}. Please book a clinic or field visit to stay protected.`,
        isConfidentialClinical: true,
        entityType: 'vaccination',
        entityId: v.id,
        actionModule: 'animals',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
      if (r.created) createdCount++;
    }

    for (const d of dwRows) {
      const aName = nameMap.get(d.animalId) ?? 'your animal';
      const r = await createNotification({
        dedupeKey: `cust:${customerId}:deworm:${d.id}:${d.nextDueDate}`,
        recipientType: 'customer',
        recipientCustomerId: customerId,
        category: 'deworming_reminder',
        severity: d.nextDueDate! <= todayIso ? 'warning' : 'info',
        title: `Deworming Reminder — ${aName}`,
        body: `${aName} is due for deworming (${d.productName}) on ${d.nextDueDate}.`,
        isConfidentialClinical: true,
        entityType: 'deworming',
        entityId: d.id,
        actionModule: 'animals',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
      if (r.created) createdCount++;
    }

    for (const f of fuRows) {
      const aName = nameMap.get(f.animalId) ?? 'your animal';
      const r = await createNotification({
        dedupeKey: `cust:${customerId}:followup:${f.id}:${f.dueDate}`,
        recipientType: 'customer',
        recipientCustomerId: customerId,
        category: 'follow_up_visit',
        severity: f.status === 'missed' || f.dueDate <= todayIso ? 'warning' : 'info',
        title: `Follow-Up Visit Reminder — ${aName}`,
        body: `A veterinary follow-up visit for ${aName} is scheduled for ${f.dueDate} (${f.reason}).`,
        isConfidentialClinical: true,
        entityType: 'follow_up',
        entityId: f.id,
        actionModule: 'appointments',
        requestedChannels: ['email', 'sms', 'whatsapp'],
      });
      if (r.created) createdCount++;
    }
  } catch (err) {
    console.error('generateScheduledRemindersForCustomer error:', err);
  }
  return createdCount;
}

export function generateClientMutationId(): string {
  return `ntf-${crypto.randomUUID()}`;
}
