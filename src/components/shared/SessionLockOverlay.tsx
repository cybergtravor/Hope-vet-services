/**
 * @fileoverview Full-screen lock modal shown when a portal session expires offline or
 * hits the configured inactivity timeout. Supports Quick-Unlock PIN verification via
 * PBKDF2-SHA256 (`src/lib/offline-security.ts`) without exposing plaintext credentials.
 */
import { useState } from 'react';
import { Lock, LogOut, ShieldCheck } from 'lucide-react';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label } from '@/src/components/ui/fields.tsx';
import {
  hasOfflineUnlockPin,
  verifyOfflineUnlockPin,
} from '@/src/lib/offline-security.ts';
import { useEffect } from 'react';

export function SessionLockOverlay({
  userEmail,
  userName,
  isOnline,
  sessionExpired,
  onUnlock,
  onSignOut,
}: {
  userEmail: string;
  userName?: string;
  isOnline: boolean;
  sessionExpired: boolean;
  onUnlock: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [pin, setPin] = useState('');
  const [hasPin, setHasPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState<number>(0);

  useEffect(() => {
    void hasOfflineUnlockPin().then(setHasPin);
  }, []);

  const handleUnlockWithPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const now = Date.now();
    if (cooldownUntil > now) {
      const remainingSec = Math.ceil((cooldownUntil - now) / 1000);
      setError(`Too many incorrect PIN attempts. Wait ${remainingSec}s before trying again.`);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const ok = await verifyOfflineUnlockPin(pin);
      if (!ok) {
        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        setPin('');
        if (nextAttempts >= 5) {
          setCooldownUntil(Date.now() + 30_000);
          setFailedAttempts(0);
          setError('Too many incorrect PIN attempts. Unlock paused for 30 seconds.');
        } else {
          setError(`Incorrect quick-unlock PIN (${5 - nextAttempts} attempt${5 - nextAttempts === 1 ? '' : 's'} remaining before pause).`);
        }
        return;
      }
      setFailedAttempts(0);
      setCooldownUntil(0);
      setPin('');
      await onUnlock();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-ink-900/95 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-lock-title"
    >
      <div className="w-full max-w-sm rounded-xl border border-sage-200/30 bg-white p-7 shadow-2xl space-y-5">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-full bg-forest-800 text-white shrink-0">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="session-lock-title" className="font-display text-lg font-bold text-ink-900">
              {sessionExpired ? 'Session Expired' : 'Portal Locked'}
            </h2>
            <p className="text-xs text-ink-500 truncate max-w-[220px]">
              {userName || userEmail}
            </p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-ink-600">
          {sessionExpired
            ? 'Your offline session window has expired. Reconnect to the internet and sign in again to verify your account.'
            : 'For clinic privacy, this portal automatically locks after inactivity. Unlock to resume your work.'}
        </p>

        {error && (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {error}
          </div>
        )}

        {!sessionExpired && hasPin ? (
          <form onSubmit={(e) => void handleUnlockWithPin(e)} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="lock-pin">Quick-Unlock PIN</Label>
              <Input
                id="lock-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                placeholder="Enter 4–8 digit PIN"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                required
                className="font-mono tracking-widest text-center text-base"
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              {busy ? 'Verifying…' : 'Unlock Portal'}
            </Button>
          </form>
        ) : !sessionExpired && !hasPin ? (
          <div className="space-y-3">
            <p className="rounded-md border border-sage-200 bg-sage-50 px-3 py-2 text-[11px] text-ink-600">
              Tip: You can configure a private Quick-Unlock PIN in <strong>Offline Sync → Security</strong> for faster offline unlocks on this device.
            </p>
            <Button type="button" className="w-full" onClick={() => void onUnlock()}>
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              Resume Session
            </Button>
          </div>
        ) : (
          <div className="rounded-md border border-gold-300 bg-gold-50 px-3 py-2 text-xs text-ink-800">
            {isOnline
              ? 'Sign out and sign back in below to refresh your verified session.'
              : 'Reconnect to the internet to verify and renew your session.'}
          </div>
        )}

        <div className="border-t border-sage-100 pt-3 flex items-center justify-between">
          <span className="text-[11px] text-ink-500">
            {isOnline ? 'Online' : 'Offline mode'}
          </span>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 hover:underline"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
