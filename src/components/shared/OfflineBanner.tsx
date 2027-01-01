/**
 * @fileoverview Persistent corner status banner rendered whenever the browser is offline,
 * actively synchronising queued mutations, or has failed/pending local records.
 * Hidden automatically while online with an empty sync queue and during print (`print:hidden`).
 */
import { AlertTriangle, RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus.ts';

export function OfflineBanner({
  pendingCount,
  failedCount = 0,
  isSyncing = false,
}: {
  pendingCount: number;
  failedCount?: number;
  isSyncing?: boolean;
}) {
  const isOnline = useOnlineStatus();

  if (isOnline && pendingCount === 0 && failedCount === 0 && !isSyncing) return null;

  if (!isOnline) {
    return (
      <div
        className="fixed bottom-4 left-4 z-40 flex items-center gap-2.5 rounded-md border border-gold-500/40 bg-ink-900 px-4 py-2.5 text-xs font-medium text-white shadow-sm print:hidden"
        role="status"
        aria-live="polite"
      >
        <WifiOff className="h-4 w-4 text-gold-500 shrink-0" aria-hidden="true" />
        <span>
          Offline mode active
          {pendingCount > 0 ? ` · ${pendingCount} queued for sync` : ' · Changes save locally'}
        </span>
      </div>
    );
  }

  if (isSyncing) {
    return (
      <div
        className="fixed bottom-4 left-4 z-40 flex items-center gap-2.5 rounded-md border border-forest-700/40 bg-forest-900 px-4 py-2.5 text-xs font-medium text-white shadow-sm print:hidden"
        role="status"
        aria-live="polite"
      >
        <RefreshCw className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
        <span>Synchronising {pendingCount} offline record{pendingCount === 1 ? '' : 's'}…</span>
      </div>
    );
  }

  if (failedCount > 0) {
    return (
      <div
        className="fixed bottom-4 left-4 z-40 flex items-center gap-2.5 rounded-md border border-red-300 bg-red-800 px-4 py-2.5 text-xs font-medium text-white shadow-sm print:hidden"
        role="alert"
      >
        <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          {failedCount} offline record{failedCount === 1 ? '' : 's'} need attention in Offline Sync.
        </span>
      </div>
    );
  }

  return (
    <div
      className="fixed bottom-4 left-4 z-40 flex items-center gap-2.5 rounded-md border border-sage-300 bg-white px-4 py-2.5 text-xs font-medium text-forest-900 shadow-sm print:hidden"
      role="status"
      aria-live="polite"
    >
      <RefreshCw className="h-3.5 w-3.5 shrink-0 text-forest-700" aria-hidden="true" />
      <span>{pendingCount} local record{pendingCount === 1 ? '' : 's'} awaiting sync</span>
    </div>
  );
}
