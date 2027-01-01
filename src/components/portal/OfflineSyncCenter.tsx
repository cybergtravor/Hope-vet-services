/**
 * @fileoverview Offline Synchronisation & Device Security Center (`OfflineSyncCenter`).
 * Displays pending/failed/conflicted IndexedDB queue items, pending file uploads,
 * server `sync_logs` audit history, manual Sync Now / Pull Snapshot triggers,
 * conflict resolution actions, and device-local Quick-Unlock PIN / auto-lock controls.
 */
import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileText,
  HardDriveDownload,
  KeyRound,
  Lock,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { useSyncStatus } from '@/src/hooks/useSyncStatus.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import {
  clearSensitiveOfflineCache,
  getDeviceId,
  getOfflineMeta,
  offlineDb,
} from '@/src/lib/offline-db.ts';
import {
  clearOfflineUnlockPin,
  getAutoLockMinutes,
  getOfflineSessionExpiry,
  hasOfflineUnlockPin,
  setAutoLockMinutes,
  setOfflineUnlockPin,
} from '@/src/lib/offline-security.ts';
import {
  pullPermittedOfflineSnapshot,
  queueOfflineMutation,
  resolveQueueConflict,
  retryFailedMutations,
} from '@/src/lib/sync-engine.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select } from '@/src/components/ui/fields.tsx';

interface SessionItem {
  id: number;
  deviceId: string;
  deviceLabel: string;
  userEmail: string;
  userName: string;
  isRevoked: boolean;
  lastSeenAt: string;
}

interface DeviceItem {
  id: number;
  deviceId: string;
  deviceLabel: string;
  platform: string;
  browser: string;
  userEmail: string;
  isTrusted: boolean;
  isBlocked: boolean;
  lastSeenAt: string;
}

interface SelfTestResult {
  name: string;
  passed: boolean;
  detail: string;
}

type SyncTab = 'overview' | 'queue' | 'logs' | 'report' | 'security';

export function OfflineSyncCenter() {
  const { profile, lockNow, isStaff, hasPermission } = useAuth();
  const {
    isOnline,
    isSyncing,
    pendingRecordsCount,
    failedCount,
    conflictCount,
    pendingFilesCount,
    progress,
    lastSyncedAt,
    history,
    lastSummary,
    syncNow,
  } = useSyncStatus();

  const [tab, setTab] = useState<SyncTab>('overview');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pullBusy, setPullBusy] = useState(false);
  const [lastPullAt, setLastPullAt] = useState<string | null>(null);
  const [pullScope, setPullScope] = useState<string[]>([]);
  const [testResults, setTestResults] = useState<SelfTestResult[]>([]);
  const [testing, setTesting] = useState(false);

  // Server logs & devices
  const [serverLogs, setServerLogs] = useState<Array<Record<string, unknown>>>([]);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [devices, setDevices] = useState<DeviceItem[]>([]);

  // Security controls
  const [autoLockMin, setAutoLockMin] = useState(15);
  const [sessionExpiry, setSessionExpiry] = useState<string | null>(null);
  const [pinEnabled, setPinEnabled] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPurge, setConfirmPurge] = useState(false);

  const queueItems = useLiveQuery(
    () => offlineDb.syncQueue.orderBy('createdAt').reverse().limit(100).toArray(),
    [],
    [],
  );

  const pendingFiles = useLiveQuery(
    () => offlineDb.pendingFiles.orderBy('createdAt').reverse().limit(50).toArray(),
    [],
    [],
  );

  const localCounts = useLiveQuery(
    async () => {
      const [
        users,
        customers,
        farms,
        animals,
        appointments,
        consultations,
        prescriptions,
        vaccinations,
        dewormings,
        products,
        batches,
        stockTx,
        sales,
        saleItems,
        invoices,
        payments,
        expenses,
        farmVisits,
        files,
      ] = await Promise.all([
        offlineDb.authorizedUsers.count(),
        offlineDb.customers.count(),
        offlineDb.farms.count(),
        offlineDb.animals.count(),
        offlineDb.appointments.count(),
        offlineDb.consultations.count(),
        offlineDb.prescriptions.count(),
        offlineDb.vaccinations.count(),
        offlineDb.dewormings.count(),
        offlineDb.products.count(),
        offlineDb.productBatches.count(),
        offlineDb.stockTransactions.count(),
        offlineDb.sales.count(),
        offlineDb.saleItems.count(),
        offlineDb.invoices.count(),
        offlineDb.payments.count(),
        offlineDb.expenses.count(),
        offlineDb.farmVisits.count(),
        offlineDb.pendingFiles.count(),
      ]);
      return {
        users,
        customers,
        farms,
        animals,
        appointments,
        consultations,
        prescriptions,
        vaccinations,
        dewormings,
        products,
        batches,
        stockTx,
        sales,
        saleItems,
        invoices,
        payments,
        expenses,
        farmVisits,
        files,
      };
    },
    [],
    null,
  );

  const offlineReportData = useLiveQuery(
    async () => {
      const [salesRows, expenseRows, vaxRows, visitRows, paymentRows] = await Promise.all([
        offlineDb.sales.toArray(),
        offlineDb.expenses.toArray(),
        offlineDb.vaccinations.toArray(),
        offlineDb.farmVisits.toArray(),
        offlineDb.payments.toArray(),
      ]);
      const salesTotal = salesRows.reduce((acc, s) => acc + Number(s.totalUgx ?? 0), 0);
      const pendingSalesTotal = salesRows
        .filter((s) => s.syncState !== 'synced')
        .reduce((acc, s) => acc + Number(s.totalUgx ?? 0), 0);
      const expensesTotal = expenseRows.reduce(
        (acc, e) => acc + Number(e.data['amountUgx'] ?? 0),
        0,
      );
      const paymentsTotal = paymentRows.reduce(
        (acc, p) => acc + Number(p.data['amountUgx'] ?? 0),
        0,
      );
      return {
        salesCount: salesRows.length,
        salesTotal,
        pendingSalesCount: salesRows.filter((s) => s.syncState !== 'synced').length,
        pendingSalesTotal,
        expensesCount: expenseRows.length,
        expensesTotal,
        paymentsTotal,
        vaxCount: vaxRows.length,
        farmVisitsCount: visitRows.length,
      };
    },
    [],
    null,
  );

  const loadMeta = useCallback(async () => {
    const [pullAt, rawScope, lockMin, exp, hasPin] = await Promise.all([
      getOfflineMeta('last_pull_at'),
      getOfflineMeta('last_pull_scope'),
      getAutoLockMinutes(),
      getOfflineSessionExpiry(),
      hasOfflineUnlockPin(),
    ]);
    setLastPullAt(pullAt);
    try {
      setPullScope(rawScope ? (JSON.parse(rawScope) as string[]) : []);
    } catch {
      setPullScope([]);
    }
    setAutoLockMin(lockMin);
    setSessionExpiry(exp);
    setPinEnabled(hasPin);
  }, []);

  const loadServerDiagnostics = useCallback(async () => {
    if (!isOnline || !profile) return;
    try {
      const [sessRes, logsRes] = await Promise.all([
        authFetch('/api/auth/sessions'),
        isStaff ? authFetch('/api/sync/history') : Promise.resolve(null),
      ]);
      if (sessRes.ok) {
        const d = (await sessRes.json()) as {
          sessions: SessionItem[];
          devices: DeviceItem[];
        };
        setSessions(d.sessions ?? []);
        setDevices(d.devices ?? []);
      }
      if (logsRes && logsRes.ok) {
        const d = (await logsRes.json()) as { logs: Array<Record<string, unknown>> };
        setServerLogs(d.logs ?? []);
      }
    } catch {
      // Offline / transient
    }
  }, [isOnline, profile, isStaff]);

  useEffect(() => {
    void loadMeta();
    void loadServerDiagnostics();
  }, [loadMeta, loadServerDiagnostics]);

  const handlePullSnapshot = async () => {
    setPullBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await pullPermittedOfflineSnapshot();
      setLastPullAt(res.pulledAt);
      setPullScope(res.scope);
      const totalRecords = Object.values(res.counts).reduce((a, b) => a + b, 0);
      setNotice(`Downloaded ${totalRecords} permitted records scoped to your role for offline use.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to download offline snapshot.');
    } finally {
      setPullBusy(false);
    }
  };

  const handleRetryAllFailed = async () => {
    const count = await retryFailedMutations();
    setNotice(`Queued ${count} failed item(s) for retry.`);
    if (isOnline && count > 0) {
      await syncNow(true);
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await setOfflineUnlockPin(newPin);
      setNewPin('');
      setPinEnabled(true);
      setNotice('Quick-unlock PIN saved securely using salted PBKDF2 hashing on this device.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid PIN.');
    }
  };

  const handlePurge = async () => {
    const res = await clearSensitiveOfflineCache({ preservePendingQueue: true });
    setConfirmPurge(false);
    setNotice(
      res.keptPendingCount > 0
        ? `Cleared synced cache. ${res.keptPendingCount} unsynced item(s) preserved safely.`
        : 'All local cached clinical and financial records cleared from this device.',
    );
  };

  const handleRevokeSession = async (sessionId: number) => {
    const res = await authFetch(`/api/auth/sessions/${sessionId}/revoke`, { method: 'POST' });
    if (res.ok) {
      setNotice('Session revoked remotely. That device will be locked out on its next connection.');
      await loadServerDiagnostics();
    } else {
      setError('Unable to revoke session.');
    }
  };

  const handleBlockDevice = async (device: DeviceItem) => {
    const res = await authFetch(`/api/auth/devices/${device.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isBlocked: !device.isBlocked }),
    });
    if (res.ok) {
      setNotice(`Device ${device.isBlocked ? 'unblocked' : 'blocked'}.`);
      await loadServerDiagnostics();
    }
  };

  const runSelfVerification = async () => {
    setTesting(true);
    setError(null);
    const results: SelfTestResult[] = [];
    const testId = `selftest-${Date.now()}`;
    try {
      // 1. IndexedDB persistence
      await offlineDb.offlineMeta.put({
        key: testId,
        value: 'ok',
        updatedAt: new Date().toISOString(),
      });
      const readBack = await offlineDb.offlineMeta.get(testId);
      results.push({
        name: 'IndexedDB read/write persistence',
        passed: readBack?.value === 'ok',
        detail: 'Saved and retrieved record from hope_veterinary_offline_db v8.',
      });
      await offlineDb.offlineMeta.delete(testId);

      // 2. Duplicate mutation ID prevention
      const mutId = `selftest-mut-${Date.now()}`;
      await queueOfflineMutation('contact_messages', 'create', { test: true }, mutId);
      await queueOfflineMutation('contact_messages', 'create', { test: true }, mutId);
      const dupCount = await offlineDb.syncQueue
        .where('clientMutationId')
        .equals(mutId)
        .count();
      const firstRow = await offlineDb.syncQueue
        .where('clientMutationId')
        .equals(mutId)
        .first();
      results.push({
        name: 'Duplicate submission prevention',
        passed: dupCount === 1,
        detail: `Submitted twice with identical ID; queue stored exactly ${dupCount} entry.`,
      });
      if (firstRow?.id !== undefined) await offlineDb.syncQueue.delete(firstRow.id);
      await offlineDb.contactMessages.delete(mutId);

      // 3. Conflict policy tagging
      const clinicalMutId = `selftest-clin-${Date.now()}`;
      await queueOfflineMutation('consultations', 'update', { id: 1 }, clinicalMutId, 1);
      const clinRow = await offlineDb.syncQueue
        .where('clientMutationId')
        .equals(clinicalMutId)
        .first();
      results.push({
        name: 'Clinical no-overwrite policy tag',
        passed: clinRow?.conflictPolicy === 'clinical_no_overwrite',
        detail: `Assigned policy: ${clinRow?.conflictPolicy ?? 'missing'}.`,
      });
      if (clinRow?.id !== undefined) await offlineDb.syncQueue.delete(clinRow.id);
      await offlineDb.consultations.delete(clinicalMutId);

      // 4. Service Worker registration
      const swSupported = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
      const regs = swSupported ? await navigator.serviceWorker.getRegistrations() : [];
      results.push({
        name: 'Service Worker active',
        passed: swSupported && regs.length > 0,
        detail:
          regs.length > 0
            ? `${regs.length} active registration(s) managing offline shell.`
            : 'Service worker pending activation or blocked in current browser context.',
      });

      // 5. Financial immutability policy tag
      const finMutId = `selftest-fin-${Date.now()}`;
      await queueOfflineMutation('payments', 'create', { amountUgx: 100 }, finMutId);
      const finRow = await offlineDb.syncQueue
        .where('clientMutationId')
        .equals(finMutId)
        .first();
      results.push({
        name: 'Financial immutability policy tag',
        passed: finRow?.conflictPolicy === 'financial_immutable',
        detail: `Assigned policy: ${finRow?.conflictPolicy ?? 'missing'}.`,
      });
      if (finRow?.id !== undefined) await offlineDb.syncQueue.delete(finRow.id);
      await offlineDb.payments.delete(finMutId);

      // Clean synthetic history lines
      const histIds = await offlineDb.syncHistory
        .where('clientMutationId')
        .anyOf([mutId, clinicalMutId, finMutId])
        .primaryKeys();
      if (histIds.length > 0) await offlineDb.syncHistory.bulkDelete(histIds);

      setTestResults(results);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Self-test encountered an error.');
    } finally {
      setTesting(false);
    }
  };

  const progressPct =
    progress.total > 0 ? Math.round((progress.processed / progress.total) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Offline Synchronisation Center
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Manage local IndexedDB storage, sync queues, conflict resolution, offline reports, and device security.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isStaff && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handlePullSnapshot()}
              disabled={!isOnline || pullBusy}
            >
              <HardDriveDownload className="h-4 w-4" aria-hidden="true" />
              {pullBusy ? 'Downloading…' : 'Cache My Role Data'}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            onClick={() => void syncNow(true)}
            disabled={!isOnline || isSyncing}
          >
            <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {isSyncing ? 'Synchronising…' : 'Sync Now'}
          </Button>
        </div>
      </div>

      {/* Status KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5 print:hidden">
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Connection Status</p>
          <p className="mt-2 flex items-center gap-2 font-display text-lg font-semibold text-ink-900">
            {isOnline ? (
              <Wifi className="h-4 w-4 text-forest-700" aria-hidden="true" />
            ) : (
              <WifiOff className="h-4 w-4 text-gold-600" aria-hidden="true" />
            )}
            {isOnline ? 'Online' : 'Offline'}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Pending Records</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-ink-900 tabular-nums">
            {pendingRecordsCount}
          </p>
          {pendingFilesCount > 0 && (
            <p className="text-[11px] text-ink-500">+ {pendingFilesCount} file(s)</p>
          )}
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Failed Records</p>
          <p className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${failedCount > 0 ? 'text-red-700' : 'text-ink-900'}`}>
            {failedCount}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Conflicts</p>
          <p className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${conflictCount > 0 ? 'text-gold-700' : 'text-ink-900'}`}>
            {conflictCount}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-4">
          <p className="text-[11px] font-medium text-ink-500">Last Successful Sync</p>
          <p className="mt-2 text-xs font-medium text-ink-800">
            {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : 'Not synced yet'}
          </p>
          <p className="mt-0.5 font-mono text-[10px] text-ink-400 truncate">
            Device: {getDeviceId()}
          </p>
        </div>
      </div>

      {/* Sync Progress Bar */}
      {(isSyncing || progress.phase !== 'idle') && (
        <div className="rounded-lg border border-forest-800/20 bg-sage-50 p-4 space-y-2 print:hidden">
          <div className="flex items-center justify-between text-xs font-medium text-forest-900">
            <span>
              {progress.phase === 'files'
                ? 'Uploading pending files…'
                : 'Synchronising queued records…'}
            </span>
            <span className="font-mono tabular-nums">
              {progress.processed} / {progress.total} ({progressPct}%)
            </span>
          </div>
          <progress
            value={progressPct}
            max={100}
            aria-label="Synchronisation progress"
            className="h-2 w-full overflow-hidden rounded-full accent-forest-800"
          />
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900 print:hidden">
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 print:hidden">
          {error}
        </div>
      )}
      {lastSummary && lastSummary.attempted > 0 && (
        <div className="rounded-md border border-sage-200 bg-white px-4 py-2.5 text-xs text-ink-700 print:hidden">
          Last sync run: <strong>{lastSummary.applied}</strong> applied ·{' '}
          <strong>{lastSummary.duplicates}</strong> duplicates prevented ·{' '}
          <strong>{lastSummary.conflicts}</strong> conflicts ·{' '}
          <strong>{lastSummary.errors}</strong> errors ·{' '}
          <strong>{lastSummary.filesUploaded}</strong> files uploaded.
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1 rounded-lg border border-sage-200 bg-white p-1 print:hidden">
        {(
          [
            ['overview', 'Overview & Storage'],
            ['queue', `Queue & Conflicts (${pendingRecordsCount + failedCount + conflictCount})`],
            ['logs', 'Sync Logs'],
            ['report', 'Offline Report'],
            ['security', 'Security & Devices'],
          ] as Array<[SyncTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === id ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* OVERVIEW & LOCAL STORAGE */}
      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="h-4 w-4 text-forest-800" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Local IndexedDB Tables (Dexie v8)
                </h2>
              </div>
              <span className="text-[11px] text-ink-500">
                Last role-scoped cache pull:{' '}
                {lastPullAt ? new Date(lastPullAt).toLocaleString() : 'Never'}
              </span>
            </div>
            {localCounts && (
              <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                {[
                  ['Auth Profiles', localCounts.users],
                  ['Customers', localCounts.customers],
                  ['Farms', localCounts.farms],
                  ['Animals', localCounts.animals],
                  ['Appointments', localCounts.appointments],
                  ['Consultations', localCounts.consultations],
                  ['Prescriptions', localCounts.prescriptions],
                  ['Vaccinations', localCounts.vaccinations],
                  ['Dewormings', localCounts.dewormings],
                  ['Products', localCounts.products],
                  ['Product Batches', localCounts.batches],
                  ['Stock Records', localCounts.stockTx],
                  ['Offline Sales', localCounts.sales],
                  ['Sale Items', localCounts.saleItems],
                  ['Invoices', localCounts.invoices],
                  ['Payments', localCounts.payments],
                  ['Expenses', localCounts.expenses],
                  ['Farm Visits', localCounts.farmVisits],
                  ['Pending Files', localCounts.files],
                ].map(([label, val]) => (
                  <div key={String(label)} className="rounded border border-sage-100 bg-sage-50/50 px-3 py-2">
                    <p className="text-[10px] text-ink-500">{label}</p>
                    <p className="font-mono text-sm font-semibold text-ink-900 tabular-nums">
                      {val}
                    </p>
                  </div>
                ))}
              </div>
            )}
            {pullScope.length > 0 && (
              <div className="border-t border-sage-100 pt-3 text-[11px] text-ink-600">
                <strong>Role-restricted cache scope:</strong> {pullScope.join(' · ')}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Offline Readiness Self-Check
                </h2>
                <p className="text-xs text-ink-600">
                  Verify local persistence, duplicate blocking, conflict policies, and service worker activation on this device.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void runSelfVerification()}
                disabled={testing}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {testing ? 'Running Checks…' : 'Run Verification'}
              </Button>
            </div>
            {testResults.length > 0 && (
              <div className="divide-y divide-sage-100 rounded-md border border-sage-200">
                {testResults.map((r) => (
                  <div key={r.name} className="flex items-start justify-between gap-3 px-4 py-3 text-xs">
                    <div className="flex items-start gap-2">
                      {r.passed ? (
                        <CheckCircle2 className="h-4 w-4 text-forest-700 shrink-0 mt-0.5" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-gold-600 shrink-0 mt-0.5" aria-hidden="true" />
                      )}
                      <div>
                        <p className="font-semibold text-ink-900">{r.name}</p>
                        <p className="text-ink-600">{r.detail}</p>
                      </div>
                    </div>
                    <span className={`font-semibold ${r.passed ? 'text-forest-800' : 'text-gold-700'}`}>
                      {r.passed ? 'PASS' : 'CHECK'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* QUEUE & CONFLICTS */}
      {tab === 'queue' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-base font-semibold text-ink-900">
              Pending Transactions & Conflict Recovery
            </h2>
            {failedCount > 0 && (
              <Button type="button" variant="outline" size="sm" onClick={() => void handleRetryAllFailed()}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry All Failed ({failedCount})
              </Button>
            )}
          </div>

          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Entity / Op</th>
                  <th className="px-4 py-3">Policy</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Retries</th>
                  <th className="px-4 py-3">Server Ack / Error</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {queueItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-ink-500">
                      Synchronisation queue is empty.
                    </td>
                  </tr>
                ) : (
                  queueItems.map((q) => (
                    <tr key={q.clientMutationId}>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink-900">{q.entityType}</div>
                        <div className="font-mono text-[10px] text-ink-400">
                          {q.operation} · {q.clientMutationId.slice(0, 12)}…
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[11px] text-ink-600">
                        {q.conflictPolicy ?? 'standard'}
                      </td>
                      <td className="px-4 py-3 capitalize font-medium">
                        <span
                          className={
                            q.status === 'synced'
                              ? 'text-forest-800'
                              : q.status === 'conflict'
                                ? 'text-gold-700'
                                : q.status === 'error'
                                  ? 'text-red-700'
                                  : 'text-ink-700'
                          }
                        >
                          {q.status}
                        </span>
                        {q.status === 'error' && (
                          <span className="block text-[10px] font-normal text-ink-500">
                            {q.errorKind === 'permanent' ? 'Needs review (paused)' : 'Transient (auto-retry)'}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums">{q.retryCount}</td>
                      <td className="px-4 py-3 max-w-xs text-[11px] text-ink-600">
                        {q.lastError
                          ? q.lastError
                          : q.serverAcknowledgement
                            ? `Ack${q.serverAcknowledgement.reference ? ` (${q.serverAcknowledgement.reference})` : ''} · ${new Date(q.serverAcknowledgement.acknowledgedAt).toLocaleTimeString()}`
                            : 'Awaiting sync'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                        {(q.status === 'conflict' || q.status === 'error') && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void resolveQueueConflict(q.clientMutationId, 'retry')}
                            >
                              Retry
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-red-700"
                              onClick={() => void resolveQueueConflict(q.clientMutationId, 'discard')}
                            >
                              Discard
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {pendingFiles.length > 0 && (
            <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
              <div className="border-b border-sage-100 px-4 py-3 text-xs font-semibold text-ink-900">
                Pending Offline Files (Photos & Attachments)
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-sage-50 text-ink-600">
                  <tr>
                    <th className="px-4 py-2">File</th>
                    <th className="px-4 py-2">Target</th>
                    <th className="px-4 py-2">Size</th>
                    <th className="px-4 py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {pendingFiles.map((f) => (
                    <tr key={f.fileId}>
                      <td className="px-4 py-2.5 font-medium text-ink-900">{f.fileName}</td>
                      <td className="px-4 py-2.5 text-ink-600">{f.entityType}</td>
                      <td className="px-4 py-2.5 font-mono">{Math.round(f.sizeBytes / 1024)} KB</td>
                      <td className="px-4 py-2.5 capitalize">{f.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SYNC LOGS */}
      {tab === 'logs' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <div className="border-b border-sage-100 px-4 py-3 text-xs font-semibold text-ink-900">
              Device Sync Logs (Local IndexedDB)
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-2">Time</th>
                  <th className="px-4 py-2">Entity</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {history.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-ink-500">
                      No local sync logs yet.
                    </td>
                  </tr>
                ) : (
                  history.map((h) => (
                    <tr key={h.id ?? `${h.clientMutationId}-${h.timestamp}`}>
                      <td className="px-4 py-2.5 font-mono text-[10px] text-ink-500 whitespace-nowrap">
                        {new Date(h.timestamp).toLocaleTimeString()}
                      </td>
                      <td className="px-4 py-2.5 text-ink-900">{h.entityType}</td>
                      <td className="px-4 py-2.5 capitalize text-forest-800">{h.status}</td>
                      <td className="px-4 py-2.5 text-ink-600">{h.message ?? '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <div className="flex items-center justify-between border-b border-sage-100 px-4 py-3">
              <span className="text-xs font-semibold text-ink-900">
                Server Sync Audit Logs (PostgreSQL)
              </span>
              <button
                type="button"
                onClick={() => void loadServerDiagnostics()}
                className="text-[11px] font-medium text-forest-800 hover:underline"
              >
                Refresh
              </button>
            </div>
            <table className="w-full text-left text-xs">
              <thead className="bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-2">Entity</th>
                  <th className="px-4 py-2">Device</th>
                  <th className="px-4 py-2">Status</th>
                  <th className="px-4 py-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {!isOnline ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-ink-500">
                      Reconnect to inspect central server sync logs.
                    </td>
                  </tr>
                ) : serverLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-8 text-center text-ink-500">
                      No server sync events recorded yet.
                    </td>
                  </tr>
                ) : (
                  serverLogs.slice(0, 25).map((l, idx) => (
                    <tr key={String(l['id'] ?? idx)}>
                      <td className="px-4 py-2.5 text-ink-900">{String(l['entityType'] ?? '')}</td>
                      <td className="px-4 py-2.5 font-mono text-[10px] text-ink-500">
                        {String(l['deviceId'] ?? '')}
                      </td>
                      <td className="px-4 py-2.5 capitalize">{String(l['status'] ?? '')}</td>
                      <td className="px-4 py-2.5 font-mono text-[10px] text-ink-500 whitespace-nowrap">
                        {l['createdAt'] ? new Date(String(l['createdAt'])).toLocaleString() : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* OFFLINE REPORT GENERATOR */}
      {tab === 'report' && (
        <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-sage-100 pb-4">
            <div>
              <h2 className="font-display text-lg font-bold text-ink-900 flex items-center gap-2">
                <FileText className="h-4 w-4 text-forest-800" aria-hidden="true" />
                {BUSINESS.name} — Offline Local Snapshot Report
              </h2>
              <p className="text-xs text-ink-500">
                Generated directly from device IndexedDB · {new Date().toLocaleString()} ·{' '}
                {isOnline ? 'Online' : 'Offline Mode'}
              </p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => window.print()} className="print:hidden">
              <Printer className="h-4 w-4" aria-hidden="true" />
              Print Report
            </Button>
          </div>
          {offlineReportData && (
            <dl className="grid gap-4 sm:grid-cols-3 text-sm">
              <div className="rounded-md border border-sage-100 p-4">
                <dt className="text-xs text-ink-500">Local Sales Recorded</dt>
                <dd className="mt-1 font-mono text-lg font-bold text-ink-900 tabular-nums">
                  UGX {Math.round(offlineReportData.salesTotal).toLocaleString('en-UG')}
                </dd>
                <p className="mt-1 text-[11px] text-ink-500">
                  {offlineReportData.salesCount} sale(s) · {offlineReportData.pendingSalesCount} pending sync
                </p>
              </div>
              <div className="rounded-md border border-sage-100 p-4">
                <dt className="text-xs text-ink-500">Payments Cached / Queued</dt>
                <dd className="mt-1 font-mono text-lg font-bold text-ink-900 tabular-nums">
                  UGX {Math.round(offlineReportData.paymentsTotal).toLocaleString('en-UG')}
                </dd>
              </div>
              <div className="rounded-md border border-sage-100 p-4">
                <dt className="text-xs text-ink-500">Expenses Cached / Queued</dt>
                <dd className="mt-1 font-mono text-lg font-bold text-ink-900 tabular-nums">
                  UGX {Math.round(offlineReportData.expensesTotal).toLocaleString('en-UG')}
                </dd>
                <p className="mt-1 text-[11px] text-ink-500">
                  {offlineReportData.expensesCount} record(s)
                </p>
              </div>
              <div className="rounded-md border border-sage-100 p-4">
                <dt className="text-xs text-ink-500">Vaccination Logs Cached</dt>
                <dd className="mt-1 font-mono text-lg font-bold text-ink-900 tabular-nums">
                  {offlineReportData.vaxCount}
                </dd>
              </div>
              <div className="rounded-md border border-sage-100 p-4">
                <dt className="text-xs text-ink-500">Farm Visits Cached / Queued</dt>
                <dd className="mt-1 font-mono text-lg font-bold text-ink-900 tabular-nums">
                  {offlineReportData.farmVisitsCount}
                </dd>
              </div>
              <div className="rounded-md border border-sage-100 p-4">
                <dt className="text-xs text-ink-500">Unsynced Sales Value</dt>
                <dd className="mt-1 font-mono text-lg font-bold text-gold-700 tabular-nums">
                  UGX {Math.round(offlineReportData.pendingSalesTotal).toLocaleString('en-UG')}
                </dd>
              </div>
            </dl>
          )}
          <p className="text-[11px] text-ink-500">
            Note: Offline figures reflect locally cached and pending device records only. Final verified clinic totals are confirmed once all devices synchronise with the central server.
          </p>
        </div>
      )}

      {/* SECURITY & DEVICES */}
      {tab === 'security' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-forest-800" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Auto-Lock & Offline Quick-Unlock PIN
                </h2>
              </div>
              <p className="text-xs text-ink-600">
                Current session expires:{' '}
                <strong>
                  {sessionExpiry ? new Date(sessionExpiry).toLocaleString() : 'Active'}
                </strong>
              </p>
              <div className="flex items-end gap-3">
                <div className="space-y-1 flex-1">
                  <Label htmlFor="autolock-min">Auto-lock after inactivity</Label>
                  <Select
                    id="autolock-min"
                    value={String(autoLockMin)}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setAutoLockMin(val);
                      void setAutoLockMinutes(val);
                      setNotice(`Auto-lock timeout updated to ${val} minutes.`);
                    }}
                  >
                    <option value="5">5 minutes</option>
                    <option value="15">15 minutes</option>
                    <option value="30">30 minutes</option>
                    <option value="60">60 minutes</option>
                  </Select>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => void lockNow()}>
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Lock Now
                </Button>
              </div>
              <form onSubmit={(e) => void handleSavePin(e)} className="border-t border-sage-100 pt-4 space-y-3">
                <Label htmlFor="sec-pin">
                  {pinEnabled ? 'Update Quick-Unlock PIN (4–8 digits)' : 'Set Quick-Unlock PIN (4–8 digits)'}
                </Label>
                <div className="flex gap-2">
                  <Input
                    id="sec-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="••••"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    required
                    className="font-mono"
                  />
                  <Button type="submit" size="sm">
                    <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                    Save PIN
                  </Button>
                  {pinEnabled && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void clearOfflineUnlockPin().then(() => {
                          setPinEnabled(false);
                          setNotice('Quick-unlock PIN removed from this device.');
                        });
                      }}
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </form>
            </div>

            <div className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-gold-700" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Local Data Hygiene
                </h2>
              </div>
              <p className="text-xs leading-relaxed text-ink-600">
                Clearing local storage wipes cached patient, consultation, and financial records from this browser while safely keeping any unsynced field queue entries so work is not lost.
              </p>
              {!confirmPurge ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-red-700 border-red-200 hover:bg-red-50"
                  onClick={() => setConfirmPurge(true)}
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Purge Cached Data
                </Button>
              ) : (
                <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 p-3">
                  <span className="text-xs text-red-800 flex-1">
                    Remove all synced offline data from this device?
                  </span>
                  <Button type="button" size="sm" variant="destructive" onClick={() => void handlePurge()}>
                    Confirm
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmPurge(false)}>
                    Cancel
                  </Button>
                </div>
              )}
              <div className="border-t border-sage-100 pt-3 flex items-center gap-2 text-[11px] text-ink-500">
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                Registered Device ID: <span className="font-mono">{getDeviceId()}</span>
              </div>
            </div>
          </div>

          {/* Registered Devices & Active Sessions */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
              <div className="border-b border-sage-100 px-4 py-3 text-xs font-semibold text-ink-900">
                Active & Recent Sessions
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-sage-50 text-ink-600">
                  <tr>
                    <th className="px-4 py-2">Device</th>
                    <th className="px-4 py-2">User</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="px-4 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {sessions.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-ink-500">
                        {isOnline ? 'No sessions loaded.' : 'Connect online to manage remote sessions.'}
                      </td>
                    </tr>
                  ) : (
                    sessions.slice(0, 20).map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-ink-900">{s.deviceLabel}</div>
                          <div className="font-mono text-[10px] text-ink-400">{s.deviceId}</div>
                        </td>
                        <td className="px-4 py-2.5 text-ink-600">{s.userName || s.userEmail}</td>
                        <td className="px-4 py-2.5">
                          <span className={s.isRevoked ? 'text-red-700' : 'text-forest-800'}>
                            {s.isRevoked ? 'Revoked' : 'Active'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {!s.isRevoked && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="text-red-700"
                              onClick={() => void handleRevokeSession(s.id)}
                            >
                              Revoke
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
              <div className="border-b border-sage-100 px-4 py-3 text-xs font-semibold text-ink-900">
                Registered Devices
              </div>
              <table className="w-full text-left text-xs">
                <thead className="bg-sage-50 text-ink-600">
                  <tr>
                    <th className="px-4 py-2">Device</th>
                    <th className="px-4 py-2">User</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="px-4 py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {devices.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-ink-500">
                        {isOnline ? 'No devices registered.' : 'Connect online to inspect devices.'}
                      </td>
                    </tr>
                  ) : (
                    devices.slice(0, 20).map((d) => (
                      <tr key={d.id}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-ink-900">{d.deviceLabel}</div>
                          <div className="font-mono text-[10px] text-ink-400">{d.deviceId}</div>
                        </td>
                        <td className="px-4 py-2.5 text-ink-600">{d.userEmail}</td>
                        <td className="px-4 py-2.5">
                          <span className={d.isBlocked ? 'text-red-700 font-medium' : 'text-forest-800'}>
                            {d.isBlocked ? 'Blocked' : 'Allowed'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          {hasPermission('devices.manage') && (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => void handleBlockDevice(d)}
                            >
                              {d.isBlocked ? 'Unblock' : 'Block'}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
