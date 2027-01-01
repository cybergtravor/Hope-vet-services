/**
 * @fileoverview Reactive offline sync status hook backed by Dexie `useLiveQuery`.
 *
 * Monitors pending/failed/conflict queue counts and queued file uploads in real time,
 * triggers automatic background sync when connectivity returns, and runs a 30-second
 * retry heartbeat for transient failures while online.
 */
import { useCallback, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getOfflineMeta, offlineDb } from '@/src/lib/offline-db.ts';
import {
  flushSyncQueue,
  type SyncProgressEvent,
  type SyncRunSummary,
} from '@/src/lib/sync-engine.ts';
import { useOnlineStatus } from './useOnlineStatus.ts';

/** Subscribes to local sync state and exposes `syncNow(ignoreBackoff)` for manual flushes. */
export function useSyncStatus() {
  const isOnline = useOnlineStatus();
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSummary, setLastSummary] = useState<SyncRunSummary | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [progress, setProgress] = useState<SyncProgressEvent>({
    phase: 'idle',
    processed: 0,
    total: 0,
  });

  const pendingCount = useLiveQuery(
    () => offlineDb.syncQueue.where('status').equals('pending').count(),
    [],
    0,
  );

  const failedCount = useLiveQuery(
    () => offlineDb.syncQueue.where('status').equals('error').count(),
    [],
    0,
  );

  const transientFailedCount = useLiveQuery(
    () =>
      offlineDb.syncQueue
        .where('status')
        .equals('error')
        .filter((item) => item.errorKind !== 'permanent' && item.retryCount < 6)
        .count(),
    [],
    0,
  );

  const conflictCount = useLiveQuery(
    () => offlineDb.syncQueue.where('status').equals('conflict').count(),
    [],
    0,
  );

  const pendingFilesCount = useLiveQuery(
    () => offlineDb.pendingFiles.where('status').anyOf(['pending', 'error']).count(),
    [],
    0,
  );

  const history = useLiveQuery(
    () => offlineDb.syncHistory.orderBy('timestamp').reverse().limit(40).toArray(),
    [],
    [],
  );

  const refreshMeta = useCallback(async () => {
    const val = await getOfflineMeta('last_successful_sync_at');
    setLastSyncedAt(val);
  }, []);

  useEffect(() => {
    void refreshMeta();
  }, [refreshMeta, lastSummary]);

  const syncNow = useCallback(
    async (ignoreBackoff = true) => {
      if (!isOnline || isSyncing) return null;
      setIsSyncing(true);
      try {
        const result = await flushSyncQueue({
          ignoreBackoff,
          onProgress: setProgress,
        });
        setLastSummary(result);
        await refreshMeta();
        return result;
      } finally {
        setIsSyncing(false);
        setProgress({ phase: 'idle', processed: 0, total: 0 });
      }
    },
    [isOnline, isSyncing, refreshMeta],
  );

  // Automatic background reconnect sync (respecting backoff)
  useEffect(() => {
    if (isOnline && (pendingCount > 0 || pendingFilesCount > 0)) {
      void syncNow(false);
    }
  }, [isOnline, pendingCount, pendingFilesCount, syncNow]);

  // Periodic retry heartbeat for transient failures only (never endlessly retries permanent errors)
  useEffect(() => {
    if (!isOnline || (transientFailedCount === 0 && pendingFilesCount === 0)) return;
    const timer = window.setInterval(() => {
      void syncNow(false);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [isOnline, transientFailedCount, pendingFilesCount, syncNow]);

  const syncStateLabel: 'offline' | 'syncing' | 'failed' | 'pending' | 'complete' | 'online' =
    !isOnline
      ? 'offline'
      : isSyncing
        ? 'syncing'
        : failedCount > 0 || conflictCount > 0
          ? 'failed'
          : pendingCount + pendingFilesCount > 0
            ? 'pending'
            : lastSyncedAt
              ? 'complete'
              : 'online';

  return {
    isOnline,
    isSyncing,
    pendingCount: pendingCount + pendingFilesCount,
    pendingRecordsCount: pendingCount,
    failedCount,
    transientFailedCount,
    conflictCount,
    pendingFilesCount,
    syncStateLabel,
    progress,
    lastSyncedAt,
    history,
    lastSummary,
    syncNow,
  };
}
