/**
 * @fileoverview Shared In-App Notification Centre for Staff & Customer Portals.
 *
 * Features:
 * - Persistent Inbox with unread/category/search filters & confidentiality-safe previews.
 * - Offline reading, offline mark-as-read (queued), and offline vet-instruction queueing.
 * - Honest external Delivery Status log (Email / SMS / WhatsApp) — never fabricates delivery.
 * - Per-user Notification Preferences including `hideClinicalPreviews` (default ON).
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  Clock,
  Eye,
  EyeOff,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Textarea } from '@/src/components/ui/fields.tsx';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { useSyncStatus } from '@/src/hooks/useSyncStatus.ts';
import { auth, authFetch } from '@/src/lib/firebase.ts';
import {
  offlineDb,
  type LocalNotificationPrefsRecord,
  type LocalNotificationRecord,
} from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';

interface DeliveryEntry {
  id: number;
  notificationId?: number;
  notificationTitle?: string;
  category?: string;
  channel: 'in_app' | 'email' | 'sms' | 'whatsapp';
  recipientMasked?: string | null;
  provider?: string | null;
  providerMessageId?: string | null;
  status: string;
  errorMessage?: string | null;
  attemptCount?: number;
  sentAt?: string | null;
  deliveredAt?: string | null;
  createdAt?: string;
}

interface ChannelStatus {
  inApp: { configured: boolean; label: string };
  email: { configured: boolean; provider: string; label: string; missingEnv: string[] };
  sms: { configured: boolean; provider: string; label: string; missingEnv: string[] };
  whatsapp: { configured: boolean; provider: string; label: string; missingEnv: string[] };
}

interface NotificationItem {
  id: number;
  clientMutationId?: string | null;
  category: string;
  severity: 'info' | 'warning' | 'urgent';
  title: string;
  previewText: string;
  body: string;
  isConfidentialClinical: boolean;
  actionModule?: string | null;
  createdByName?: string | null;
  createdAt: string;
  isRead: boolean;
  readAt?: string | null;
  syncState?: 'synced' | 'pending' | 'failed';
  deliveries: DeliveryEntry[];
}

interface PrefsState {
  inAppEnabled: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  hideClinicalPreviews: boolean;
  mutedCategories: string[];
}

const DEFAULT_PREFS: PrefsState = {
  inAppEnabled: true,
  emailEnabled: false,
  smsEnabled: false,
  whatsappEnabled: false,
  hideClinicalPreviews: true,
  mutedCategories: [],
};

const CATEGORY_LABELS: Record<string, string> = {
  account_approval: 'Account approval',
  account_rejection: 'Account rejection',
  account_info_request: 'Additional info request',
  appointment_request: 'Appointment requests',
  appointment_confirmed: 'Appointment confirmation',
  appointment_rescheduled: 'Appointment rescheduling',
  appointment_cancelled: 'Appointment cancellation',
  on_call_update: 'On-call request updates',
  vaccination_reminder: 'Vaccination reminders',
  deworming_reminder: 'Deworming reminders',
  follow_up_visit: 'Follow-up visits',
  invoice_created: 'New invoices',
  payment_receipt: 'Payment receipts',
  vet_instruction: 'Veterinary instructions',
  customer_registration: 'New customer registrations',
  pending_approval: 'Pending customer approvals',
  new_appointment: 'New appointments',
  emergency_request: 'Emergency requests',
  upcoming_appointment: 'Upcoming appointments',
  pending_follow_up: 'Pending clinical follow-ups',
  low_inventory: 'Low inventory alerts',
  expiring_product: 'Expiring products alerts',
  sync_failed: 'Failed synchronisation',
  outstanding_payment: 'Outstanding payments',
};

const CUSTOMER_CATEGORIES = [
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
];

const STAFF_CATEGORIES = [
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
];

function formatDeliveryBadge(status: string): { label: string; cls: string } {
  switch (status) {
    case 'delivered':
      return { label: 'Delivered', cls: 'bg-forest-50 text-forest-800 border-forest-200' };
    case 'sent':
      return { label: 'Sent to provider', cls: 'bg-sage-100 text-forest-900 border-sage-300' };
    case 'queued':
    case 'pending_provider':
      return { label: 'Queued', cls: 'bg-gold-50 text-gold-800 border-gold-200' };
    case 'skipped_unconfigured':
      return { label: 'Not configured', cls: 'bg-sage-50 text-ink-600 border-sage-200' };
    case 'skipped_preference':
      return { label: 'Muted by preference', cls: 'bg-sage-50 text-ink-500 border-sage-200' };
    case 'skipped_offline':
      return { label: 'Pending sync (offline)', cls: 'bg-gold-50 text-gold-800 border-gold-300' };
    case 'failed':
      return { label: 'Failed', cls: 'bg-red-50 text-red-700 border-red-200' };
    default:
      return { label: status, cls: 'bg-sage-50 text-ink-600 border-sage-200' };
  }
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return iso;
  const diffMin = Math.round((Date.now() - ts) / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(iso).toLocaleDateString();
}

export interface NotificationCenterProps {
  mode: 'staff' | 'customer';
  onNavigate?: (moduleId: string) => void;
  onUnreadCountChange?: (count: number) => void;
}

export function NotificationCenter({
  mode,
  onNavigate,
  onUnreadCountChange,
}: NotificationCenterProps) {
  const { hasPermission } = useAuth();
  const { isOnline } = useSyncStatus();
  const ownerUid = auth.currentUser?.uid ?? 'local';

  const [tab, setTab] = useState<'inbox' | 'deliveries' | 'preferences'>('inbox');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryEntry[]>([]);
  const [channels, setChannels] = useState<ChannelStatus | null>(null);
  const [prefs, setPrefs] = useState<PrefsState>(DEFAULT_PREFS);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [usingOfflineCache, setUsingOfflineCache] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [filterMode, setFilterMode] = useState<'all' | 'unread' | 'urgent' | 'confidential'>('all');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [savingPrefs, setSavingPrefs] = useState(false);

  // Staff "Send Veterinary Instruction" state
  const canSendInstruction =
    mode === 'staff' &&
    (hasPermission('consultations.manage') ||
      hasPermission('patients.manage') ||
      hasPermission('customers.manage'));
  const [showCompose, setShowCompose] = useState(false);
  const [customersList, setCustomersList] = useState<Array<{ id: number; fullName: string; phone?: string | null }>>([]);
  const [instCustomerId, setInstCustomerId] = useState('');
  const [instTitle, setInstTitle] = useState('');
  const [instMessage, setInstMessage] = useState('');
  const [instSeverity, setInstSeverity] = useState<'info' | 'warning' | 'urgent'>('warning');
  const [instChannels, setInstChannels] = useState<Array<'in_app' | 'email' | 'sms' | 'whatsapp'>>(['in_app']);
  const [sendingInst, setSendingInst] = useState(false);

  const loadFromOfflineCache = useCallback(async () => {
    const [cachedNotifs, cachedPrefs] = await Promise.all([
      offlineDb.notifications.where('ownerUid').equals(ownerUid).toArray(),
      offlineDb.notificationPreferences.get(ownerUid),
    ]);
    cachedNotifs.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const mapped: NotificationItem[] = cachedNotifs.map((n, idx) => ({
      id: n.serverId ?? -(idx + 1),
      clientMutationId: n.clientMutationId ?? null,
      category: n.category,
      severity: n.severity,
      title: n.title,
      previewText: n.previewText,
      body: n.body,
      isConfidentialClinical: n.isConfidentialClinical,
      actionModule: n.actionModule ?? null,
      createdByName: n.createdByName ?? null,
      createdAt: n.createdAt,
      isRead: n.isRead,
      readAt: n.readAt ?? null,
      syncState: n.syncState,
      deliveries: (() => {
        if (!n.deliveriesJson) return [];
        try {
          const parsed = JSON.parse(n.deliveriesJson) as unknown;
          return Array.isArray(parsed) ? (parsed as DeliveryEntry[]) : [];
        } catch {
          return [];
        }
      })(),
    }));
    setItems(mapped);
    onUnreadCountChange?.(mapped.filter((i) => !i.isRead).length);
    if (cachedPrefs) {
      setPrefs({
        inAppEnabled: cachedPrefs.inAppEnabled,
        emailEnabled: cachedPrefs.emailEnabled,
        smsEnabled: cachedPrefs.smsEnabled,
        whatsappEnabled: cachedPrefs.whatsappEnabled,
        hideClinicalPreviews: cachedPrefs.hideClinicalPreviews,
        mutedCategories: cachedPrefs.mutedCategories ?? [],
      });
    }
    setUsingOfflineCache(true);
  }, [ownerUid, onUnreadCountChange]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrMsg(null);
    if (!isOnline) {
      await loadFromOfflineCache();
      setLoading(false);
      return;
    }
    try {
      const [notifRes, delRes] = await Promise.all([
        authFetch('/api/notifications?limit=150'),
        authFetch('/api/notifications/deliveries'),
      ]);
      if (!notifRes.ok) throw new Error('Unable to load notifications.');
      const notifData = (await notifRes.json()) as {
        notifications: NotificationItem[];
        unreadCount: number;
        preferences: PrefsState;
        channels: ChannelStatus;
      };
      setItems(notifData.notifications);
      setPrefs({
        inAppEnabled: notifData.preferences.inAppEnabled,
        emailEnabled: notifData.preferences.emailEnabled,
        smsEnabled: notifData.preferences.smsEnabled,
        whatsappEnabled: notifData.preferences.whatsappEnabled,
        hideClinicalPreviews: notifData.preferences.hideClinicalPreviews,
        mutedCategories: notifData.preferences.mutedCategories ?? [],
      });
      setChannels(notifData.channels);
      setUsingOfflineCache(false);
      onUnreadCountChange?.(notifData.unreadCount);

      if (delRes.ok) {
        const delData = (await delRes.json()) as { deliveries: DeliveryEntry[]; channels?: ChannelStatus };
        setDeliveries(delData.deliveries ?? []);
        if (delData.channels) setChannels(delData.channels);
      }

      // Mirror into IndexedDB for offline reading
      const nowIso = new Date().toISOString();
      const cacheRows: LocalNotificationRecord[] = notifData.notifications.map((n) => ({
        key: `${ownerUid}:${n.id}`,
        ownerUid,
        serverId: n.id,
        clientMutationId: n.clientMutationId ?? undefined,
        category: n.category,
        severity: n.severity,
        title: n.title,
        previewText: n.previewText,
        body: n.body,
        isConfidentialClinical: n.isConfidentialClinical,
        actionModule: n.actionModule ?? null,
        createdByName: n.createdByName ?? null,
        isRead: n.isRead,
        readAt: n.readAt ?? null,
        syncState: 'synced',
        deliveriesJson: JSON.stringify(n.deliveries ?? []),
        createdAt: n.createdAt,
        updatedAt: nowIso,
      }));
      await offlineDb.transaction('rw', offlineDb.notifications, offlineDb.notificationPreferences, async () => {
        const pendingLocal = await offlineDb.notifications
          .where('ownerUid')
          .equals(ownerUid)
          .filter((r) => r.syncState === 'pending')
          .toArray();
        await offlineDb.notifications.where('ownerUid').equals(ownerUid).delete();
        if (cacheRows.length > 0) await offlineDb.notifications.bulkPut(cacheRows);
        if (pendingLocal.length > 0) await offlineDb.notifications.bulkPut(pendingLocal);
        const prefRow: LocalNotificationPrefsRecord = {
          ownerUid,
          inAppEnabled: notifData.preferences.inAppEnabled,
          emailEnabled: notifData.preferences.emailEnabled,
          smsEnabled: notifData.preferences.smsEnabled,
          whatsappEnabled: notifData.preferences.whatsappEnabled,
          hideClinicalPreviews: notifData.preferences.hideClinicalPreviews,
          mutedCategories: notifData.preferences.mutedCategories ?? [],
          updatedAt: nowIso,
        };
        await offlineDb.notificationPreferences.put(prefRow);
      });
    } catch {
      await loadFromOfflineCache();
    } finally {
      setLoading(false);
    }
  }, [authFetch, isOnline, loadFromOfflineCache, onUnreadCountChange, ownerUid]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!showCompose || !canSendInstruction) return;
    const loadCustomers = async () => {
      if (!isOnline) {
        const local = await offlineDb.customers.toArray();
        setCustomersList(
          local
            .filter((c) => c.serverId && c.serverId > 0)
            .map((c) => ({
              id: c.serverId!,
              fullName: String(c.data['fullName'] ?? 'Customer'),
              phone: c.data['phone'] ? String(c.data['phone']) : null,
            })),
        );
        return;
      }
      try {
        const res = await authFetch('/api/portal/customers');
        if (res.ok) {
          const data = (await res.json()) as { customers: Array<{ id: number; fullName: string; phone?: string | null }> };
          setCustomersList(data.customers ?? []);
        }
      } catch {
        // Ignore gracefully; user can retry when online
      }
    };
    void loadCustomers();
  }, [authFetch, canSendInstruction, isOnline, showCompose]);

  const handleRefreshAlerts = async () => {
    if (!isOnline) {
      await loadFromOfflineCache();
      setStatusMsg('Showing locally cached notifications (offline).');
      return;
    }
    setRefreshing(true);
    setStatusMsg(null);
    try {
      await authFetch('/api/notifications/refresh-alerts', { method: 'POST' });
      await loadAll();
      setStatusMsg('Alerts and reminders refreshed.');
    } catch {
      setErrMsg('Unable to refresh alerts right now.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleMarkRead = async (item: NotificationItem) => {
    if (item.isRead) return;
    const nowIso = new Date().toISOString();
    setItems((prev) => {
      const next = prev.map((x) => (x.id === item.id ? { ...x, isRead: true, readAt: nowIso } : x));
      onUnreadCountChange?.(next.filter((x) => !x.isRead).length);
      return next;
    });
    if (item.id > 0) {
      await offlineDb.notifications.update(`${ownerUid}:${item.id}`, {
        isRead: true,
        readAt: nowIso,
      });
    }
    if (!isOnline || item.id <= 0) {
      if (item.id > 0) {
        await queueOfflineMutation('notification_reads', 'create', {
          notificationId: item.id,
          customerScoped: true,
        });
      }
      setStatusMsg('Marked as read on this device — will sync when online.');
      return;
    }
    try {
      await authFetch(`/api/notifications/${item.id}/read`, { method: 'POST' });
    } catch {
      await queueOfflineMutation('notification_reads', 'create', {
        notificationId: item.id,
        customerScoped: true,
      });
    }
  };

  const handleMarkAllRead = async () => {
    const unreadItems = items.filter((i) => !i.isRead);
    if (unreadItems.length === 0) return;
    const nowIso = new Date().toISOString();
    setItems((prev) => prev.map((x) => ({ ...x, isRead: true, readAt: nowIso })));
    onUnreadCountChange?.(0);
    if (!isOnline) {
      for (const u of unreadItems) {
        if (u.id > 0) {
          await offlineDb.notifications.update(`${ownerUid}:${u.id}`, {
            isRead: true,
            readAt: nowIso,
          });
          await queueOfflineMutation('notification_reads', 'create', {
            notificationId: u.id,
            customerScoped: true,
          });
        }
      }
      setStatusMsg(`Marked ${unreadItems.length} alert(s) as read locally — will sync when online.`);
      return;
    }
    try {
      await authFetch('/api/notifications/read-all', { method: 'POST' });
      setStatusMsg('All notifications marked as read.');
    } catch {
      setErrMsg('Could not sync read status.');
    }
  };

  const handleToggleExpand = (item: NotificationItem) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(item.id)) next.delete(item.id);
      else next.add(item.id);
      return next;
    });
    if (!item.isRead) void handleMarkRead(item);
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    setStatusMsg(null);
    setErrMsg(null);
    if (!isOnline) {
      setErrMsg('Notification preferences must be saved while online.');
      setSavingPrefs(false);
      return;
    }
    try {
      const res = await authFetch('/api/notifications/preferences', {
        method: 'PATCH',
        body: JSON.stringify(prefs),
      });
      if (!res.ok) throw new Error('Unable to save preferences.');
      const nowIso = new Date().toISOString();
      await offlineDb.notificationPreferences.put({
        ownerUid,
        ...prefs,
        updatedAt: nowIso,
      });
      setStatusMsg('Notification preferences saved.');
    } catch (e) {
      setErrMsg(e instanceof Error ? e.message : 'Unable to save preferences.');
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleRetryDelivery = async (deliveryId: number) => {
    if (!isOnline) return;
    setStatusMsg(null);
    setErrMsg(null);
    try {
      const res = await authFetch(`/api/notifications/deliveries/${deliveryId}/retry`, {
        method: 'POST',
      });
      const data = (await res.json()) as { status?: string; errorMessage?: string | null };
      if (data.status === 'sent' || data.status === 'delivered') {
        setStatusMsg('Delivery confirmed by provider.');
      } else {
        setErrMsg(data.errorMessage || `Delivery status: ${data.status ?? 'unconfirmed'}`);
      }
      await loadAll();
    } catch {
      setErrMsg('Unable to retry external delivery.');
    }
  };

  const handleSendInstruction = async (e: React.FormEvent) => {
    e.preventDefault();
    const cid = Number(instCustomerId);
    if (!Number.isInteger(cid) || cid <= 0) {
      setErrMsg('Select a customer recipient.');
      return;
    }
    if (instTitle.trim().length < 3 || instMessage.trim().length < 5) {
      setErrMsg('Enter a clear title and veterinary care instruction.');
      return;
    }
    setSendingInst(true);
    setErrMsg(null);
    setStatusMsg(null);
    const payload = {
      customerId: cid,
      title: instTitle.trim(),
      message: instMessage.trim(),
      severity: instSeverity,
      channels: instChannels.length > 0 ? instChannels : ['in_app'],
    };

    try {
      if (!isOnline) {
        const mutId = await queueOfflineMutation('vet_instructions', 'create', payload);
        const nowIso = new Date().toISOString();
        await offlineDb.notifications.put({
          key: `${ownerUid}:queued:${mutId}`,
          ownerUid,
          clientMutationId: mutId,
          category: 'vet_instruction',
          severity: instSeverity,
          title: payload.title,
          previewText: 'New confidential veterinary instruction queued offline.',
          body: payload.message,
          isConfidentialClinical: true,
          actionModule: 'notifications',
          createdByName: 'Queued locally',
          isRead: true,
          syncState: 'pending',
          deliveriesJson: JSON.stringify([
            { id: -1, channel: 'in_app', status: 'skipped_offline', errorMessage: 'Queued offline — waiting for connection.' },
          ]),
          createdAt: nowIso,
          updatedAt: nowIso,
        });
        setStatusMsg('Instruction queued offline. Delivery status will update once synced.');
        setShowCompose(false);
        setInstTitle('');
        setInstMessage('');
        await loadFromOfflineCache();
        return;
      }

      const res = await authFetch('/api/notifications/instructions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string; ok?: boolean };
      if (!res.ok) throw new Error(data.error || 'Failed to send instruction.');
      setStatusMsg('Veterinary instruction sent. Confidential details are masked in previews and external messages.');
      setShowCompose(false);
      setInstTitle('');
      setInstMessage('');
      await loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to send veterinary instruction.');
    } finally {
      setSendingInst(false);
    }
  };

  const toggleMutedCategory = (cat: string) => {
    setPrefs((prev) => ({
      ...prev,
      mutedCategories: prev.mutedCategories.includes(cat)
        ? prev.mutedCategories.filter((c) => c !== cat)
        : [...prev.mutedCategories, cat],
    }));
  };

  const toggleInstChannel = (ch: 'in_app' | 'email' | 'sms' | 'whatsapp') => {
    setInstChannels((prev) =>
      prev.includes(ch) ? prev.filter((x) => x !== ch) : [...prev, ch],
    );
  };

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((n) => {
      if (filterMode === 'unread' && n.isRead) return false;
      if (filterMode === 'urgent' && n.severity !== 'urgent') return false;
      if (filterMode === 'confidential' && !n.isConfidentialClinical) return false;
      if (q) {
        const hay = `${n.title} ${n.previewText} ${CATEGORY_LABELS[n.category] ?? n.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, filterMode, search]);

  const unreadCount = useMemo(() => items.filter((n) => !n.isRead).length, [items]);
  const relevantCategories = mode === 'staff' ? STAFF_CATEGORIES : CUSTOMER_CATEGORIES;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-ink-900 flex items-center gap-2">
            <Bell className="h-6 w-6 text-forest-800" aria-hidden="true" />
            Notification Centre
          </h1>
          <p className="mt-1 text-xs text-ink-600">
            {mode === 'staff'
              ? 'Operational alerts, pending approvals, clinical follow-ups, inventory warnings, sync failures, and customer communication logs.'
              : 'Account updates, appointment confirmations, vaccination & deworming reminders, invoices, receipts, and confidential care instructions.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canSendInstruction && (
            <Button
              type="button"
              size="sm"
              onClick={() => setShowCompose(true)}
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              Send Vet Instruction
            </Button>
          )}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRefreshAlerts()}
            disabled={refreshing}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
          {unreadCount > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleMarkAllRead()}
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Mark All Read ({unreadCount})
            </Button>
          )}
        </div>
      </div>

      {/* Offline or status banners */}
      {usingOfflineCache && (
        <div className="flex items-center gap-2 rounded-lg border border-gold-300 bg-gold-50 px-4 py-2.5 text-xs text-ink-800">
          <WifiOff className="h-4 w-4 text-gold-700 shrink-0" aria-hidden="true" />
          <span>
            Offline mode — viewing your previously synced notifications. Read receipts and outgoing instructions are queued locally and will update once synced.
          </span>
        </div>
      )}
      {statusMsg && (
        <div className="rounded-lg border border-sage-300 bg-sage-100 px-4 py-2.5 text-xs text-forest-900">
          {statusMsg}
        </div>
      )}
      {errMsg && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
          {errMsg}
        </div>
      )}

      {/* Channel Configuration Honesty Bar */}
      {channels && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-forest-200 bg-forest-50/50 p-3 text-xs">
            <div className="flex items-center justify-between font-semibold text-forest-900">
              <span className="inline-flex items-center gap-1.5"><Bell className="h-3.5 w-3.5" /> In-App</span>
              <span className="text-[11px] font-mono text-forest-800">Active</span>
            </div>
            <p className="mt-1 text-[11px] text-ink-600">Delivered instantly when synced.</p>
          </div>
          <div className={`rounded-lg border p-3 text-xs ${channels.email.configured ? 'border-forest-200 bg-white' : 'border-sage-200 bg-sage-50/70'}`}>
            <div className="flex items-center justify-between font-semibold text-ink-900">
              <span className="inline-flex items-center gap-1.5"><Mail className="h-3.5 w-3.5" /> Email</span>
              <span className={`text-[11px] font-mono ${channels.email.configured ? 'text-forest-800' : 'text-gold-800'}`}>
                {channels.email.configured ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-ink-600">{channels.email.configured ? 'Resend API active.' : 'Delivery skipped until server keys are set.'}</p>
          </div>
          <div className={`rounded-lg border p-3 text-xs ${channels.sms.configured ? 'border-forest-200 bg-white' : 'border-sage-200 bg-sage-50/70'}`}>
            <div className="flex items-center justify-between font-semibold text-ink-900">
              <span className="inline-flex items-center gap-1.5"><Smartphone className="h-3.5 w-3.5" /> SMS</span>
              <span className={`text-[11px] font-mono ${channels.sms.configured ? 'text-forest-800' : 'text-gold-800'}`}>
                {channels.sms.configured ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-ink-600">{channels.sms.configured ? "Africa's Talking active." : 'Delivery skipped until server keys are set.'}</p>
          </div>
          <div className={`rounded-lg border p-3 text-xs ${channels.whatsapp.configured ? 'border-forest-200 bg-white' : 'border-sage-200 bg-sage-50/70'}`}>
            <div className="flex items-center justify-between font-semibold text-ink-900">
              <span className="inline-flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" /> WhatsApp</span>
              <span className={`text-[11px] font-mono ${channels.whatsapp.configured ? 'text-forest-800' : 'text-gold-800'}`}>
                {channels.whatsapp.configured ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-ink-600">{channels.whatsapp.configured ? 'Cloud API active.' : 'Delivery skipped until server keys are set.'}</p>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-sage-200 pb-2">
        {[
          { id: 'inbox' as const, label: `Inbox (${unreadCount} unread)`, icon: Bell },
          { id: 'deliveries' as const, label: 'Delivery Status', icon: Clock },
          { id: 'preferences' as const, label: 'Preferences & Privacy', icon: Settings2 },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-forest-800 text-white'
                  : 'text-ink-600 hover:bg-sage-100'
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* INBOX TAB */}
      {tab === 'inbox' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'unread', 'urgent', 'confidential'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilterMode(f)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium capitalize ${
                    filterMode === f
                      ? 'border-forest-800 bg-forest-50 text-forest-900'
                      : 'border-sage-200 bg-white text-ink-600 hover:bg-sage-50'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search notifications…"
                className="h-8 pl-8 text-xs"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 rounded-md border border-sage-200 bg-sage-50/70 px-3 py-2 text-[11px] text-ink-700">
            <ShieldCheck className="h-4 w-4 text-forest-800 shrink-0" aria-hidden="true" />
            <span>
              Confidential clinical information is masked in previews and external messages (SMS/WhatsApp/Email). Click an alert to reveal its full details inside your authenticated session.
            </span>
          </div>

          {loading ? (
            <div className="rounded-xl border border-sage-200 bg-white p-10 text-center text-xs text-ink-500">
              Loading notifications…
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="rounded-xl border border-sage-200 bg-white p-10 text-center text-xs text-ink-500">
              No notifications match your current filter.
            </div>
          ) : (
            <ul className="divide-y divide-sage-200 rounded-xl border border-sage-200 bg-white overflow-hidden">
              {filteredItems.map((n) => {
                const expanded = expandedIds.has(n.id);
                return (
                  <li
                    key={`${n.id}-${n.clientMutationId ?? ''}`}
                    className={`p-4 transition-colors ${!n.isRead ? 'bg-forest-50/35' : 'bg-white'}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => handleToggleExpand(n)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          {!n.isRead && (
                            <span className="h-2 w-2 rounded-full bg-gold-600 shrink-0" aria-label="Unread" />
                          )}
                          <span className={`text-sm font-semibold ${n.severity === 'urgent' ? 'text-red-800' : 'text-ink-900'}`}>
                            {n.title}
                          </span>
                          <span className="rounded border border-sage-200 bg-sage-50 px-1.5 py-0.5 text-[10px] font-medium text-ink-600">
                            {CATEGORY_LABELS[n.category] ?? n.category}
                          </span>
                          {n.isConfidentialClinical && (
                            <span className="inline-flex items-center gap-1 rounded border border-forest-200 bg-forest-50 px-1.5 py-0.5 text-[10px] font-medium text-forest-800">
                              <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                              Confidential
                            </span>
                          )}
                          {n.syncState === 'pending' && (
                            <span className="rounded border border-gold-300 bg-gold-50 px-1.5 py-0.5 text-[10px] font-medium text-gold-800">
                              Queued offline
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-ink-600">
                          {expanded ? n.body : n.previewText}
                        </p>
                      </button>

                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <span className="text-[11px] font-mono text-ink-500">
                          {formatRelativeTime(n.createdAt)}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleExpand(n)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-forest-800 hover:underline"
                          >
                            {expanded ? (
                              <><EyeOff className="h-3 w-3" /> Hide</>
                            ) : (
                              <><Eye className="h-3 w-3" /> {n.isConfidentialClinical ? 'View securely' : 'Details'}</>
                            )}
                          </button>
                          {!n.isRead && (
                            <button
                              type="button"
                              onClick={() => void handleMarkRead(n)}
                              className="text-[11px] font-medium text-ink-500 hover:text-ink-900"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {expanded && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-sage-100 pt-2.5 text-[11px] text-ink-600">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {n.createdByName && <span>From: <strong>{n.createdByName}</strong> ·</span>}
                          {n.deliveries.map((d) => {
                            const badge = formatDeliveryBadge(d.status);
                            return (
                              <span
                                key={`${d.id}-${d.channel}`}
                                className={`rounded border px-1.5 py-0.5 font-medium ${badge.cls}`}
                                title={d.errorMessage ?? undefined}
                              >
                                {d.channel}: {badge.label}
                              </span>
                            );
                          })}
                        </div>
                        {n.actionModule && onNavigate && n.actionModule !== 'notifications' && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 text-[11px]"
                            onClick={() => onNavigate(n.actionModule!)}
                          >
                            Open {n.actionModule.replace('_', ' ')}
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* DELIVERY STATUS TAB */}
      {tab === 'deliveries' && (
        <div className="rounded-xl border border-sage-200 bg-white overflow-hidden">
          <div className="border-b border-sage-100 px-4 py-3 text-xs text-ink-600 flex items-center justify-between">
            <span>External delivery statuses reflect verified provider responses only. Unconfigured providers are marked honestly as <strong>Not configured</strong>.</span>
          </div>
          {!isOnline ? (
            <p className="p-8 text-center text-xs text-ink-500">Connect to the internet to inspect live external delivery confirmations.</p>
          ) : deliveries.length === 0 ? (
            <p className="p-8 text-center text-xs text-ink-500">No delivery records yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-sage-50 text-[11px] font-semibold text-ink-600">
                  <tr>
                    <th className="px-4 py-2.5">Notification</th>
                    <th className="px-4 py-2.5">Channel</th>
                    <th className="px-4 py-2.5">Recipient</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Details</th>
                    <th className="px-4 py-2.5">Time</th>
                    {mode === 'staff' && <th className="px-4 py-2.5 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {deliveries.map((d) => {
                    const badge = formatDeliveryBadge(d.status);
                    return (
                      <tr key={d.id}>
                        <td className="px-4 py-2.5 font-medium text-ink-900">{d.notificationTitle ?? 'Notification'}</td>
                        <td className="px-4 py-2.5 uppercase font-mono text-[11px]">{d.channel}</td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-ink-600">{d.recipientMasked ?? '—'}</td>
                        <td className="px-4 py-2.5">
                          <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-[11px] text-ink-600 max-w-xs">
                          {d.errorMessage || (d.providerMessageId ? `Ref: ${d.providerMessageId}` : d.provider ?? '—')}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-ink-500">
                          {d.createdAt ? formatRelativeTime(d.createdAt) : '—'}
                        </td>
                        {mode === 'staff' && (
                          <td className="px-4 py-2.5 text-right">
                            {d.channel !== 'in_app' && (d.status === 'failed' || d.status === 'skipped_unconfigured') ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-7 text-[11px]"
                                onClick={() => void handleRetryDelivery(d.id)}
                              >
                                Retry
                              </Button>
                            ) : (
                              <span className="text-[11px] text-ink-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* PREFERENCES TAB */}
      {tab === 'preferences' && (
        <div className="space-y-6 rounded-xl border border-sage-200 bg-white p-6">
          <div>
            <h2 className="font-display text-base font-bold text-ink-900">Delivery Channels</h2>
            <p className="mt-0.5 text-xs text-ink-600">
              Choose how you prefer to receive notifications. External providers send only when configured on the server.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {[
                { key: 'inAppEnabled' as const, label: 'In-App Notification Centre', hint: 'Recommended for instant clinic updates' },
                { key: 'emailEnabled' as const, label: 'Email Notifications', hint: channels?.email.configured ? 'Provider active' : 'Requires server email setup' },
                { key: 'smsEnabled' as const, label: 'SMS Alerts', hint: channels?.sms.configured ? 'Provider active' : 'Requires server SMS setup' },
                { key: 'whatsappEnabled' as const, label: 'WhatsApp Messages', hint: channels?.whatsapp.configured ? 'Provider active' : 'Requires server WhatsApp setup' },
              ].map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-start gap-3 rounded-lg border border-sage-200 p-3 cursor-pointer hover:bg-sage-50"
                >
                  <input
                    type="checkbox"
                    checked={prefs[opt.key]}
                    onChange={(e) => setPrefs((p) => ({ ...p, [opt.key]: e.target.checked }))}
                    className="mt-0.5 h-4 w-4 rounded border-sage-300 text-forest-800"
                  />
                  <div>
                    <p className="text-xs font-semibold text-ink-900">{opt.label}</p>
                    <p className="text-[11px] text-ink-500">{opt.hint}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="border-t border-sage-100 pt-5">
            <h2 className="font-display text-base font-bold text-ink-900">Clinical Privacy</h2>
            <label className="mt-3 flex items-start gap-3 rounded-lg border border-forest-200 bg-forest-50/40 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={prefs.hideClinicalPreviews}
                onChange={(e) => setPrefs((p) => ({ ...p, hideClinicalPreviews: e.target.checked }))}
                className="mt-0.5 h-4 w-4 rounded border-sage-300 text-forest-800"
              />
              <div>
                <p className="text-xs font-semibold text-forest-900">Hide confidential clinical details in previews</p>
                <p className="text-[11px] text-ink-600">
                  When enabled, notification trays, SMS, WhatsApp, and email messages show a generic prompt requiring sign-in to view sensitive veterinary instructions or patient follow-ups.
                </p>
              </div>
            </label>
          </div>

          <div className="border-t border-sage-100 pt-5">
            <h2 className="font-display text-base font-bold text-ink-900">Categories</h2>
            <p className="mt-0.5 text-xs text-ink-600">Uncheck any category you wish to mute in your inbox.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {relevantCategories.map((cat) => {
                const enabled = !prefs.mutedCategories.includes(cat);
                return (
                  <label key={cat} className="flex items-center gap-2 rounded-md border border-sage-200 px-3 py-2 text-xs cursor-pointer hover:bg-sage-50">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={() => toggleMutedCategory(cat)}
                      className="h-3.5 w-3.5 rounded border-sage-300 text-forest-800"
                    />
                    <span className="text-ink-800">{CATEGORY_LABELS[cat] ?? cat}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end border-t border-sage-100 pt-4">
            <Button type="button" onClick={() => void handleSavePrefs()} disabled={savingPrefs || !isOnline}>
              {savingPrefs ? 'Saving…' : 'Save Preferences'}
            </Button>
          </div>
        </div>
      )}

      {/* COMPOSE VET INSTRUCTION MODAL (Staff Only) */}
      {showCompose && canSendInstruction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-sage-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-sage-100 px-5 py-3.5">
              <h2 className="font-display text-base font-bold text-ink-900">
                Send Important Veterinary Instruction
              </h2>
              <button
                type="button"
                onClick={() => setShowCompose(false)}
                className="rounded p-1 text-ink-500 hover:bg-sage-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSendInstruction(e)} className="space-y-4 p-5">
              <div className="flex items-start gap-2 rounded-md border border-forest-200 bg-forest-50/60 p-3 text-[11px] text-forest-900">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-forest-800" />
                <span>
                  Clinical instructions are automatically marked <strong>confidential</strong>. Previews and external messages will prompt the owner to sign in to view full details.
                </span>
              </div>

              <div>
                <Label htmlFor="inst-cust">Recipient Customer</Label>
                <select
                  id="inst-cust"
                  value={instCustomerId}
                  onChange={(e) => setInstCustomerId(e.target.value)}
                  className="mt-1 h-9 w-full rounded-md border border-sage-300 bg-white px-3 text-xs"
                  required
                >
                  <option value="">Select customer…</option>
                  {customersList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName}{c.phone ? ` (${c.phone})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <Label htmlFor="inst-title">Subject Title</Label>
                  <Input
                    id="inst-title"
                    value={instTitle}
                    onChange={(e) => setInstTitle(e.target.value)}
                    placeholder="e.g., Post-treatment care & withdrawal period"
                    className="mt-1 text-xs"
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="inst-sev">Priority</Label>
                  <select
                    id="inst-sev"
                    value={instSeverity}
                    onChange={(e) => setInstSeverity(e.target.value as 'info' | 'warning' | 'urgent')}
                    className="mt-1 h-9 w-full rounded-md border border-sage-300 bg-white px-3 text-xs"
                  >
                    <option value="info">Info</option>
                    <option value="warning">Important</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div>
                <Label htmlFor="inst-msg">Care Instruction Message</Label>
                <Textarea
                  id="inst-msg"
                  value={instMessage}
                  onChange={(e) => setInstMessage(e.target.value)}
                  rows={4}
                  placeholder="Write clear dosage timing, isolation advice, or warning signs…"
                  className="mt-1 text-xs"
                  required
                />
              </div>

              <div>
                <Label>Delivery Channels</Label>
                <div className="mt-1.5 flex flex-wrap gap-3 text-xs">
                  {(['in_app', 'email', 'sms', 'whatsapp'] as const).map((ch) => (
                    <label key={ch} className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={instChannels.includes(ch)}
                        onChange={() => toggleInstChannel(ch)}
                        className="h-3.5 w-3.5"
                      />
                      <span className="capitalize">{ch === 'in_app' ? 'In-App' : ch}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-sage-100 pt-3">
                <Button type="button" variant="outline" size="sm" onClick={() => setShowCompose(false)}>
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={sendingInst}>
                  <Send className="h-3.5 w-3.5" />
                  {sendingInst ? 'Sending…' : isOnline ? 'Send Instruction' : 'Queue Offline'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
