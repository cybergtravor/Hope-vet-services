/**
 * @fileoverview Authenticated Staff & Operations Portal shell (`/portal`).
 *
 * Handles staff sign-in, session locking (`SessionLockOverlay`), permission-gated
 * sidebar navigation across clinic, pharmacy, POS, finance, CMS, staff/RBAC, farms,
 * and offline sync modules, plus live notification counts.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Bell,
  BellRing,
  Boxes,
  Calendar,
  ChevronDown,
  ChevronRight,
  CreditCard,
  FileText,
  FlaskConical,
  HeartPulse,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MessageSquareQuote,
  PanelLeftClose,
  PanelLeftOpen,
  PawPrint,
  Pill,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Stethoscope,
  Syringe,
  Tractor,
  Truck,
  UserCheck,
  UserCircle,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { useSyncStatus } from '@/src/hooks/useSyncStatus.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import type { PortalNotification } from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label } from '@/src/components/ui/fields.tsx';
import { PWAInstallButton } from '@/src/components/shared/PWAInstallButton.tsx';
import { CmsManager } from './CmsManager.tsx';
import { AppointmentsManager } from './AppointmentsManager.tsx';
import { DashboardHome } from './DashboardHome.tsx';
import { EmployeesRbacManager } from './EmployeesRbacManager.tsx';
import {
  CustomersModule,
  SettingsModule,
} from './OperationalModules.tsx';
import { FarmVisitsManager } from './FarmVisitsManager.tsx';
import { CustomerApprovalsManager } from './CustomerApprovalsManager.tsx';
import { OfflineSyncCenter } from './OfflineSyncCenter.tsx';
import { NotificationCenter } from '@/src/components/notifications/NotificationCenter.tsx';
import { SessionLockOverlay } from '@/src/components/shared/SessionLockOverlay.tsx';
import { FinanceHub } from './FinanceHub.tsx';
import {
  FinanceExpensesManager,
  FinancialReportsView,
} from './ExpensesCashReports.tsx';
import { PatientsClinicManager } from './PatientsClinicManager.tsx';
import {
  ClinicLaboratoryManager,
  ConsultationsManager,
  PrescriptionsManager,
  SurgeryHospitalisationManager,
  VaccinationsDewormingManager,
} from './ClinicalWorkflows.tsx';
import { PosTerminal } from './PosTerminal.tsx';
import { PharmacyCatalogBatches } from './PharmacyCatalogBatches.tsx';
import {
  InventoryLedgerManager,
  PharmacyReportsView,
  SuppliersPurchasesManager,
} from './InventorySuppliersReports.tsx';
import { AnalyticsHub } from './AnalyticsHub.tsx';
import { FollowUpsRemindersPanel } from './FollowUpsRemindersPanel.tsx';
import { FeedbackManager } from './FeedbackManager.tsx';

export type PortalModuleId =
  | 'dashboard'
  | 'appointments'
  | 'patients'
  | 'customers'
  | 'customer_approvals'
  | 'consultations'
  | 'prescriptions'
  | 'vaccinations'
  | 'laboratory'
  | 'surgery'
  | 'pharmacy'
  | 'shop'
  | 'pos'
  | 'inventory'
  | 'suppliers'
  | 'purchases'
  | 'farms'
  | 'finance'
  | 'expenses'
  | 'employees'
  | 'reports'
  | 'followups'
  | 'feedback'
  | 'cms'
  | 'settings'
  | 'sync'
  | 'notifications'
  | 'customer_portal';

interface NavGroup {
  id: string;
  label: string;
  items: Array<{
    id: PortalModuleId;
    label: string;
    icon: typeof LayoutDashboard;
    permission?: string | string[];
    staffOnly?: boolean;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, permission: 'dashboard.view', staffOnly: true },
      { id: 'notifications', label: 'Notifications', icon: Bell, permission: 'dashboard.view', staffOnly: true },
      { id: 'customer_approvals', label: 'Customer Approvals', icon: UserCheck, permission: 'customers.approve', staffOnly: true },
      { id: 'appointments', label: 'Appointments', icon: Calendar, permission: 'appointments.view', staffOnly: true },
      { id: 'feedback', label: 'Customer Feedback', icon: MessageSquareQuote, permission: ['dashboard.view', 'reports.view', 'customers.view', 'cms.view'], staffOnly: true },
    ],
  },
  {
    id: 'clinical',
    label: 'Clinical Care',
    items: [
      { id: 'patients', label: 'Animal Patients', icon: PawPrint, permission: 'patients.view', staffOnly: true },
      { id: 'customers', label: 'Customers', icon: Users, permission: 'customers.view', staffOnly: true },
      { id: 'consultations', label: 'Consultations', icon: Stethoscope, permission: 'consultations.view', staffOnly: true },
      { id: 'prescriptions', label: 'Prescriptions', icon: FileText, permission: 'prescriptions.view', staffOnly: true },
      { id: 'vaccinations', label: 'Vaccinations', icon: Syringe, permission: 'vaccinations.view', staffOnly: true },
      { id: 'followups', label: 'Reminders & Follow-ups', icon: BellRing, permission: ['patients.view', 'vaccinations.view', 'appointments.view'], staffOnly: true },
      { id: 'laboratory', label: 'Laboratory', icon: FlaskConical, permission: 'laboratory.view', staffOnly: true },
      { id: 'surgery', label: 'Surgery & Inpatient', icon: HeartPulse, permission: 'consultations.view', staffOnly: true },
    ],
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy & Shop',
    items: [
      { id: 'pharmacy', label: 'Pharmacy', icon: Pill, permission: 'pharmacy.view', staffOnly: true },
      { id: 'shop', label: 'Veterinary Shop', icon: ShoppingBag, permission: 'shop.view', staffOnly: true },
      { id: 'pos', label: 'POS', icon: CreditCard, permission: 'pos.view', staffOnly: true },
    ],
  },
  {
    id: 'operations',
    label: 'Operations & Farms',
    items: [
      { id: 'inventory', label: 'Inventory', icon: Boxes, permission: 'inventory.view', staffOnly: true },
      { id: 'suppliers', label: 'Suppliers', icon: Truck, permission: 'suppliers.view', staffOnly: true },
      { id: 'purchases', label: 'Purchases', icon: ShoppingCart, permission: 'purchases.view', staffOnly: true },
      { id: 'farms', label: 'Farm Management', icon: Tractor, permission: 'farms.view', staffOnly: true },
    ],
  },
  {
    id: 'finance',
    label: 'Finance',
    items: [
      { id: 'finance', label: 'Finance', icon: Wallet, permission: 'finance.view', staffOnly: true },
      { id: 'expenses', label: 'Expenses', icon: Receipt, permission: 'expenses.view', staffOnly: true },
      { id: 'reports', label: 'Reports', icon: BarChart3, permission: 'reports.view', staffOnly: true },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    items: [
      { id: 'employees', label: 'Employees', icon: Users, permission: ['employees.view', 'roles.manage'], staffOnly: true },
      { id: 'cms', label: 'Website CMS', icon: FileText, permission: 'cms.view', staffOnly: true },
      { id: 'settings', label: 'Settings', icon: Settings },
      { id: 'sync', label: 'Offline Sync', icon: RefreshCw },
    ],
  },
];

interface SearchResultItem {
  module: string;
  title: string;
  subtitle: string;
  id: string;
}

export function PortalShell({ onBackToPublic }: { onBackToPublic: () => void }) {
  const {
    firebaseUser,
    profile,
    loading,
    error,
    signIn,
    signInEmail,
    sendPasswordReset,
    isLocked,
    sessionExpired,
    lockNow,
    unlockNow,
    signOutUser,
    isStaff,
    hasPermission,
  } = useAuth();
  const {
    isOnline,
    isSyncing,
    pendingCount,
    failedCount,
    conflictCount,
    syncStateLabel,
    syncNow,
  } = useSyncStatus();

  const [activeModule, setActiveModule] = useState<PortalModuleId>('dashboard');
  const [reportsTab, setReportsTab] = useState<'financial' | 'pharmacy' | 'analytics'>('financial');
  const [apptInitialSubTab, setApptInitialSubTab] = useState<'appointments' | 'on_call' | 'messages' | undefined>(undefined);
  const [patientInitialAnimalId, setPatientInitialAnimalId] = useState<number | null>(null);
  const [preselectedAnimalId, setPreselectedAnimalId] = useState<number | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    overview: true,
    clinical: true,
    pharmacy: true,
    operations: true,
    finance: true,
    admin: true,
  });

  // Login form state
  const [loginMode, setLoginMode] = useState<'login' | 'reset'>('login');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authErr, setAuthErr] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Top bar widgets
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultItem[]>([]);
  const [showSearchDrop, setShowSearchDrop] = useState(false);
  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [notifCount, setNotifCount] = useState(0);
  const [showNotifs, setShowNotifs] = useState(false);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(0);

  const loadNotifications = useCallback(async () => {
    if (!firebaseUser || !isStaff || !isOnline || !hasPermission('dashboard.view')) return;
    try {
      const reqs: Array<Promise<Response>> = [
        authFetch('/api/notifications/summary'),
      ];
      if (hasPermission('customers.approve')) {
        reqs.push(authFetch('/api/vet/customer-approvals-pending-count'));
      }
      const [notifRes, approvalRes] = await Promise.all(reqs);
      if (notifRes.ok) {
        const d = (await notifRes.json()) as {
          unreadCount: number;
          items: Array<{
            id: number;
            severity: 'info' | 'warning' | 'urgent';
            title: string;
            previewText: string;
            actionModule?: string | null;
            isRead: boolean;
          }>;
        };
        setNotifications(
          (d.items ?? []).map((n) => ({
            id: String(n.id),
            severity: n.severity,
            title: n.title,
            description: n.previewText,
            module: n.actionModule || 'notifications',
            count: n.isRead ? 0 : 1,
          })),
        );
        setNotifCount(Number(d.unreadCount ?? 0));
      }
      if (approvalRes?.ok) {
        const a = (await approvalRes.json()) as { pendingCount?: number };
        setPendingApprovalsCount(Number(a.pendingCount ?? 0));
      }
    } catch {
      // Quietly ignore offline notification refresh failures
    }
  }, [firebaseUser, isStaff, isOnline, hasPermission]);

  useEffect(() => {
    if (profile && !isStaff) {
      setActiveModule('customer_portal');
    } else if (profile && isStaff) {
      const allowedIds = NAV_GROUPS.flatMap((g) => g.items)
        .filter((item) => {
          if (item.staffOnly && !isStaff) return false;
          if (item.permission && !hasPermission(item.permission)) return false;
          return true;
        })
        .map((item) => item.id);
      if (allowedIds.length > 0 && !allowedIds.includes(activeModule)) {
        setActiveModule(allowedIds[0]);
      }
      void loadNotifications();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, isStaff]);

  useEffect(() => {
    if (!isStaff || !isOnline || searchQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      authFetch(`/api/dashboard/search?q=${encodeURIComponent(searchQuery.trim())}`)
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((d: { results: SearchResultItem[] }) => setSearchResults(d.results ?? []))
        .catch(() => setSearchResults([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchQuery, isStaff, isOnline]);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthErr(null);
    setAuthNotice(null);
    try {
      if (loginMode === 'reset') {
        await sendPasswordReset(loginEmail.trim());
        setAuthNotice(`Password recovery link sent to ${loginEmail.trim()}. Check your inbox.`);
      } else {
        await signInEmail(loginEmail.trim(), loginPass);
      }
    } catch (err) {
      setAuthErr(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
        <p className="text-sm text-ink-600">Loading Hope Veterinary Services portal…</p>
      </div>
    );
  }

  if (!firebaseUser || !profile) {
    return (
      <div className="flex min-h-screen flex-col bg-canvas">
        <header className="border-b border-sage-200 bg-white">
          <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
            <button
              type="button"
              onClick={onBackToPublic}
              className="inline-flex items-center gap-2 text-sm font-medium text-forest-800 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to Website
            </button>
            <span className="font-display text-sm font-semibold text-ink-900 whitespace-nowrap shrink-0">
              {BUSINESS.name}
            </span>
          </div>
        </header>

        <main className="flex flex-1 items-center justify-center px-4 py-12">
          <div className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-8 space-y-5">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                {loginMode === 'reset' ? 'Password Recovery' : 'Portal Sign In'}
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-600">
                {loginMode === 'reset'
                  ? 'Enter your registered email address to receive a password reset link.'
                  : 'Sign in with Google or your staff email credentials to access permitted portal modules.'}
              </p>
            </div>

            {(error || authErr) && (
              <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
                {authErr || error}
              </div>
            )}
            {authNotice && (
              <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900" role="status">
                {authNotice}
              </div>
            )}

            <form onSubmit={(e) => void handleEmailLogin(e)} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="login-email">Email address</Label>
                <Input
                  id="login-email"
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="name@example.com"
                />
              </div>
              {loginMode === 'login' && (
                <div className="space-y-1">
                  <Label htmlFor="login-pass">Password</Label>
                  <Input
                    id="login-pass"
                    type="password"
                    required
                    value={loginPass}
                    onChange={(e) => setLoginPass(e.target.value)}
                    placeholder="Enter password"
                  />
                </div>
              )}
              <Button type="submit" className="w-full" disabled={authBusy}>
                {authBusy
                  ? 'Please wait…'
                  : loginMode === 'reset'
                    ? 'Send Recovery Email'
                    : 'Sign In with Email'}
              </Button>
            </form>

            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => {
                  setLoginMode(loginMode === 'login' ? 'reset' : 'login');
                  setAuthErr(null);
                  setAuthNotice(null);
                }}
                className="font-medium text-forest-800 hover:underline underline-offset-4"
              >
                {loginMode === 'login' ? 'Forgot password?' : 'Back to sign in'}
              </button>
            </div>

            {loginMode === 'login' && (
              <>
                <div className="relative border-t border-sage-200 pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() => void signIn()}
                  >
                    Continue with Google
                  </Button>
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    );
  }

  const visibleGroups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      if (item.staffOnly && !isStaff) return false;
      if (item.permission && !hasPermission(item.permission)) return false;
      return true;
    }),
  })).filter((g) => g.items.length > 0);

  const todayFormatted = new Date().toLocaleDateString('en-UG', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const selectModule = (
    modId: PortalModuleId,
    opts?: { subTab?: string; reportsTab?: 'financial' | 'pharmacy' | 'analytics' },
  ) => {
    if (modId === 'appointments' && opts?.subTab && ['appointments', 'on_call', 'messages'].includes(opts.subTab)) {
      setApptInitialSubTab(opts.subTab as 'appointments' | 'on_call' | 'messages');
    } else if (modId !== 'appointments') {
      setApptInitialSubTab(undefined);
    }
    if (opts?.reportsTab) {
      setReportsTab(opts.reportsTab);
    }
    setActiveModule(modId);
    setMobileMenuOpen(false);
    setShowSearchDrop(false);
    setShowNotifs(false);
  };

  const renderSidebarNav = (collapsed: boolean) => (
    <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-4" aria-label="Portal modules">
      {!isStaff && (
        <button
          type="button"
          onClick={() => selectModule('customer_portal')}
          className={`flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium ${
            activeModule === 'customer_portal'
              ? 'bg-sage-100 text-forest-900'
              : 'text-ink-600 hover:bg-sage-50'
          }`}
        >
          <UserCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          {!collapsed && <span>Customer Portal</span>}
        </button>
      )}

      {visibleGroups.map((group) => {
        const isOpen = openGroups[group.id] !== false;
        return (
          <div key={group.id} className="space-y-1">
            {!collapsed && (
              <button
                type="button"
                onClick={() =>
                  setOpenGroups((prev) => ({ ...prev, [group.id]: !isOpen }))
                }
                className="flex w-full items-center justify-between px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-400 hover:text-ink-700"
              >
                <span>{group.label}</span>
                {isOpen ? (
                  <ChevronDown className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                )}
              </button>
            )}
            {(isOpen || collapsed) &&
              group.items.map((item) => {
                const Icon = item.icon;
                const active = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    title={collapsed ? item.label : undefined}
                    onClick={() => selectModule(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-forest-800 text-white'
                        : 'text-ink-700 hover:bg-sage-100 hover:text-forest-900'
                    } ${collapsed ? 'justify-center' : ''}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {!collapsed && <span className="truncate flex-1 text-left">{item.label}</span>}
                    {!collapsed && item.id === 'customer_approvals' && pendingApprovalsCount > 0 && (
                      <span className={`ml-auto inline-flex h-4 min-w-[18px] items-center justify-center rounded-full px-1 font-mono text-[10px] font-bold tabular-nums ${active ? 'bg-gold-500 text-forest-950' : 'bg-gold-600 text-white'}`}>
                        {pendingApprovalsCount > 99 ? '99+' : pendingApprovalsCount}
                      </span>
                    )}
                  </button>
                );
              })}
          </div>
        );
      })}
    </nav>
  );

  const renderActiveContent = () => {
    if (!isStaff && activeModule === 'customer_portal') {
      return (
        <div className="rounded-lg border border-sage-200 bg-white p-8 space-y-4">
          <h1 className="font-display text-2xl font-bold text-ink-900">Client Account Detected</h1>
          <p className="text-sm text-ink-600 max-w-2xl">
            Signed in as <strong>{profile.email}</strong> ({profile.roleName ?? 'Customer'}). Internal clinic administration is restricted to authorised staff. Use the dedicated Client Portal to manage your animals, health passports, appointments, shop enquiries, and invoices.
          </p>
          <Button
            type="button"
            onClick={() => {
              window.history.pushState({}, '', '/customer');
              window.dispatchEvent(new PopStateEvent('popstate'));
            }}
          >
            Open My Client Portal
          </Button>
        </div>
      );
    }

    switch (activeModule) {
      case 'dashboard':
        return (
          <DashboardHome
            isOnline={isOnline}
            onSelectModule={(m, opts) => selectModule(m as PortalModuleId, opts)}
            onOpenAnimal={(animalId) => {
              setPatientInitialAnimalId(animalId);
              selectModule('patients');
            }}
          />
        );
      case 'appointments':
        return (
          <AppointmentsManager
            isOnline={isOnline}
            canManage={hasPermission('appointments.manage')}
            initialSubTab={apptInitialSubTab}
            onOpenPatients={() => selectModule('patients')}
            onOpenFarmVisits={() => selectModule('farms')}
          />
        );
      case 'customers':
        return <CustomersModule isOnline={isOnline} canManage={hasPermission('customers.manage')} />;
      case 'customer_approvals':
        return (
          <CustomerApprovalsManager
            isOnline={isOnline}
            onPendingCountChange={setPendingApprovalsCount}
          />
        );
      case 'patients':
        return (
          <PatientsClinicManager
            isOnline={isOnline}
            canManage={hasPermission('patients.manage')}
            initialAnimalId={patientInitialAnimalId}
            onInitialAnimalConsumed={() => setPatientInitialAnimalId(null)}
            onOpenConsultations={(animalId) => {
              setPreselectedAnimalId(animalId);
              selectModule('consultations');
            }}
          />
        );
      case 'consultations':
        return (
          <ConsultationsManager
            isOnline={isOnline}
            canManage={hasPermission('consultations.manage')}
            initialAnimalId={preselectedAnimalId}
          />
        );
      case 'prescriptions':
        return (
          <PrescriptionsManager
            isOnline={isOnline}
            canManage={hasPermission(['prescriptions.manage', 'pharmacy.manage'])}
          />
        );
      case 'vaccinations':
        return (
          <VaccinationsDewormingManager
            isOnline={isOnline}
            canManage={hasPermission('vaccinations.manage')}
          />
        );
      case 'laboratory':
        return <ClinicLaboratoryManager canManage={hasPermission('laboratory.manage')} />;
      case 'surgery':
        return (
          <SurgeryHospitalisationManager
            isOnline={isOnline}
            canManage={hasPermission(['consultations.manage', 'patients.manage'])}
          />
        );
      case 'pharmacy':
        return (
          <PharmacyCatalogBatches
            key="pharmacy"
            initialTab="dispensing"
            title="Pharmacy & Dispensing"
            canManageCatalog={hasPermission(['pharmacy.manage', 'shop.manage'])}
            canManageBatches={hasPermission(['pharmacy.manage', 'inventory.manage'])}
            canDispense={hasPermission(['prescriptions.manage', 'pharmacy.manage'])}
          />
        );
      case 'shop':
        return (
          <PharmacyCatalogBatches
            key="shop"
            initialTab="catalogue"
            title="Veterinary Shop Catalogue"
            canManageCatalog={hasPermission(['shop.manage', 'pharmacy.manage'])}
            canManageBatches={hasPermission(['pharmacy.manage', 'inventory.manage'])}
            canDispense={hasPermission(['prescriptions.manage', 'pharmacy.manage'])}
          />
        );
      case 'pos':
        return (
          <PosTerminal
            isOnline={isOnline}
            canTransact={hasPermission('pos.transact')}
            canManageReconciliation={hasPermission(['inventory.manage', 'finance.manage'])}
          />
        );
      case 'inventory':
        return <InventoryLedgerManager isOnline={isOnline} canManage={hasPermission(['inventory.manage', 'pharmacy.manage'])} />;
      case 'suppliers':
        return (
          <SuppliersPurchasesManager
            key="suppliers"
            initialTab="suppliers"
            isOnline={isOnline}
            canManageSuppliers={hasPermission('suppliers.manage')}
            canManagePurchases={hasPermission('purchases.manage')}
            canManageFinance={hasPermission('finance.manage')}
          />
        );
      case 'purchases':
        return (
          <SuppliersPurchasesManager
            key="purchases"
            initialTab="purchases"
            isOnline={isOnline}
            canManageSuppliers={hasPermission('suppliers.manage')}
            canManagePurchases={hasPermission('purchases.manage')}
            canManageFinance={hasPermission('finance.manage')}
          />
        );
      case 'farms':
        return (
          <FarmVisitsManager
            isOnline={isOnline}
            canManage={hasPermission(['farms.manage', 'customers.manage', 'consultations.manage'])}
          />
        );
      case 'finance':
        return (
          <FinanceHub
            isOnline={isOnline}
            canManage={hasPermission('finance.manage')}
            canTransact={hasPermission('pos.transact')}
          />
        );
      case 'expenses':
        return (
          <FinanceExpensesManager
            isOnline={isOnline}
            canManage={hasPermission(['expenses.manage', 'finance.manage'])}
          />
        );
      case 'employees':
        return (
          <EmployeesRbacManager
            canManageEmployees={hasPermission('employees.manage')}
            canManageRoles={hasPermission('roles.manage')}
          />
        );
      case 'reports':
        return (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                  Reports & Analytics
                </h1>
                <p className="mt-1 text-sm text-ink-600">
                  Financial statements (12 reports), pharmacy &amp; stock valuation (8 reports), and management analytics.
                </p>
              </div>
              <div className="inline-flex flex-wrap rounded-md border border-sage-200 bg-white p-1">
                <button
                  type="button"
                  onClick={() => setReportsTab('financial')}
                  className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                    reportsTab === 'financial'
                      ? 'bg-forest-800 text-white'
                      : 'text-ink-600 hover:bg-sage-50'
                  }`}
                >
                  Financial Reports (12)
                </button>
                <button
                  type="button"
                  onClick={() => setReportsTab('pharmacy')}
                  className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                    reportsTab === 'pharmacy'
                      ? 'bg-forest-800 text-white'
                      : 'text-ink-600 hover:bg-sage-50'
                  }`}
                >
                  Pharmacy & Stock (8)
                </button>
                <button
                  type="button"
                  onClick={() => setReportsTab('analytics')}
                  className={`rounded px-3 py-1.5 text-xs font-semibold transition-colors ${
                    reportsTab === 'analytics'
                      ? 'bg-forest-800 text-white'
                      : 'text-ink-600 hover:bg-sage-50'
                  }`}
                >
                  Management Analytics
                </button>
              </div>
            </div>
            {reportsTab === 'financial' ? (
              <FinancialReportsView />
            ) : reportsTab === 'pharmacy' ? (
              <PharmacyReportsView />
            ) : (
              <AnalyticsHub />
            )}
          </div>
        );
      case 'followups':
        return (
          <FollowUpsRemindersPanel
            isOnline={isOnline}
            canManage={hasPermission([
              'patients.manage',
              'consultations.manage',
              'vaccinations.manage',
              'appointments.manage',
            ])}
            onOpenAnimal={(animalId) => {
              setPatientInitialAnimalId(animalId);
              selectModule('patients');
            }}
          />
        );
      case 'feedback':
        return (
          <FeedbackManager
            canRespond={hasPermission(['customers.manage', 'cms.manage', 'dashboard.view'])}
            canPublishTestimonial={hasPermission('cms.manage')}
          />
        );
      case 'cms':
        return <CmsManager canManage={hasPermission('cms.manage')} />;
      case 'settings':
        return <SettingsModule />;
      case 'sync':
        return <OfflineSyncCenter />;
      case 'notifications':
        return (
          <NotificationCenter
            mode="staff"
            onNavigate={(mod) => selectModule(mod as PortalModuleId)}
            onUnreadCountChange={(c) => setNotifCount(c)}
          />
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas text-ink-900">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden shrink-0 flex-col border-r border-sage-200 bg-white transition-all duration-200 lg:flex ${
          sidebarCollapsed ? 'w-16' : 'w-64'
        }`}
      >
        <div className="flex h-16 items-center justify-between border-b border-sage-200 px-3">
          {!sidebarCollapsed && (
            <span className="font-display text-sm font-bold tracking-tight text-forest-900 truncate pl-1.5">
              {BUSINESS.shortName} Portal
            </span>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-md p-1.5 text-ink-500 hover:bg-sage-100 hover:text-ink-900"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        {renderSidebarNav(sidebarCollapsed)}

        <div className="border-t border-sage-200 p-3 space-y-2">
          {!sidebarCollapsed && (
            <div className="px-1 text-xs">
              <p className="font-medium text-ink-900 truncate">
                {profile.fullName || profile.email}
              </p>
              <p className="text-[11px] text-ink-500 truncate">
                {profile.roleName ?? profile.role}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={onBackToPublic}
            title="Public Website"
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-600 hover:bg-sage-100 ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>Public Website</span>}
          </button>
          <button
            type="button"
            onClick={() => void signOutUser()}
            title="Sign Out"
            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-600 hover:bg-red-50 hover:text-red-700 ${
              sidebarCollapsed ? 'justify-center' : ''
            }`}
          >
            <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {!sidebarCollapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-ink-900/40"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl">
            <div className="flex h-16 items-center justify-between border-b border-sage-200 px-4">
              <span className="font-display text-sm font-bold text-forest-900">
                {BUSINESS.shortName} Portal
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation"
                className="p-1.5 text-ink-600"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {renderSidebarNav(false)}
            <div className="border-t border-sage-200 p-4 space-y-2">
              <Button type="button" variant="outline" size="sm" className="w-full" onClick={onBackToPublic}>
                Public Website
              </Button>
              <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => void signOutUser()}>
                Sign Out
              </Button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-sage-200 bg-white px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation"
              className="rounded-md p-1.5 text-ink-600 hover:bg-sage-100 lg:hidden"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            {isStaff && (
              <div className="relative hidden sm:block max-w-xs flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onFocus={() => setShowSearchDrop(true)}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setShowSearchDrop(true);
                  }}
                  placeholder="Search patients, clients, refs…"
                  className="h-8 w-full rounded-md border border-sage-200 bg-sage-50/70 pl-8 pr-3 text-xs text-ink-900 placeholder:text-ink-400 focus:border-forest-700 focus:bg-white focus:outline-none"
                />
                {showSearchDrop && searchResults.length > 0 && (
                  <div className="absolute left-0 right-0 top-10 z-40 rounded-md border border-sage-200 bg-white shadow-lg divide-y divide-sage-100">
                    {searchResults.map((res) => (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => selectModule(res.module as PortalModuleId)}
                        className="flex w-full flex-col px-3 py-2 text-left text-xs hover:bg-sage-50"
                      >
                        <span className="font-medium text-ink-900">{res.title}</span>
                        <span className="text-[11px] text-ink-500">{res.subtitle}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden xl:inline text-xs font-mono text-ink-500 tabular-nums whitespace-nowrap">
              {todayFormatted}
            </span>

            <button
              type="button"
              onClick={() => selectModule('sync')}
              title="Open Offline Synchronisation Details"
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 h-8 text-xs font-medium whitespace-nowrap transition-colors ${
                syncStateLabel === 'offline'
                  ? 'border-gold-300 bg-gold-50 text-gold-800 hover:bg-gold-100'
                  : syncStateLabel === 'failed'
                    ? 'border-red-200 bg-red-50 text-red-800 hover:bg-red-100'
                    : syncStateLabel === 'syncing'
                      ? 'border-forest-700/30 bg-sage-50 text-forest-900'
                      : syncStateLabel === 'complete'
                        ? 'border-sage-200 bg-sage-50/70 text-forest-800 hover:bg-sage-100'
                        : 'border-sage-200 bg-white text-ink-700 hover:bg-sage-50'
              }`}
            >
              {syncStateLabel === 'offline' ? (
                <WifiOff className="h-3.5 w-3.5 text-gold-700 shrink-0" aria-hidden="true" />
              ) : syncStateLabel === 'syncing' ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-forest-800 shrink-0" aria-hidden="true" />
              ) : (
                <Wifi className={`h-3.5 w-3.5 shrink-0 ${syncStateLabel === 'failed' ? 'text-red-700' : 'text-forest-700'}`} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {syncStateLabel === 'offline'
                  ? pendingCount > 0
                    ? `Offline · ${pendingCount} pending`
                    : 'Offline'
                  : syncStateLabel === 'syncing'
                    ? 'Synchronising…'
                    : syncStateLabel === 'failed'
                      ? `Sync failed (${failedCount + conflictCount})`
                      : syncStateLabel === 'pending'
                        ? `Pending (${pendingCount})`
                        : syncStateLabel === 'complete'
                          ? 'Sync complete'
                          : 'Online'}
              </span>
              {(pendingCount > 0 || failedCount > 0 || conflictCount > 0) && (
                <span className="sm:hidden font-mono tabular-nums">
                  {failedCount + conflictCount > 0 ? failedCount + conflictCount : pendingCount}
                </span>
              )}
            </button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void syncNow()}
              disabled={!isOnline || isSyncing}
              className="h-8 px-2.5 text-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span className="hidden md:inline">
                {isSyncing ? 'Syncing' : 'Sync'}
              </span>
            </Button>

            {isStaff && (
              <div className="relative">
                <button
                  type="button"
                  aria-label="Notifications"
                  onClick={() => {
                    setShowNotifs((v) => !v);
                    if (!showNotifs) void loadNotifications();
                  }}
                  className="relative rounded-md p-2 text-ink-600 hover:bg-sage-100"
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  {notifCount > 0 && (
                    <span className="absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-gold-600 px-1 font-mono text-[10px] font-bold text-white tabular-nums">
                      {notifCount > 99 ? '99+' : notifCount}
                    </span>
                  )}
                </button>
                {showNotifs && (
                  <div className="absolute right-0 top-11 z-40 w-80 max-w-[90vw] rounded-lg border border-sage-200 bg-white shadow-lg">
                    <div className="flex items-center justify-between border-b border-sage-100 px-4 py-2.5">
                      <span className="text-xs font-semibold text-ink-900">Notifications</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setShowNotifs(false);
                            selectModule('notifications');
                          }}
                          className="text-xs font-medium text-forest-800 hover:underline"
                        >
                          Open Centre
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowNotifs(false)}
                          className="text-xs text-ink-500 hover:text-ink-900"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                    {notifications.length === 0 ? (
                      <p className="px-4 py-6 text-center text-xs text-ink-500">
                        All clear — no active alerts.
                      </p>
                    ) : (
                      <ul className="max-h-72 overflow-y-auto divide-y divide-sage-100">
                        {notifications.map((n) => (
                          <li key={n.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setShowNotifs(false);
                                selectModule('notifications');
                              }}
                              className={`flex w-full flex-col px-4 py-3 text-left text-xs hover:bg-sage-50 ${n.count > 0 ? 'bg-forest-50/30' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className={`font-semibold ${n.severity === 'urgent' ? 'text-red-700' : 'text-ink-900'}`}>{n.title}</span>
                                {n.count > 0 && (
                                  <span className="h-2 w-2 rounded-full bg-gold-600 shrink-0" aria-label="Unread" />
                                )}
                              </div>
                              <p className="mt-0.5 text-[11px] text-ink-600">{n.description}</p>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="border-t border-sage-100 px-4 py-2 text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setShowNotifs(false);
                          selectModule('notifications');
                        }}
                        className="text-[11px] font-semibold text-forest-800 hover:underline"
                      >
                        View all alerts & preferences
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <PWAInstallButton compact />

            <button
              type="button"
              onClick={() => void lockNow()}
              title="Lock portal screen"
              aria-label="Lock portal screen"
              className="rounded-md p-2 text-ink-600 hover:bg-sage-100"
            >
              <Lock className="h-4 w-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => selectModule('settings')}
              className="hidden sm:flex items-center gap-2 rounded-md border border-sage-200 px-2.5 py-1.5 text-xs hover:bg-sage-50"
            >
              <UserCircle className="h-4 w-4 text-forest-800" aria-hidden="true" />
              <span className="max-w-[120px] truncate font-medium text-ink-900">
                {profile.fullName || profile.email.split('@')[0]}
              </span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          {renderActiveContent()}
        </main>
      </div>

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
