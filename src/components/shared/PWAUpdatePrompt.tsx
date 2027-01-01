/**
 * @fileoverview Service worker registration & update prompt powered by `vite-plugin-pwa`.
 * Checks hourly for new production bundles when online and notifies users without
 * forcing an unexpected reload that could interrupt active clinical or POS work.
 */
import { useEffect } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Button } from '@/src/components/ui/button.tsx';

export function PWAUpdatePrompt() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        // Check periodically for updated app bundles when online
        window.setInterval(() => {
          if (navigator.onLine) {
            void registration.update().catch(() => null);
          }
        }, 60 * 60 * 1000);
      }
    },
    onRegisterError(err) {
      console.error('Service worker registration error:', err);
    },
  });

  useEffect(() => {
    if (!offlineReady) return;
    const timer = window.setTimeout(() => setOfflineReady(false), 6000);
    return () => window.clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

  if (!offlineReady && !needRefresh) return null;

  return (
    <div
      className="fixed inset-x-4 bottom-20 z-50 sm:left-auto sm:w-96 lg:bottom-4 rounded-lg border border-forest-800/20 bg-white p-4 shadow-lg"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-ink-900">
            {needRefresh ? 'A new version is ready' : 'This works offline now'}
          </p>
          <p className="text-xs leading-relaxed text-ink-600">
            {needRefresh
              ? 'Update when you have finished what you are doing. Anything waiting to be sent is kept.'
              : 'You can open it again without internet.'}
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => {
            setOfflineReady(false);
            setNeedRefresh(false);
          }}
          className="rounded p-1 text-ink-400 hover:bg-sage-50 hover:text-ink-700"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {needRefresh && (
        <div className="mt-3 flex items-center gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => void updateServiceWorker(true)}
            className="gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Update now
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setNeedRefresh(false)}
          >
            Later
          </Button>
        </div>
      )}
    </div>
  );
}
