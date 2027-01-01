/**
 * @fileoverview Role-aware Staff Portal dashboard loader (`DashboardHome`).
 *
 * Fetches permission-filtered live metrics from `GET /api/dashboard/overview`,
 * caches the latest snapshot per role slug in `offlineDb.dashboardCache` so lower-
 * privileged accounts never read another role's cached snapshot offline, and renders
 * the matching workspace view from `RoleDashboards.tsx`. Administrators can switch
 * between all five operational dashboard views on live data.
 */
import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, RefreshCw, WifiOff } from 'lucide-react';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import type { DashboardBundle } from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import {
  AdministratorDashboard,
  AssistantDashboard,
  PharmacyShopDashboard,
  ReceptionistDashboard,
  VeterinarianDashboard,
} from './RoleDashboards.tsx';

type DashboardViewKey = 'admin' | 'vet' | 'reception' | 'assistant' | 'pharmacy';

const VIEW_LABELS: Record<DashboardViewKey, { label: string; title: string; subtitle: string }> = {
  admin: {
    label: 'Administrator',
    title: 'Administrator Dashboard',
    subtitle: 'Business overview, staff & permissions, finance, inventory alerts, audit logs, and sync status.',
  },
  vet: {
    label: 'Veterinarian',
    title: 'Veterinarian Dashboard',
    subtitle: 'Appointments, patient approvals, emergencies, clinical records, follow-ups, lab, surgery, and prescriptions.',
  },
  reception: {
    label: 'Receptionist',
    title: 'Reception & Front-Desk Dashboard',
    subtitle: 'Check-ins, check-outs, scheduling, customer enquiries, and on-call visit coordination.',
  },
  assistant: {
    label: 'Vet Assistant',
    title: 'Veterinary Assistant Dashboard',
    subtitle: 'Assigned appointments, ward observations, vaccination/deworming queues, and read-only instructions.',
  },
  pharmacy: {
    label: 'Pharmacy & Shop',
    title: 'Pharmacy & Shop Dashboard',
    subtitle: 'Daily sales, prescription dispensing, stock & expiry alerts, suppliers, purchase orders, and returns.',
  },
};

function resolveDefaultView(roleSlug: string | undefined, role: string | undefined): DashboardViewKey {
  const key = (roleSlug || role || '').toLowerCase();
  if (key.includes('admin') || key === 'manager' || key === 'director' || key === 'owner') return 'admin';
  if (key.includes('vet') && !key.includes('assistant')) return 'vet';
  if (key.includes('assistant') || key.includes('tech') || key.includes('nurse')) return 'assistant';
  if (key.includes('reception') || key.includes('front')) return 'reception';
  if (key.includes('pharm') || key.includes('shop') || key.includes('cashier') || key.includes('store') || key.includes('sales')) {
    return 'pharmacy';
  }
  return 'vet';
}

export function DashboardHome({
  isOnline,
  onSelectModule,
  onOpenAnimal,
}: {
  isOnline: boolean;
  onSelectModule: (moduleId: string, opts?: { subTab?: string; reportsTab?: 'financial' | 'pharmacy' }) => void;
  onOpenAnimal?: (animalId: number) => void;
}) {
  const { profile, hasPermission } = useAuth();
  const roleSlug = (profile?.roleSlug || profile?.role || 'staff').toLowerCase();
  const isAdmin = roleSlug === 'admin' || profile?.role === 'admin' || hasPermission('roles.manage');
  const cacheKey = `overview:${roleSlug}`;

  const [selectedView, setSelectedView] = useState<DashboardViewKey>(() =>
    resolveDefaultView(profile?.roleSlug, profile?.role),
  );
  const [data, setData] = useState<DashboardBundle | null>(null);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [usingCache, setUsingCache] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedView(resolveDefaultView(profile?.roleSlug, profile?.role));
  }, [profile?.roleSlug, profile?.role]);

  // Reflect locally queued offline mutations immediately across dashboards
  const localPending = useLiveQuery(
    async () => {
      const items = await offlineDb.syncQueue
        .where('status')
        .anyOf(['pending', 'error'])
        .toArray();
      const history = await offlineDb.syncHistory
        .orderBy('timestamp')
        .reverse()
        .limit(5)
        .toArray();
      return {
        total: items.length,
        appointments: items.filter((i) => i.entityType === 'appointments').length,
        customers: items.filter((i) => i.entityType === 'customers').length,
        expenses: items.filter((i) => i.entityType === 'expenses').length,
        onCall: items.filter((i) => i.entityType === 'service_requests').length,
        history,
      };
    },
    [],
    { total: 0, appointments: 0, customers: 0, expenses: 0, onCall: 0, history: [] },
  );

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (isOnline) {
      try {
        const res = await authFetch('/api/dashboard/overview');
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error ?? 'Unable to load dashboard statistics.');
        }
        const bundle = (await res.json()) as DashboardBundle;
        setData(bundle);
        setUsingCache(false);
        setCachedAt(bundle.generatedAt);
        await offlineDb.dashboardCache.put({
          key: cacheKey,
          payload: bundle,
          cachedAt: bundle.generatedAt,
        });
        setLoading(false);
        return;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to refresh live metrics.');
      }
    }

    try {
      const cached = await offlineDb.dashboardCache.get(cacheKey);
      if (cached && cached.payload) {
        setData(cached.payload as DashboardBundle);
        setCachedAt(cached.cachedAt);
        setUsingCache(true);
        setError(null);
      } else if (!isOnline) {
        setError('No cached dashboard snapshot is stored for your role yet. Connect once to sync.');
      }
    } catch {
      // Keep existing error banner
    } finally {
      setLoading(false);
    }
  }, [isOnline, cacheKey]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const activeMeta = VIEW_LABELS[selectedView];
  const openAnimal = onOpenAnimal ?? (() => onSelectModule('patients'));

  const viewProps = {
    data,
    loading,
    localPending,
    hasPermission,
    onSelectModule,
    onOpenAnimal: openAnimal,
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            {activeMeta.title}
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            {activeMeta.subtitle}
            {usingCache && cachedAt ? (
              <span className="ml-2 inline-flex items-center gap-1 text-gold-700 font-medium">
                <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
                Offline snapshot ({new Date(cachedAt).toLocaleString()})
              </span>
            ) : null}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadDashboard()}
          disabled={loading || !isOnline}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      </div>

      {/* Admin Workspace Preview Switcher */}
      {isAdmin && (
        <div
          className="flex flex-wrap items-center gap-1 rounded-lg border border-sage-200 bg-white p-1.5"
          role="tablist"
          aria-label="Operational dashboard views"
        >
          {(['admin', 'vet', 'reception', 'assistant', 'pharmacy'] as DashboardViewKey[]).map((key) => {
            const active = selectedView === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedView(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  active ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-100 hover:text-forest-900'
                }`}
              >
                {VIEW_LABELS[key].label}
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {localPending.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-gold-500/50 bg-gold-100/70 px-4 py-3 text-xs text-ink-900">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-gold-700 shrink-0" aria-hidden="true" />
            <span>
              <strong>{localPending.total} locally recorded item(s)</strong> pending sync
              {localPending.appointments > 0 ? ` · ${localPending.appointments} appointment(s)` : ''}
              {localPending.onCall > 0 ? ` · ${localPending.onCall} on-call` : ''}
              {localPending.customers > 0 ? ` · ${localPending.customers} customer(s)` : ''}
              {localPending.expenses > 0 ? ` · ${localPending.expenses} expense(s)` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onSelectModule('sync')}
            className="font-semibold text-forest-900 hover:underline underline-offset-4"
          >
            Open Sync Center
          </button>
        </div>
      )}

      {selectedView === 'admin' && <AdministratorDashboard {...viewProps} />}
      {selectedView === 'vet' && <VeterinarianDashboard {...viewProps} />}
      {selectedView === 'reception' && <ReceptionistDashboard {...viewProps} />}
      {selectedView === 'assistant' && <AssistantDashboard {...viewProps} />}
      {selectedView === 'pharmacy' && <PharmacyShopDashboard {...viewProps} />}
    </div>
  );
}
