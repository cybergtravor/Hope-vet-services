/**
 * @fileoverview Tracks browser network connectivity via `navigator.onLine` and
 * `window` `online`/`offline` events to drive offline banners and auto-sync triggers.
 */
import { useEffect, useState } from 'react';

/** Returns `true` when the browser reports network connectivity, `false` when offline. */
export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
