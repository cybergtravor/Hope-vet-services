/**
 * @fileoverview Tracks whether the clinic server is reachable, to drive offline banners and
 * automatic sync. See `src/lib/connectivity.ts` for how that is decided.
 */
import { useSyncExternalStore } from 'react';
import { isOnlineNow, subscribeToConnectivity } from '@/src/lib/connectivity.ts';

export function useOnlineStatus(): boolean {
  return useSyncExternalStore(subscribeToConnectivity, isOnlineNow);
}
