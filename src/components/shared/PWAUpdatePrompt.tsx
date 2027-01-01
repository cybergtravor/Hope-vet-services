/**
 * @fileoverview Service worker registration & update prompt powered by `vite-plugin-pwa`.
 * Checks hourly for new production bundles when online and notifies users without
 * forcing an unexpected reload that could interrupt active clinical or POS work.
 */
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

  if (!offlineReady && !needRefresh) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 w-full max-w-sm rounded-lg border border-forest-800/20 bg-white p-4 shadow-lg"
      role="status"
      aria-live="polite"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-ink-900">
            {needRefresh ? 'App Update Available' : 'Ready to Work Offline'}
          </p>
          <p className="text-xs leading-relaxed text-ink-600">
            {needRefresh
              ? 'A newer version of Hope Veterinary Services is ready. Your queued offline records are safely kept in local storage.'
              : 'Essential application assets are cached locally. You can reopen and keep working without internet.'}
          </p>
        </div>
        <button
          type="button"
          aria-label="Dismiss notification"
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
            Update Now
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
