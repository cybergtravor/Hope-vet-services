/**
 * @fileoverview Authenticated Customer Self-Service Portal shell (`/customer`, `/register`, `/login`).
 *
 * Security & approval lifecycle:
 * - Supports email OR phone-number login (synthetic `<digits>@phone.hopevet.local` alias is
 *   converted internally and never shown to the customer).
 * - Renders `CustomerRegistrationForm` for online and offline self-registration (zero
 *   passwords are ever stored locally).
 * - Before loading ANY confidential clinical, appointment, or financial data, the portal
 *   checks `GET /api/customer/status`. Non-staff accounts whose `approvalStatus !== 'approved'`
 *   are strictly held on the Registration Status Gate screen with next-step instructions
 *   (and an inline response form when status is `needs_info`), matching server-side HTTP 403
 *   enforcement in `src/routes/customer-portal.ts`.
 */
import { Overlay } from '@/src/components/ui/overlay.tsx';
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  HelpCircle,
  Home,
  LogOut,
  MessageCircle,
  PawPrint,
  Phone,
  Pill,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Star,
  Syringe,
  UserCircle,
  Wallet,
  Wifi,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { Link, navigate, useLocation } from '@/src/lib/router.tsx';
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { BUSINESS } from '@/src/config/business.ts';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { useSyncStatus } from '@/src/hooks/useSyncStatus.ts';
import { authFetch, registerWithEmail } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { formatUgx } from '@/src/lib/utils.ts';
import type {
  CustomerAnimalPassportBundle,
  CustomerAnimalRecord,
  CustomerAppointmentRow,
  CustomerApprovalHistoryEntry,
  CustomerDashboardBundle,
  CustomerInvoiceRow,
  CustomerPaymentRow,
  CustomerProfileInfo,
  CustomerServiceRequestRow,
} from '@/src/types/domain.ts';
import { Button, buttonVariants } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import {
  CustomerAnimalsView,
  CustomerAppointmentsView,
  CustomerFinanceView,
  CustomerShopView,
} from './CustomerPortalSections.tsx';
import {
  CustomerRegistrationForm,
  isSyntheticPhoneEmail,
  resolveAuthEmail,
  type OnlineRegistrationInput,
} from './CustomerRegistrationForm.tsx';
import { NotificationCenter } from '@/src/components/notifications/NotificationCenter.tsx';
import { SessionLockOverlay } from '@/src/components/shared/SessionLockOverlay.tsx';
import { CustomerFeedbackView } from './CustomerFeedbackView.tsx';

const TABS = [
  { id: 'dashboard', label: 'Home', icon: Home },
  { id: 'animals', label: 'Animals', icon: PawPrint },
  { id: 'appointments', label: 'Visits', icon: Calendar },
  { id: 'finance', label: 'Bills', icon: Wallet },
  { id: 'shop', label: 'Shop', icon: ShoppingBag },
  { id: 'feedback', label: 'Feedback', icon: Star },
  { id: 'notifications', label: 'Alerts', icon: Bell },
] as const;
type CustomerTab = (typeof TABS)[number]['id'];

const tabPath = (tab: CustomerTab) => (tab === 'dashboard' ? '/customer' : `/customer/${tab}`);
const setTab = (tab: CustomerTab) => navigate(tabPath(tab));

const WELCOME_KEY = 'hv-client-welcome-seen';
function welcomeSeen() {
  try {
    return localStorage.getItem(WELCOME_KEY) === '1';
  } catch {
    return true;
  }
}

const EMPTY_PROFILE: CustomerProfileInfo = {
  id: 0,
  fullName: 'Client',
  phone: '',
  email: null,
  location: '',
  customerType: 'individual',
};

function formatDateTime(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleString('en-UG');
}

export function CustomerPortalShell({
  initialAuthMode = 'login',
  onBackToPublic,
  onGoToStaffPortal,
  onNavigate,
}: {
  initialAuthMode?: 'login' | 'register' | 'reset';
  onBackToPublic: () => void;
  onGoToStaffPortal: () => void;
  onNavigate?: (path: string) => void;
}) {
  const {
    firebaseUser,
    profile,
    loading,
    error: authContextError,
    isLocked,
    sessionExpired,
    unlockNow,
    signIn,
    signInEmail,
    sendPasswordReset,
    signOutUser,
    refreshProfile,
    isStaff,
  } = useAuth();
  const {
    isOnline,
    pendingCount,
    failedCount,
    conflictCount,
    syncStateLabel,
    syncNow,
  } = useSyncStatus();

  const { pathname } = useLocation();
  const tab: CustomerTab = TABS.find((item) => item.id === pathname.split('/')[2])?.id ?? 'dashboard';
  const [showWelcome, setShowWelcome] = useState(() => !welcomeSeen());
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'reset'>(initialAuthMode);
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [completingReg, setCompletingReg] = useState(false);

  // Approval status gate state (loaded BEFORE any confidential data)
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusProfile, setStatusProfile] = useState<CustomerProfileInfo | null>(null);
  const [statusHistory, setStatusHistory] = useState<CustomerApprovalHistoryEntry[]>([]);
  const [infoReply, setInfoReply] = useState('');
  const [infoPhone, setInfoPhone] = useState('');
  const [infoLocation, setInfoLocation] = useState('');
  const [infoAltName, setInfoAltName] = useState('');
  const [infoAltPhone, setInfoAltPhone] = useState('');
  const [infoBusy, setInfoBusy] = useState(false);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Synced customer state (ONLY populated when approved or staff)
  const [dashboard, setDashboard] = useState<CustomerDashboardBundle | null>(null);
  const [appointments, setAppointments] = useState<CustomerAppointmentRow[]>([]);
  const [requests, setRequests] = useState<CustomerServiceRequestRow[]>([]);
  const [invoices, setInvoices] = useState<CustomerInvoiceRow[]>([]);
  const [payments, setPayments] = useState<CustomerPaymentRow[]>([]);
  const [financeSummary, setFinanceSummary] = useState<{
    totalInvoicedUgx: number;
    totalPaidUgx: number;
    outstandingBalanceUgx: number;
    pendingVerificationUgx?: number;
  }>({ totalInvoicedUgx: 0, totalPaidUgx: 0, outstandingBalanceUgx: 0, pendingVerificationUgx: 0 });
  const [loadingData, setLoadingData] = useState(false);
  const [dataErr, setDataErr] = useState<string | null>(null);

  // Pending local unconfirmed queues
  const [pendingAnimals, setPendingAnimals] = useState<Array<{ clientMutationId: string; data: Record<string, unknown> }>>([]);
  const [pendingAppointments, setPendingAppointments] = useState<Array<{ clientMutationId: string; data: Record<string, unknown> }>>([]);
  const [pendingRequests, setPendingRequests] = useState<Array<{ clientMutationId: string; data: Record<string, unknown> }>>([]);
  const [pendingFeedbackCount, setPendingFeedbackCount] = useState(0);

  // UI modals & cross-tab selection
  const [showProfileEdit, setShowProfileEdit] = useState(false);
  const [preselectedAnimal, setPreselectedAnimal] = useState<CustomerAnimalRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editLoc, setEditLoc] = useState('');
  const [editType, setEditType] = useState<'individual' | 'farm' | 'commercial'>('individual');
  const [editAltName, setEditAltName] = useState('');
  const [editAltPhone, setEditAltPhone] = useState('');
  const [editPrefMethod, setEditPrefMethod] = useState<'phone' | 'whatsapp' | 'sms' | 'email'>('phone');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const tabLabel = TABS.find((item) => item.id === tab)?.label;
  useEffect(() => {
    document.title = `${firebaseUser ? tabLabel : 'Client sign in'} | ${BUSINESS.name}`;
  }, [firebaseUser, tabLabel]);

  useEffect(() => {
    setAuthMode(initialAuthMode);
  }, [initialAuthMode]);

  const loadPendingLocal = useCallback(async () => {
    try {
      const queued = await offlineDb.syncQueue
        .where('status')
        .anyOf(['pending', 'error'])
        .toArray();
      const own = queued.filter((q) => q.payload['customerScoped'] === true);
      setPendingAnimals(own.filter((q) => q.entityType === 'animals').map((q) => ({ clientMutationId: q.clientMutationId, data: q.payload })));
      setPendingAppointments(own.filter((q) => q.entityType === 'appointments').map((q) => ({ clientMutationId: q.clientMutationId, data: q.payload })));
      setPendingRequests(own.filter((q) => q.entityType === 'service_requests').map((q) => ({ clientMutationId: q.clientMutationId, data: q.payload })));
      setPendingFeedbackCount(own.filter((q) => q.entityType === 'customer_feedback').length);
    } catch {
      // Quietly ignore IndexedDB read errors
    }
  }, []);

  const cacheKeyPrefix = firebaseUser ? `cust:${firebaseUser.uid}:` : '';

  const populateEditFields = useCallback((c: CustomerProfileInfo) => {
    setEditName(c.fullName);
    setEditPhone(c.phone);
    setEditLoc(c.location);
    setEditType((c.customerType as 'individual' | 'farm' | 'commercial') || 'individual');
    setEditAltName(c.altContactName ?? '');
    setEditAltPhone(c.altContactPhone ?? '');
    setEditPrefMethod((c.preferredContactMethod as 'phone' | 'whatsapp' | 'sms' | 'email') || 'phone');
  }, []);

  const loadAll = useCallback(async () => {
    if (!firebaseUser) return;
    await loadPendingLocal();

    if (!isOnline) {
      try {
        const [sCache, dCache, aCache, fCache] = await Promise.all([
          offlineDb.customerCache.get(`${cacheKeyPrefix}status`),
          offlineDb.customerCache.get(`${cacheKeyPrefix}dashboard`),
          offlineDb.customerCache.get(`${cacheKeyPrefix}appointments`),
          offlineDb.customerCache.get(`${cacheKeyPrefix}finance`),
        ]);
        const cachedStatus = sCache?.payload as { customer: CustomerProfileInfo; history: CustomerApprovalHistoryEntry[] } | undefined;
        if (cachedStatus?.customer) {
          setStatusProfile(cachedStatus.customer);
          setStatusHistory(cachedStatus.history ?? []);
          if (!isStaff && cachedStatus.customer.approvalStatus !== 'approved') {
            setDashboard(null);
            setAppointments([]);
            setRequests([]);
            setInvoices([]);
            setPayments([]);
            return;
          }
        }
        if (dCache?.payload) setDashboard(dCache.payload as CustomerDashboardBundle);
        if (aCache?.payload) {
          const ap = aCache.payload as { appointments: CustomerAppointmentRow[]; requests: CustomerServiceRequestRow[] };
          setAppointments(ap.appointments ?? []);
          setRequests(ap.requests ?? []);
        }
        if (fCache?.payload) {
          const fp = fCache.payload as { invoices: CustomerInvoiceRow[]; payments: CustomerPaymentRow[]; summary: typeof financeSummary };
          setInvoices(fp.invoices ?? []);
          setPayments(fp.payments ?? []);
          if (fp.summary) setFinanceSummary(fp.summary);
        }
      } catch {
        // Leave empty gracefully
      }
      return;
    }

    setStatusLoading(true);
    setDataErr(null);
    let approvedToFetch = isStaff;
    try {
      const statusRes = await authFetch('/api/customer/status');
      if (statusRes.ok) {
        const sData = (await statusRes.json()) as {
          customer: CustomerProfileInfo;
          history: CustomerApprovalHistoryEntry[];
        };
        setStatusProfile(sData.customer);
        setStatusHistory(sData.history ?? []);
        populateEditFields(sData.customer);
        setInfoPhone(sData.customer.phone ?? '');
        setInfoLocation(sData.customer.location ?? '');
        setInfoAltName(sData.customer.altContactName ?? '');
        setInfoAltPhone(sData.customer.altContactPhone ?? '');
        await offlineDb.customerCache.put({
          key: `${cacheKeyPrefix}status`,
          payload: sData,
          cachedAt: new Date().toISOString(),
        }).catch(() => undefined);

        approvedToFetch = isStaff || sData.customer.approvalStatus === 'approved';
      }
    } catch (err) {
      setDataErr(err instanceof Error ? err.message : 'Unable to check your registration status.');
    } finally {
      setStatusLoading(false);
    }

    if (!approvedToFetch) {
      // Strictly clear any stale clinical/financial data when account is not approved
      setDashboard(null);
      setAppointments([]);
      setRequests([]);
      setInvoices([]);
      setPayments([]);
      return;
    }

    setLoadingData(true);
    try {
      const [dashRes, apptRes, finRes] = await Promise.all([
        authFetch('/api/customer/dashboard'),
        authFetch('/api/customer/appointments'),
        authFetch('/api/customer/finance'),
      ]);
      if (dashRes.status === 403 || apptRes.status === 403 || finRes.status === 403) {
        setDashboard(null);
        setAppointments([]);
        setRequests([]);
        setInvoices([]);
        setPayments([]);
        return;
      }
      if (dashRes.ok) {
        const d = (await dashRes.json()) as { dashboard: CustomerDashboardBundle };
        setDashboard(d.dashboard);
        populateEditFields(d.dashboard.customer);
        await offlineDb.customerCache.put({
          key: `${cacheKeyPrefix}dashboard`,
          payload: d.dashboard,
          cachedAt: new Date().toISOString(),
        }).catch(() => undefined);
      }
      if (apptRes.ok) {
        const a = (await apptRes.json()) as { appointments: CustomerAppointmentRow[]; requests: CustomerServiceRequestRow[] };
        setAppointments(a.appointments ?? []);
        setRequests(a.requests ?? []);
        await offlineDb.customerCache.put({
          key: `${cacheKeyPrefix}appointments`,
          payload: a,
          cachedAt: new Date().toISOString(),
        }).catch(() => undefined);
      }
      if (finRes.ok) {
        const f = (await finRes.json()) as {
          invoices: CustomerInvoiceRow[];
          payments: CustomerPaymentRow[];
          summary: typeof financeSummary;
        };
        setInvoices(f.invoices ?? []);
        setPayments(f.payments ?? []);
        setFinanceSummary(f.summary);
        await offlineDb.customerCache.put({
          key: `${cacheKeyPrefix}finance`,
          payload: f,
          cachedAt: new Date().toISOString(),
        }).catch(() => undefined);
      }
    } catch (err) {
      setDataErr(err instanceof Error ? err.message : 'Unable to refresh your account data.');
    } finally {
      setLoadingData(false);
    }
  }, [firebaseUser, isOnline, isStaff, cacheKeyPrefix, loadPendingLocal, populateEditFields]);

  useEffect(() => {
    if (firebaseUser && profile && !completingReg) {
      void loadAll();
    }
  }, [firebaseUser, profile, isOnline, completingReg, loadAll]);

  const handleCachePassport = useCallback(
    async (animalId: number, passport: CustomerAnimalPassportBundle) => {
      if (!cacheKeyPrefix) return;
      await offlineDb.customerCache.put({
        key: `${cacheKeyPrefix}passport:${animalId}`,
        payload: passport,
        cachedAt: new Date().toISOString(),
      }).catch(() => undefined);
    },
    [cacheKeyPrefix],
  );

  const handleReadCachedPassport = useCallback(
    async (animalId: number): Promise<CustomerAnimalPassportBundle | null> => {
      if (!cacheKeyPrefix) return null;
      const hit = await offlineDb.customerCache.get(`${cacheKeyPrefix}passport:${animalId}`).catch(() => undefined);
      return (hit?.payload as CustomerAnimalPassportBundle) ?? null;
    },
    [cacheKeyPrefix],
  );

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthErr(null);
    setAuthNotice(null);
    try {
      const resolvedEmail = resolveAuthEmail(identifier);
      if (authMode === 'reset') {
        if (!identifier.includes('@')) {
          throw new Error('Password reset requires a registered email address. If you signed up with only a phone number, please contact Hope Veterinary Services.');
        }
        await sendPasswordReset(resolvedEmail);
        setAuthNotice(`Password recovery link sent to ${resolvedEmail}.`);
      } else {
        await signInEmail(resolvedEmail, password);
      }
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleOnlineRegistration = async (data: OnlineRegistrationInput) => {
    setCompletingReg(true);
    setAuthErr(null);
    let createdUser: Awaited<ReturnType<typeof registerWithEmail>>['user'] | null = null;
    try {
      const cred = await registerWithEmail(data.authEmail, data.password, data.fullName);
      createdUser = cred.user;
      const token = await cred.user.getIdToken();
      const res = await fetch('/api/customer/register', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          fullName: data.fullName,
          phone: data.phone,
          email: data.email || null,
          location: data.location,
          customerType: data.customerType,
          altContactName: data.altContactName || null,
          altContactPhone: data.altContactPhone || null,
          preferredContactMethod: data.preferredContactMethod,
          privacyAccepted: true,
          termsAccepted: true,
        }),
      });
      const payload = (await res.json()) as { customer?: CustomerProfileInfo; error?: string };
      if (!res.ok) {
        // Avoid leaving an orphaned Firebase Auth account if duplicate/validation fails
        if (createdUser) {
          await createdUser.delete().catch(() => undefined);
          await signOutUser().catch(() => undefined);
        }
        throw new Error(payload.error ?? 'Could not complete registration.');
      }
      if (payload.customer) {
        setStatusProfile(payload.customer);
      }
      await refreshProfile();
      setCompletingReg(false);
    } catch (err) {
      setCompletingReg(false);
      throw err;
    }
  };

  const handleSubmitInfoResponse = async (e: React.FormEvent) => {
    e.preventDefault();
    setInfoBusy(true);
    setDataErr(null);
    setInfoMsg(null);
    try {
      const res = await authFetch('/api/customer/respond-info', {
        method: 'POST',
        body: JSON.stringify({
          response: infoReply.trim(),
          phone: infoPhone.trim() || undefined,
          location: infoLocation.trim() || undefined,
          altContactName: infoAltName.trim() || null,
          altContactPhone: infoAltPhone.trim() || null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to submit your response.');
      setInfoReply('');
      setInfoMsg('Thank you! Your updated details have been sent back to our veterinarian for review.');
      await loadAll();
    } catch (err) {
      setDataErr(err instanceof Error ? err.message : 'Unable to send response.');
    } finally {
      setInfoBusy(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    setDataErr(null);
    try {
      const res = await authFetch('/api/customer/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editName.trim(),
          phone: editPhone.trim(),
          location: editLoc.trim(),
          customerType: editType,
          altContactName: editAltName.trim() || null,
          altContactPhone: editAltPhone.trim() || null,
          preferredContactMethod: editPrefMethod,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to update profile.');
      setProfileNotice('Your details are saved.');
      setShowProfileEdit(false);
      await loadAll();
    } catch (err) {
      setDataErr(err instanceof Error ? err.message : 'Profile update failed.');
    }
  };

  if (loading || completingReg) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <p className="text-sm text-ink-600">
          {completingReg ? 'Creating your account…' : 'Opening your account…'}
        </p>
      </div>
    );
  }

  // Dedicated Customer Login / Self-Registration Screen
  if (!firebaseUser || !profile) {
    return (
      <div className="flex min-h-screen flex-col bg-canvas">
        <header className="border-b border-sage-200 bg-white">
          <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
            <button type="button" onClick={onBackToPublic} className="inline-flex items-center gap-2 text-sm font-medium text-forest-800 hover:underline underline-offset-4">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to website
            </button>
            <span className="font-display text-sm font-bold text-ink-900">{BUSINESS.name}</span>
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center px-4 py-10">
          <div className={`w-full ${authMode === 'register' ? 'max-w-xl' : 'max-w-md'} rounded-2xl border border-sage-200 bg-white p-7 sm:p-8 space-y-5 shadow-sm`}>
            <div className="flex items-center gap-3">
              <img src="/icon.svg" alt={BUSINESS.name} className="h-10 w-10 rounded-lg border border-sage-200 p-1" />
              <div>
                <h1 className="font-display text-xl font-bold text-ink-900">
                  {authMode === 'register'
                    ? 'Create an account'
                    : authMode === 'reset'
                      ? 'Reset your password'
                      : 'Client sign in'}
                </h1>
                <p className="text-xs text-ink-500">
                  {authMode === 'register'
                    ? 'The clinic approves each new account.'
                    : 'Access your animals, passports, visits & invoices'}
                </p>
              </div>
            </div>

            {authMode === 'register' ? (
              <CustomerRegistrationForm
                isOnline={isOnline}
                onSubmitOnline={handleOnlineRegistration}
                onSwitchToLogin={() => {
                  setAuthMode('login');
                  setAuthErr(null);
                  setAuthNotice(null);
                }}
                onNavigate={onNavigate}
                onTriggerSync={async () => {
                  await syncNow();
                }}
              />
            ) : (
              <>
                {(authErr || authContextError) && (
                  <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
                    {authErr || authContextError}
                  </div>
                )}
                {authNotice && (
                  <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900" role="status">
                    {authNotice}
                  </div>
                )}

                <form onSubmit={(e) => void handleLoginSubmit(e)} className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="cu-email">
                      {authMode === 'reset' ? 'Email' : 'Email or phone number'}
                    </Label>
                    <Input
                      id="cu-email"
                      type={authMode === 'reset' ? 'email' : 'text'}
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder={authMode === 'reset' ? 'you@example.com' : 'you@example.com or +256 7XX XXX XXX'}
                    />
                  </div>
                  {authMode !== 'reset' && (
                    <div className="space-y-1">
                      <Label htmlFor="cu-pass">Password</Label>
                      <Input
                        id="cu-pass"
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter password"
                      />
                    </div>
                  )}
                  <Button type="submit" className="w-full" disabled={authBusy}>
                    {authBusy
                      ? 'Please wait…'
                      : authMode === 'reset'
                        ? 'Send reset link'
                        : 'Sign in'}
                  </Button>
                </form>

                {authMode === 'login' && (
                  <div className="border-t border-sage-200 pt-4">
                    <Button type="button" variant="outline" className="w-full" onClick={() => void signIn()}>
                      Continue with Google
                    </Button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-forest-800">
                  {authMode === 'login' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthMode('register');
                          setAuthErr(null);
                        }}
                        className="font-semibold hover:underline underline-offset-4"
                      >
                        Create an account
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAuthMode('reset');
                          setAuthErr(null);
                        }}
                        className="hover:underline underline-offset-4"
                      >
                        Forgot password?
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('login');
                        setAuthErr(null);
                        setAuthNotice(null);
                      }}
                      className="font-medium hover:underline underline-offset-4"
                    >
                      Back to sign in
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  // Strictly gate non-staff accounts until veterinarian approval is verified server-side
  const effectiveStatus = statusProfile?.approvalStatus;
  const isApprovedOrStaff = isStaff || effectiveStatus === 'approved';
  const showApprovalGate = !isStaff && !isApprovedOrStaff;

  const displayEmail = (raw: string | null | undefined) =>
    raw && !isSyntheticPhoneEmail(raw) ? raw : 'Phone-only login';

  if (showApprovalGate) {
    const status = effectiveStatus ?? 'pending_approval';
    return (
      <div className="flex min-h-screen flex-col bg-canvas text-ink-900">
        <header className="sticky top-0 z-30 border-b border-sage-200 bg-white">
          <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <img src="/icon.svg" alt={BUSINESS.name} className="h-9 w-9 rounded-lg border border-sage-200 p-1 shrink-0" />
              <div className="min-w-0">
                <p className="font-display text-sm font-bold text-forest-900 truncate">
                  {BUSINESS.name}
                </p>
                <p className="text-xs text-ink-500 truncate">
                  {statusProfile?.fullName ?? profile.fullName}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                disabled={!isOnline || statusLoading}
                onClick={() => void loadAll()}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${statusLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                Check again
              </Button>
              <button
                type="button"
                onClick={() => void signOutUser()}
                aria-label="Sign out"
                title="Sign Out"
                className="rounded-md p-2 text-ink-600 hover:bg-red-50 hover:text-red-700"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 space-y-6">
          {!isOnline && (
            <div className="rounded-lg border border-gold-300 bg-gold-50 px-4 py-3 text-xs text-ink-800 inline-flex w-full items-center gap-2">
              <WifiOff className="h-4 w-4 text-gold-700 shrink-0" aria-hidden="true" />
              You are offline. Showing your last checked registration status. Reconnect to refresh.
            </div>
          )}

          {dataErr && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {dataErr}
            </div>
          )}
          {profileNotice && (
            <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900">
              {profileNotice}
            </div>
          )}
          {infoMsg && (
            <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">
              {infoMsg}
            </div>
          )}

          {statusLoading && !statusProfile ? (
            <div className="rounded-2xl border border-sage-200 bg-white p-10 text-center text-sm text-ink-600">
              Checking your account approval status…
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-sage-200 bg-white p-6 sm:p-8 space-y-4">
                <div className="flex flex-wrap items-start gap-3">
                  {status === 'rejected' ? (
                    <XCircle className="h-7 w-7 text-red-700 shrink-0" aria-hidden="true" />
                  ) : status === 'suspended' ? (
                    <Ban className="h-7 w-7 text-red-700 shrink-0" aria-hidden="true" />
                  ) : status === 'needs_info' ? (
                    <HelpCircle className="h-7 w-7 text-amber-700 shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="h-7 w-7 text-gold-700 shrink-0" aria-hidden="true" />
                  )}
                  <div className="space-y-1 flex-1 min-w-0">
                    <p className="text-sm font-semibold text-gold-800">
                      {status === 'pending_approval' && 'Waiting for approval'}
                      {status === 'needs_info' && 'More information needed'}
                      {status === 'rejected' && 'Not approved'}
                      {status === 'suspended' && 'Suspended'}
                    </p>
                    <h1 className="font-display text-2xl font-bold text-ink-900">
                      {status === 'pending_approval' && 'The clinic is checking your account'}
                      {status === 'needs_info' && 'Please provide a few more details'}
                      {status === 'rejected' && 'Your registration was not approved'}
                      {status === 'suspended' && 'Your account is suspended'}
                    </h1>
                    <p className="text-sm leading-relaxed text-ink-600">
                      {status === 'pending_approval' &&
                        'We check each new account to keep animal records private. You can use your account as soon as it is approved. If you are in a hurry, call us.'}
                      {status === 'needs_info' &&
                        'Read the message below and send your answer.'}
                      {status === 'rejected' &&
                        'Read the reason below. Call us if you think this is a mistake.'}
                      {status === 'suspended' &&
                        'You cannot see your records or book visits for now. Call the clinic to sort this out.'}
                    </p>
                  </div>
                </div>

                {statusProfile?.decisionReason && (
                  <div className="rounded-lg border border-gold-300 bg-gold-50 p-4 text-xs text-ink-900">
                    <p className="font-semibold text-gold-900">Message from the clinic</p>
                    <p className="mt-1 whitespace-pre-wrap">{statusProfile.decisionReason}</p>
                  </div>
                )}

                {status === 'needs_info' && (
                  <form onSubmit={(e) => void handleSubmitInfoResponse(e)} className="rounded-lg border border-sage-200 bg-sage-50/60 p-4 space-y-3">
                    <h2 className="font-display text-sm font-bold text-ink-900">Send Requested Information</h2>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="info-phone">Phone Number</Label>
                        <Input id="info-phone" value={infoPhone} onChange={(e) => setInfoPhone(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="info-location">Address / Landmark</Label>
                        <Input id="info-location" value={infoLocation} onChange={(e) => setInfoLocation(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="info-alt-name">Alternative Contact Name</Label>
                        <Input id="info-alt-name" value={infoAltName} onChange={(e) => setInfoAltName(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="info-alt-phone">Alternative Contact Number</Label>
                        <Input id="info-alt-phone" value={infoAltPhone} onChange={(e) => setInfoAltPhone(e.target.value)} />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label htmlFor="info-reply">Your Response *</Label>
                        <Textarea
                          id="info-reply"
                          required
                          minLength={5}
                          rows={3}
                          value={infoReply}
                          onChange={(e) => setInfoReply(e.target.value)}
                          placeholder="Share the requested details to complete verification…"
                        />
                      </div>
                    </div>
                    <Button type="submit" size="sm" disabled={!isOnline || infoBusy}>
                      {infoBusy ? 'Submitting…' : 'Submit Details for Review'}
                    </Button>
                  </form>
                )}

                {status === 'pending_approval' && !statusProfile?.phone && (
                  <form onSubmit={(e) => void handleSaveProfile(e)} className="space-y-4 rounded-lg bg-sage-100 p-4 sm:p-5">
                    <div>
                      <h2 className="font-display text-lg font-semibold text-ink-900">Add your contact details</h2>
                      <p className="mt-1 text-sm text-ink-700">The clinic needs these before it can approve your account.</p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="pd-name">Full name</Label>
                        <Input id="pd-name" autoComplete="name" required minLength={2} value={editName} onChange={(e) => setEditName(e.target.value)} />
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="pd-phone">Phone number</Label>
                        <Input id="pd-phone" type="tel" autoComplete="tel" required minLength={7} value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
                      </div>
                      <div className="space-y-1.5 sm:col-span-2">
                        <Label htmlFor="pd-loc">Where you live or farm</Label>
                        <Input id="pd-loc" required minLength={2} value={editLoc} onChange={(e) => setEditLoc(e.target.value)} placeholder="Area and a nearby landmark" />
                      </div>
                    </div>
                    <Button type="submit" disabled={!isOnline}>Save my details</Button>
                  </form>
                )}

                {/* Submitted Profile Summary */}
                <div className="grid gap-3 rounded-lg border border-sage-100 bg-sage-50/40 p-4 text-xs sm:grid-cols-2">
                  <div>
                    <p className="text-ink-400 font-semibold uppercase tracking-wide text-xs">Name</p>
                    <p className="mt-0.5 font-medium text-ink-900">{statusProfile?.fullName || profile.fullName}</p>
                  </div>
                  <div>
                    <p className="text-ink-400 font-semibold uppercase tracking-wide text-xs">Phone</p>
                    <p className="mt-0.5 font-mono text-ink-900">{statusProfile?.phone || 'Not provided'}</p>
                  </div>
                  <div>
                    <p className="text-ink-400 font-semibold uppercase tracking-wide text-xs">Email</p>
                    <p className="mt-0.5 text-ink-900">{displayEmail(statusProfile?.email ?? profile.email)}</p>
                  </div>
                  <div>
                    <p className="text-ink-400 font-semibold uppercase tracking-wide text-xs">Location</p>
                    <p className="mt-0.5 text-ink-900">{statusProfile?.location || 'Not provided'}</p>
                  </div>
                  <div>
                    <p className="text-ink-400 font-semibold uppercase tracking-wide text-xs">Preferred Contact</p>
                    <p className="mt-0.5 capitalize text-ink-900">{statusProfile?.preferredContactMethod || 'phone'}</p>
                  </div>
                  <div>
                    <p className="text-ink-400 font-semibold uppercase tracking-wide text-xs">Submitted</p>
                    <p className="mt-0.5 font-mono text-ink-700">{formatDateTime(statusProfile?.createdAt)}</p>
                  </div>
                </div>

                {/* Protected Access Notice */}
                <div className="flex items-start gap-2.5 rounded-lg border border-sage-200 bg-white px-4 py-3 text-xs text-ink-600">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest-800" aria-hidden="true" />
                  <span>
                    Your animals’ records, visits and bills open here once you are approved.
                  </span>
                </div>

                {/* What to do next / direct clinic contacts */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sage-100 pt-4 text-xs">
                  <div className="space-y-0.5">
                    <p className="font-semibold text-ink-900">Is an animal ill now? Call us. You do not need an account.</p>
                    <p className="text-ink-500">{BUSINESS.location}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={BUSINESS.phones[0].href}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-forest-800 px-3 font-semibold text-white hover:bg-forest-900"
                    >
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      {BUSINESS.phones[0].display}
                    </a>
                    <a
                      href={BUSINESS.phones[0].whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-sage-300 bg-white px-3 font-semibold text-forest-900 hover:bg-sage-50"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      WhatsApp
                    </a>
                    <Button type="button" variant="outline" size="sm" className="h-8" onClick={onBackToPublic}>
                      Back to website
                    </Button>
                  </div>
                </div>
              </div>

              {statusHistory.length > 0 && (
                <div className="rounded-xl border border-sage-200 bg-white p-5 space-y-3">
                  <h2 className="font-display text-sm font-bold text-ink-900">History</h2>
                  <ol className="space-y-2.5 border-l-2 border-sage-200 pl-4">
                    {statusHistory.map((h) => (
                      <li key={h.id} className="relative text-xs">
                        <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-forest-700" />
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-semibold text-ink-900 capitalize">{h.action.replace(/_/g, ' ')}</span>
                          <span className="font-mono text-xs text-ink-400">{formatDateTime(h.createdAt)}</span>
                        </div>
                        {h.reason && <p className="mt-0.5 text-ink-600">{h.reason}</p>}
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    );
  }

  const cust = dashboard?.customer ?? statusProfile ?? EMPTY_PROFILE;
  const notifications = dashboard?.notifications ?? [];
  const nextVisit = appointments
    .filter((a) => ['pending', 'confirmed', 'rescheduled', 'approved'].includes(a.status) && a.appointmentDate >= clinicToday())
    .sort((a, b) => `${a.appointmentDate}${a.appointmentTime}`.localeCompare(`${b.appointmentDate}${b.appointmentTime}`))[0];
  const totalPendingLocal = pendingAnimals.length + pendingAppointments.length + pendingRequests.length + pendingFeedbackCount;

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink-900 pb-20 lg:pb-0">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-sage-200 bg-white print:hidden">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/icon.svg" alt={BUSINESS.name} className="h-9 w-9 rounded-lg border border-sage-200 p-1 shrink-0" />
            <div className="min-w-0">
              <p className="font-display text-sm font-bold text-forest-900 truncate">{BUSINESS.shortName}</p>
              <p className="text-xs text-ink-500 truncate inline-flex items-center gap-1">
                {cust.fullName}
                {cust.approvalStatus === 'approved' && !isStaff && (
                  <CheckCircle2 className="h-3 w-3 text-forest-700 shrink-0" aria-label="Approved account" />
                )}
              </p>
            </div>
          </div>

          <nav className="hidden items-center gap-1 lg:flex" aria-label="Client account">
            {TABS.filter((item) => item.id !== 'notifications').map((item) => (
              <Link
                key={item.id}
                to={tabPath(item.id)}
                aria-current={tab === item.id ? 'page' : undefined}
                className="inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm font-medium text-ink-700 transition-colors hover:bg-sage-100 aria-[current=page]:bg-forest-800 aria-[current=page]:text-white"
              >
                <item.icon className="h-4 w-4" aria-hidden="true" />
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium ${
                syncStateLabel === 'offline'
                  ? 'border-gold-300 bg-gold-50 text-gold-800'
                  : syncStateLabel === 'failed'
                    ? 'border-red-200 bg-red-50 text-red-700'
                    : syncStateLabel === 'complete'
                      ? 'border-sage-200 bg-sage-50 text-forest-800'
                      : 'border-sage-200 bg-white text-ink-600'
              }`}
            >
              {syncStateLabel === 'offline' ? (
                <WifiOff className="h-3.5 w-3.5 text-gold-700" aria-hidden="true" />
              ) : syncStateLabel === 'syncing' ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-forest-800" aria-hidden="true" />
              ) : (
                <Wifi className={`h-3.5 w-3.5 ${syncStateLabel === 'failed' ? 'text-red-700' : 'text-forest-700'}`} aria-hidden="true" />
              )}
              {syncStateLabel === 'offline'
                ? pendingCount > 0 ? `Offline · ${pendingCount} waiting` : 'Offline'
                : syncStateLabel === 'syncing'
                  ? 'Synchronising…'
                  : syncStateLabel === 'failed'
                    ? `Sync failed (${failedCount + conflictCount})`
                    : syncStateLabel === 'pending'
                      ? `Waiting (${pendingCount})`
                      : syncStateLabel === 'complete'
                        ? 'Synced'
                        : 'Online'}
            </span>
            <Link
              to={tabPath('notifications')}
              aria-label={notifications.length ? `Alerts, ${notifications.length}` : 'Alerts'}
              className="relative inline-flex h-10 w-10 items-center justify-center rounded-md text-ink-700 hover:bg-sage-100"
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
              {notifications.length > 0 && (
                <span className="absolute right-0.5 top-0.5 min-w-[18px] rounded-full bg-gold-700 px-1 text-center text-[11px] font-semibold leading-[18px] text-white">
                  {notifications.length > 9 ? '9+' : notifications.length}
                </span>
              )}
            </Link>
            <button
              type="button"
              onClick={() => void signOutUser()}
              aria-label="Sign out"
              title="Sign Out"
              className="rounded-md p-2 text-ink-600 hover:bg-red-50 hover:text-red-700"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 space-y-6">
        {isStaff && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sage-300 bg-sage-100 px-4 py-2.5 text-xs text-forest-900 print:hidden">
            <span>You are looking at your own client account.</span>
            <button type="button" onClick={onGoToStaffPortal} className="font-semibold underline underline-offset-4">
              Go to the staff portal
            </button>
          </div>
        )}

        {(!isOnline || totalPendingLocal > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gold-300 bg-gold-50 px-4 py-2.5 text-xs text-ink-800 print:hidden">
            <span className="inline-flex items-center gap-2">
              <WifiOff className="h-4 w-4 text-gold-700 shrink-0" />
              {!isOnline
                ? `You are offline. These records were saved earlier${dashboard?.syncedAt ? ` (${new Date(dashboard.syncedAt).toLocaleString()})` : ''}. The clinic has not received anything you add until you reconnect.`
                : `The clinic has not received ${totalPendingLocal} of your requests yet.`}
            </span>
            {isOnline && totalPendingLocal > 0 && (
              <Button type="button" size="sm" className="h-7 text-xs" onClick={() => void syncNow().then(() => loadAll())}>
                Send now
              </Button>
            )}
          </div>
        )}

        {loadingData && !dashboard && (
          <p role="status" className="text-base text-ink-600">Loading your records…</p>
        )}
        {dataErr && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 print:hidden">{dataErr}</div>}
        {profileNotice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900 print:hidden">{profileNotice}</div>}

        {tab === 'dashboard' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
                  Hello, {cust.fullName.split(' ')[0]}
                </h1>
                {nextVisit ? (
                  <p className="mt-1 text-base text-ink-700">
                    Next visit: {nextVisit.appointmentDate} at {nextVisit.appointmentTime}, {nextVisit.animalName}
                    {nextVisit.status === 'pending' && ' (waiting for the clinic to confirm)'}
                  </p>
                ) : (
                  <p className="mt-1 text-base text-ink-700">You have no visits booked.</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => { setPreselectedAnimal(null); setTab('appointments'); }}>
                  <Calendar className="h-4 w-4" aria-hidden="true" />
                  Book a visit
                </Button>
                <Button type="button" variant="outline" onClick={() => setShowProfileEdit(true)} disabled={!isOnline}>
                  <UserCircle className="h-4 w-4" aria-hidden="true" />
                  My details
                </Button>
              </div>
            </div>

            {showWelcome && (
              <section aria-label="Getting started" className="rounded-lg bg-sage-100 p-5">
                <h2 className="font-display text-base font-semibold text-ink-900">Getting started</h2>
                <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm leading-relaxed text-ink-800">
                  <li>Add your animals under Animals.</li>
                  <li>Book a visit. It is confirmed only when the clinic accepts it.</li>
                  <li>After each visit, find treatments and due dates in the animal’s record.</li>
                </ol>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-3"
                  onClick={() => {
                    setShowWelcome(false);
                    try {
                      localStorage.setItem(WELCOME_KEY, '1');
                    } catch {
                      // Private browsing: it will show again next time.
                    }
                  }}
                >
                  Got it
                </Button>
              </section>
            )}

            <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-sage-200 bg-sage-200 lg:grid-cols-4">
              {(
                [
                  ['animals', 'Animals', dashboard?.summary.registeredAnimals ?? 0],
                  ['appointments', 'Upcoming visits', dashboard?.summary.upcomingAppointments ?? 0],
                  ['animals', 'Vaccinations due', dashboard?.summary.vaccinationsDue ?? 0],
                  ['finance', 'You owe', formatUgx(dashboard?.summary.outstandingBalanceUgx ?? 0)],
                ] as const
              ).map(([target, label, value]) => (
                <Link key={label} to={tabPath(target)} className="bg-white p-4 transition-colors hover:bg-sage-50 sm:p-5">
                  <dt className="text-sm text-ink-600">{label}</dt>
                  <dd className="mt-1 font-display text-xl font-bold tabular-nums text-ink-900 sm:text-2xl">{value}</dd>
                </Link>
              ))}
            </dl>

            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-xl border border-sage-200 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-ink-900 inline-flex items-center gap-1.5">
                    <Syringe className="h-4 w-4 text-forest-800" />
                    Reminders
                  </h2>
                  <button type="button" onClick={() => setTab('animals')} className="text-xs font-medium text-forest-800 hover:underline">View animals</button>
                </div>
                {notifications.length === 0 ? (
                  <p className="text-xs text-ink-500 py-4">Nothing is due.</p>
                ) : (
                  <ul className="divide-y divide-sage-100 text-xs">
                    {notifications.slice(0, 5).map((n) => (
                      <li key={n.id} className="py-2.5">
                        <p className={`font-semibold ${n.severity === 'urgent' ? 'text-red-700' : 'text-ink-900'}`}>{n.title}</p>
                        <p className="text-ink-600">{n.description}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="rounded-xl border border-sage-200 bg-white p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-bold text-ink-900">Recent visits</h2>
                  <button type="button" onClick={() => setTab('animals')} className="text-xs font-medium text-forest-800 hover:underline">All records</button>
                </div>
                {(dashboard?.recentConsultations ?? []).length === 0 ? (
                  <p className="text-xs text-ink-500 py-4">Your visit notes appear here after the vet signs them.</p>
                ) : (
                  <ul className="divide-y divide-sage-100 text-xs">
                    {(dashboard?.recentConsultations ?? []).slice(0, 5).map((c) => (
                      <li key={c.id} className="py-2.5">
                        <div className="flex justify-between gap-2">
                          <span className="font-semibold text-ink-900">{c.animalName} · {c.presentingComplaint}</span>
                          <span className="font-mono text-ink-500 shrink-0">{c.visitDate}</span>
                        </div>
                        {c.diagnosis && <p className="text-ink-600">Diagnosis: {c.diagnosis}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>

            <section className="rounded-xl border border-sage-200 bg-white p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold text-ink-900 inline-flex items-center gap-1.5">
                  <Pill className="h-4 w-4 text-forest-800" aria-hidden="true" />
                  Medicines to give
                </h2>
                <button
                  type="button"
                  onClick={() => setTab('animals')}
                  className="text-xs font-medium text-forest-800 hover:underline whitespace-nowrap"
                >
                  Animal records
                </button>
              </div>
              {(dashboard?.activePrescriptions ?? []).length === 0 ? (
                <p className="text-xs text-ink-500 py-4">
                  No active prescriptions.
                </p>
              ) : (
                <ul className="grid gap-3 sm:grid-cols-2 text-xs">
                  {(dashboard?.activePrescriptions ?? []).slice(0, 6).map((rx) => (
                    <li key={rx.id} className="rounded-lg border border-sage-100 bg-sage-50/50 p-3.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink-900 truncate">
                          {rx.medicationName}{rx.strength ? ` (${rx.strength})` : ''}
                        </span>
                        <span className="rounded bg-sage-100 px-2 py-0.5 text-xs font-semibold capitalize text-forest-900 shrink-0">
                          {rx.status}
                        </span>
                      </div>
                      <p className="text-xs text-forest-900 font-medium">
                        {rx.animalName || 'Patient'} · {rx.dosage}{rx.route ? ` (${rx.route})` : ''} · {rx.frequency} for {rx.duration}
                      </p>
                      {rx.withdrawalPeriod && (
                        <p className="text-xs font-medium text-gold-700">
                          Withdrawal period: {rx.withdrawalPeriod}
                        </p>
                      )}
                      {rx.instructions && (
                        <p className="text-xs text-ink-600">{rx.instructions}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="flex flex-col gap-4 rounded-xl bg-forest-900 p-5 text-white sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-lg font-semibold">Need help now?</h2>
                <p className="text-sm text-sage-100">Call the clinic. Use the request form if you cannot get through.</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <a href={BUSINESS.phones[0].href} className={buttonVariants({ className: 'bg-white tabular-nums text-forest-900 hover:bg-sage-100' })}>
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  {BUSINESS.phones[0].display}
                </a>
                <Link to="/on-call" className={buttonVariants({ className: 'border border-sage-300/50 bg-transparent hover:bg-forest-800' })}>
                  Send a request
                </Link>
              </div>
            </div>
            <p className="text-sm text-ink-600">
              <Link to={tabPath('feedback')} className="font-medium text-forest-800 underline decoration-forest-200 underline-offset-4 hover:decoration-forest-700">
                Tell us how your last visit went
              </Link>
            </p>
          </div>
        )}

        {tab === 'animals' && (
          <CustomerAnimalsView
            animals={dashboard?.animals ?? []}
            pendingAnimals={pendingAnimals}
            isOnline={isOnline}
            onRefresh={loadAll}
            onOpenBookForAnimal={(a) => { setPreselectedAnimal(a); setTab('appointments'); }}
            cachePassport={handleCachePassport}
            readCachedPassport={handleReadCachedPassport}
          />
        )}

        {tab === 'appointments' && (
          <CustomerAppointmentsView
            profile={cust}
            animals={dashboard?.animals ?? []}
            appointments={appointments}
            requests={requests}
            pendingAppointments={pendingAppointments}
            pendingRequests={pendingRequests}
            preselectedAnimal={preselectedAnimal}
            isOnline={isOnline}
            onRefresh={loadAll}
          />
        )}

        {tab === 'shop' && (
          <CustomerShopView profile={cust} isOnline={isOnline} onEnquirySubmitted={loadAll} />
        )}

        {tab === 'finance' && (
          <CustomerFinanceView
            customer={cust}
            invoices={invoices}
            payments={payments}
            summary={financeSummary}
          />
        )}

        {tab === 'feedback' && (
          <CustomerFeedbackView isOnline={isOnline} onSubmitted={() => void loadAll()} />
        )}

        {tab === 'notifications' && (
          <NotificationCenter
            mode="customer"
            onNavigate={(mod) => {
              if (
                mod === 'dashboard' ||
                mod === 'animals' ||
                mod === 'appointments' ||
                mod === 'shop' ||
                mod === 'finance' ||
                mod === 'feedback' ||
                mod === 'notifications'
              ) {
                setTab(mod);
              }
            }}
          />
        )}
      </main>

      <nav
        aria-label="Client account"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-sage-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
      >
        {TABS.slice(0, 5).map((item) => (
          <Link
            key={item.id}
            to={tabPath(item.id)}
            aria-current={tab === item.id ? 'page' : undefined}
            className="flex min-h-14 flex-col items-center justify-center gap-1 text-xs font-medium text-ink-600 aria-[current=page]:text-forest-800 aria-[current=page]:shadow-[inset_0_2px_0_var(--color-forest-800)]"
          >
            <item.icon className="h-5 w-5" aria-hidden="true" />
            {item.label}
          </Link>
        ))}
      </nav>

      {/* Edit Profile Modal */}
      {showProfileEdit && (
        <Overlay className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void handleSaveProfile(e)} className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-ink-900">My details</h3>
              <button type="button" onClick={() => setShowProfileEdit(false)} aria-label="Close"><X className="h-4 w-4 text-ink-500" /></button>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cp-name">Full Name</Label>
              <Input id="cp-name" required value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cp-phone">Phone Number</Label>
              <Input id="cp-phone" required value={editPhone} onChange={(e) => setEditPhone(e.target.value)} placeholder="+256…" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cp-loc">Location / Area</Label>
              <Input id="cp-loc" value={editLoc} onChange={(e) => setEditLoc(e.target.value)} placeholder="e.g. Abaita Ababiri, Entebbe" />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="cp-type">Account Type</Label>
                <Select id="cp-type" value={editType} onChange={(e) => setEditType(e.target.value as typeof editType)}>
                  <option value="individual">Pet Owner / Individual</option>
                  <option value="farm">Farm / Livestock Owner</option>
                  <option value="commercial">Commercial Operation</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="cp-pref">Preferred Contact</Label>
                <Select id="cp-pref" value={editPrefMethod} onChange={(e) => setEditPrefMethod(e.target.value as typeof editPrefMethod)}>
                  <option value="phone">Phone Call</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="sms">SMS</option>
                  <option value="email">Email</option>
                </Select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="cp-alt-name">Alternative Contact Name</Label>
                <Input id="cp-alt-name" value={editAltName} onChange={(e) => setEditAltName(e.target.value)} placeholder="Optional" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="cp-alt-phone">Alternative Contact Phone</Label>
                <Input id="cp-alt-phone" value={editAltPhone} onChange={(e) => setEditAltPhone(e.target.value)} placeholder="Optional +256…" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setShowProfileEdit(false)}>Cancel</Button>
              <Button type="submit">Save</Button>
            </div>
          </form>
        </Overlay>
      )}

      {isLocked && (
        <SessionLockOverlay
          userEmail={profile.email}
          userName={profile.fullName}
          isOnline={isOnline}
          sessionExpired={sessionExpired}
          onUnlock={unlockNow}
          onSignOut={signOutUser}
        />
      )}
    </div>
  );
}
