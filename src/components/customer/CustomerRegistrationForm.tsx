/**
 * @fileoverview Customer Self-Registration form (`CustomerRegistrationForm`) supporting
 * both online account creation (Firebase Auth + `POST /api/customer/register`) and
 * offline-first registration capture (`syncQueue` -> `customer_registrations`).
 *
 * Security & privacy guarantees:
 * - Passwords are NEVER written to `localStorage`, IndexedDB, logs, or sync queues.
 * - While offline, password fields are hidden/disabled and the applicant is informed
 *   their application is saved locally as **Pending Submission** until internet returns.
 * - Customers without an email address can register online using their phone number via
 *   the deterministic synthetic Firebase Auth alias `<digits>@phone.hopevet.local`; the
 *   database stores `email: null` and the alias is never shown to the user.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { offlineDb, type LocalCachedRecord } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select } from '@/src/components/ui/fields.tsx';

export const PHONE_AUTH_DOMAIN = 'phone.hopevet.local';

/** Normalizes Ugandan/international phone numbers to digits for deterministic aliases. */
export function normalizeClientPhoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 10) {
    return `256${digits.slice(1)}`;
  }
  return digits;
}

/** Converts an email-or-phone login identifier into a valid Firebase Auth email string. */
export function resolveAuthEmail(emailOrPhone: string): string {
  const trimmed = emailOrPhone.trim();
  if (trimmed.includes('@')) return trimmed.toLowerCase();
  const digits = normalizeClientPhoneDigits(trimmed);
  if (digits.length >= 7) return `${digits}@${PHONE_AUTH_DOMAIN}`;
  return trimmed;
}

/** Returns true if an auth email is an internal phone-login alias rather than a real address. */
export function isSyntheticPhoneEmail(email: string | null | undefined): boolean {
  return Boolean(email && email.toLowerCase().endsWith(`@${PHONE_AUTH_DOMAIN}`));
}

export interface OnlineRegistrationInput {
  fullName: string;
  phone: string;
  email: string;
  authEmail: string;
  password: string;
  location: string;
  customerType: 'individual' | 'farm' | 'commercial';
  altContactName: string;
  altContactPhone: string;
  preferredContactMethod: 'phone' | 'whatsapp' | 'sms' | 'email';
  privacyAccepted: true;
  termsAccepted: true;
}

interface CustomerRegistrationFormProps {
  isOnline: boolean;
  onSubmitOnline: (data: OnlineRegistrationInput) => Promise<void>;
  onSwitchToLogin: () => void;
  onNavigate?: (path: string) => void;
  onTriggerSync?: () => Promise<void>;
}

export function CustomerRegistrationForm({
  isOnline,
  onSubmitOnline,
  onSwitchToLogin,
  onNavigate,
  onTriggerSync,
}: CustomerRegistrationFormProps) {
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [location, setLocation] = useState('');
  const [customerType, setCustomerType] = useState<'individual' | 'farm' | 'commercial'>('individual');
  const [altContactName, setAltContactName] = useState('');
  const [altContactPhone, setAltContactPhone] = useState('');
  const [preferredContactMethod, setPreferredContactMethod] = useState<'phone' | 'whatsapp' | 'sms' | 'email'>('phone');
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [termsAccepted, setTermsAccepted] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineSubmittedMsg, setOfflineSubmittedMsg] = useState<string | null>(null);
  const [localPendingRegs, setLocalPendingRegs] = useState<LocalCachedRecord[]>([]);

  const loadLocalRegistrations = useCallback(async () => {
    try {
      const rows = await offlineDb.customerRegistrations.toArray();
      const pending = rows.filter((r) => r.syncState === 'pending');
      setLocalPendingRegs(pending.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    } catch {
      // Ignore read errors if IndexedDB is unavailable
    }
  }, []);

  useEffect(() => {
    void loadLocalRegistrations();
  }, [loadLocalRegistrations, isOnline]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setOfflineSubmittedMsg(null);

    const cleanName = fullName.trim();
    const cleanPhone = phone.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanLocation = location.trim();
    const phoneDigits = normalizeClientPhoneDigits(cleanPhone);

    if (cleanName.length < 2) {
      setError('Please enter your full name.');
      return;
    }
    if (phoneDigits.length < 7) {
      setError('Please enter a valid phone number (at least 7 digits).');
      return;
    }
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address, or leave it blank.');
      return;
    }
    if (cleanLocation.length < 2) {
      setError('Please enter your physical address or location.');
      return;
    }
    if (preferredContactMethod === 'email' && !cleanEmail) {
      setError('Please provide an email address or choose Phone, WhatsApp, or SMS as your preferred contact method.');
      return;
    }
    if (!privacyAccepted || !termsAccepted) {
      setError('You must accept both the Privacy Policy and Terms of Service to create an account.');
      return;
    }

    // OFFLINE PATH: Save non-sensitive application locally WITHOUT passwords
    if (!isOnline) {
      setBusy(true);
      try {
        await queueOfflineMutation('customer_registrations', 'create', {
          fullName: cleanName,
          phone: cleanPhone,
          email: cleanEmail || null,
          location: cleanLocation,
          customerType,
          altContactName: altContactName.trim() || null,
          altContactPhone: altContactPhone.trim() || null,
          preferredContactMethod,
          privacyAccepted: true,
          termsAccepted: true,
          localStatus: 'pending_submission',
        });
        setOfflineSubmittedMsg(
          'Your registration has been saved on this device and is pending submission until internet returns. No password was stored on this device.',
        );
        setFullName('');
        setPhone('');
        setEmail('');
        setLocation('');
        setAltContactName('');
        setAltContactPhone('');
        setPassword('');
        setConfirmPassword('');
        setPrivacyAccepted(false);
        setTermsAccepted(false);
        await loadLocalRegistrations();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to save registration offline.');
      } finally {
        setBusy(false);
      }
      return;
    }

    // ONLINE PATH: Validate password and authenticate before submitting
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Password and confirmation do not match.');
      return;
    }

    const authEmail = cleanEmail || resolveAuthEmail(cleanPhone);

    setBusy(true);
    try {
      await onSubmitOnline({
        fullName: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        authEmail,
        password,
        location: cleanLocation,
        customerType,
        altContactName: altContactName.trim(),
        altContactPhone: altContactPhone.trim(),
        preferredContactMethod,
        privacyAccepted: true,
        termsAccepted: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create your account right now.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {!isOnline && (
        <div
          role="status"
          className="rounded-lg border border-gold-300 bg-gold-50 px-4 py-3 text-xs text-ink-800 space-y-1"
        >
          <p className="inline-flex items-center gap-1.5 font-semibold text-gold-800">
            <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            Offline Registration Mode — Pending Submission
          </p>
          <p className="leading-relaxed">
            You can fill out and save your initial registration now. It will be submitted automatically
            when internet returns. For your security, passwords are never saved on this device — you will
            set your login password once your account is verified online.
          </p>
        </div>
      )}

      {offlineSubmittedMsg && (
        <div
          role="status"
          className="rounded-lg border border-sage-300 bg-sage-100 px-4 py-3.5 text-xs text-forest-900 space-y-1.5"
        >
          <p className="inline-flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-forest-800" aria-hidden="true" />
            Saved Locally — Pending Submission
          </p>
          <p className="leading-relaxed">{offlineSubmittedMsg}</p>
        </div>
      )}

      {localPendingRegs.length > 0 && (
        <div className="rounded-lg border border-sage-200 bg-sage-50 p-3.5 text-xs space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 font-semibold text-ink-900">
              <Clock className="h-3.5 w-3.5 text-gold-700" aria-hidden="true" />
              Queued Registrations ({localPendingRegs.length})
            </p>
            {isOnline && onTriggerSync && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2.5 text-[11px]"
                onClick={() => void onTriggerSync().then(() => loadLocalRegistrations())}
              >
                Submit Now
              </Button>
            )}
          </div>
          <ul className="space-y-1.5">
            {localPendingRegs.map((item) => (
              <li
                key={item.clientMutationId}
                className="flex items-center justify-between gap-2 rounded-md border border-sage-200 bg-white px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-medium text-ink-900 truncate">
                    {String(item.data['fullName'] ?? 'Applicant')}
                  </p>
                  <p className="text-[11px] text-ink-500 font-mono truncate">
                    {String(item.data['phone'] ?? '')}
                  </p>
                </div>
                <span className="shrink-0 text-[11px] font-semibold text-gold-700">
                  Pending submission
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="reg-fullname">Full Name *</Label>
            <Input
              id="reg-fullname"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Sarah Nakato"
              autoComplete="name"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="reg-phone">Phone Number *</Label>
            <Input
              id="reg-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+256 7XX XXX XXX"
              autoComplete="tel"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="reg-email">Email Address (optional)</Label>
            <Input
              id="reg-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </div>

          <div className="space-y-1 sm:col-span-2">
            <Label htmlFor="reg-location">Physical Address / Location *</Label>
            <Input
              id="reg-location"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Village, town, or street address (e.g. Abaita Ababiri, Entebbe)"
              autoComplete="street-address"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="reg-type">Client Category</Label>
            <Select
              id="reg-type"
              value={customerType}
              onChange={(e) => setCustomerType(e.target.value as typeof customerType)}
            >
              <option value="individual">Pet Owner / Individual</option>
              <option value="farm">Farm / Livestock Owner</option>
              <option value="commercial">Commercial Operation</option>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="reg-pref">Preferred Communication *</Label>
            <Select
              id="reg-pref"
              value={preferredContactMethod}
              onChange={(e) => setPreferredContactMethod(e.target.value as typeof preferredContactMethod)}
            >
              <option value="phone">Phone Call</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="sms">SMS</option>
              <option value="email">Email</option>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="reg-alt-name">Alternative Contact Person</Label>
            <Input
              id="reg-alt-name"
              value={altContactName}
              onChange={(e) => setAltContactName(e.target.value)}
              placeholder="Optional family/farm manager"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="reg-alt-phone">Alternative Contact Number</Label>
            <Input
              id="reg-alt-phone"
              type="tel"
              value={altContactPhone}
              onChange={(e) => setAltContactPhone(e.target.value)}
              placeholder="Optional +256…"
            />
          </div>

          {isOnline && (
            <>
              <div className="space-y-1">
                <Label htmlFor="reg-password">Password *</Label>
                <Input
                  id="reg-password"
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  autoComplete="new-password"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="reg-confirm">Confirm Password *</Label>
                <Input
                  id="reg-confirm"
                  type="password"
                  required
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  autoComplete="new-password"
                />
              </div>
            </>
          )}
        </div>

        <div className="rounded-lg border border-sage-200 bg-sage-50/70 p-3.5 space-y-2.5 text-xs text-ink-700">
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={privacyAccepted}
              onChange={(e) => setPrivacyAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-sage-300 text-forest-800 focus:ring-forest-700"
            />
            <span>
              I accept the{' '}
              {onNavigate ? (
                <button
                  type="button"
                  onClick={() => onNavigate('/privacy')}
                  className="font-semibold text-forest-800 underline underline-offset-2"
                >
                  Privacy Policy
                </button>
              ) : (
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-semibold text-forest-800 underline underline-offset-2">
                  Privacy Policy
                </a>
              )}{' '}
              and consent to {BUSINESS.name} storing my contact details for account verification.
            </span>
          </label>
          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={termsAccepted}
              onChange={(e) => setTermsAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-sage-300 text-forest-800 focus:ring-forest-700"
            />
            <span>
              I accept the{' '}
              {onNavigate ? (
                <button
                  type="button"
                  onClick={() => onNavigate('/terms')}
                  className="font-semibold text-forest-800 underline underline-offset-2"
                >
                  Terms of Service
                </button>
              ) : (
                <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-semibold text-forest-800 underline underline-offset-2">
                  Terms of Service
                </a>
              )}{' '}
              and understand that portal access to medical and financial records requires veterinarian approval.
            </span>
          </label>
        </div>

        <div className="flex items-start gap-2 text-[11px] text-ink-500">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
          <span>
            New accounts start as <strong>Pending Approval</strong>. Once our veterinarian verifies your
            account, your full portal (animals, passports, appointments, and invoices) activates automatically.
          </span>
        </div>

        <Button type="submit" className="w-full" disabled={busy}>
          {busy
            ? isOnline
              ? 'Submitting Registration…'
              : 'Saving Locally…'
            : isOnline
              ? 'Create Customer Account'
              : 'Save Registration Offline'}
        </Button>
      </form>

      <div className="border-t border-sage-100 pt-3 text-center text-xs">
        <button
          type="button"
          onClick={onSwitchToLogin}
          className="font-medium text-forest-800 hover:underline underline-offset-4"
        >
          Already have an account? Customer Login
        </button>
      </div>
    </div>
  );
}
