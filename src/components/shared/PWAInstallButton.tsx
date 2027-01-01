/**
 * @fileoverview PWA installation button rendered in the public footer and portal headers.
 * Triggers the native browser install prompt on Chrome/Edge/Android or displays manual
 * "Add to Home Screen" instructions on iOS Safari. Hidden once installed as standalone.
 */
import { Overlay } from '@/src/components/ui/overlay.tsx';
import { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '@/src/hooks/usePWAInstall.ts';
import { Button } from '@/src/components/ui/button.tsx';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <Button
        type="button"
        variant="outline"
        size={compact ? 'sm' : 'default'}
        onClick={() => void install()}
        className="border-sage-300 text-forest-800 hover:bg-sage-100"
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        Install App
      </Button>
    );
  }

  if (isIOS) {
    return (
      <>
        <Button
          type="button"
          variant="outline"
          size={compact ? 'sm' : 'default'}
          onClick={() => setShowIOSGuide(true)}
          className="border-sage-300 text-forest-800 hover:bg-sage-100"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Install App
        </Button>

        {showIOSGuide && (
          <Overlay
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            aria-labelledby="ios-install-title"
          >
            <div className="w-full max-w-sm rounded-lg border border-sage-200 bg-white p-6">
              <h3
                id="ios-install-title"
                className="text-lg font-semibold text-ink-900"
              >
                Install on iPhone or iPad
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-ink-600">
                1. Tap the <strong>Share</strong> button in the Safari toolbar.
                <br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
                <br />
                3. Tap <strong>Add</strong> to keep Hope Veterinary Services accessible offline.
              </p>
              <Button
                type="button"
                variant="default"
                className="mt-5 w-full"
                onClick={() => setShowIOSGuide(false)}
              >
                Close
              </Button>
            </div>
          </Overlay>
        )}
      </>
    );
  }

  return null;
}
