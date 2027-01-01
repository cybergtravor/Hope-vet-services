/**
 * @fileoverview Frame of the staff portal: sign-in, sidebar, search, connection status,
 * notifications and the screen for the current address (`/portal/<module>`).
 */
import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Bell, ChevronRight, CircleHelp, Globe, Lock, LogOut, Menu, PanelLeftClose, PanelLeftOpen, RefreshCw,
  Search, UserCircle, Wifi, WifiOff, X,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { PORTAL_GROUPS, findPortalModule, portalPath, type PortalModule } from '@/src/config/portal-modules.ts';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { useSyncStatus } from '@/src/hooks/useSyncStatus.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { Link, navigate, useLocation } from '@/src/lib/router.tsx';
import { cn } from '@/src/lib/utils.ts';
import { Button, buttonVariants } from '@/src/components/ui/button.tsx';
import { PWAInstallButton } from '@/src/components/shared/PWAInstallButton.tsx';
import { SessionLockOverlay } from '@/src/components/shared/SessionLockOverlay.tsx';
import { PortalModuleView } from './PortalModuleView.tsx';
import { ConfirmEmail, PortalGate, PortalSignIn } from './PortalSignIn.tsx';

const iconButton =
  'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-ink-700 transition-colors hover:bg-sage-100';

const readFlag = (key: string) => {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
};
const writeFlag = (key: string, on: boolean) => {
  try {
    if (on) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    // Private browsing: the choice lasts until the page is closed.
  }
};

export function PortalShell() {
  const { firebaseUser, profile, loading, needsEmailVerification, isStaff, signOutUser, refreshProfile, error } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas" role="status">
        <span className="h-8 w-8 animate-spin rounded-full border-2 border-sage-300 border-t-forest-800" />
        <span className="sr-only">Opening the portal</span>
      </div>
    );
  }
  if (!firebaseUser) return <PortalSignIn />;
  if (needsEmailVerification) return <ConfirmEmail />;
  if (!profile) {
    return (
      <PortalGate title="We could not open your account">
        <p className="mt-2 text-base text-ink-600">{error ?? 'The clinic’s server did not answer.'}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={() => void refreshProfile()}>Try again</Button>
          <Button variant="outline" onClick={() => void signOutUser()}>Sign out</Button>
        </div>
      </PortalGate>
    );
  }
  if (!isStaff) {
    return (
      <PortalGate title="This area is for clinic staff">
        <p className="mt-2 text-base leading-relaxed text-ink-600">
          You are signed in as {profile.email}, which is a client account.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link to="/customer" className={buttonVariants()}>Open my client account</Link>
          <Button variant="outline" onClick={() => void signOutUser()}>Sign out</Button>
        </div>
      </PortalGate>
    );
  }
  return <StaffPortal />;
}

function StaffPortal() {
  const { profile, hasPermission, isLocked, sessionExpired, lockNow, unlockNow, signOutUser } = useAuth();
  const { isOnline, isSyncing, pendingCount, failedCount, conflictCount, syncNow } = useSyncStatus();
  const { pathname } = useLocation();
  const [collapsed, setCollapsed] = useState(() => readFlag('hv-portal-sidebar-collapsed'));
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [approvals, setApprovals] = useState(0);

  const requested = pathname.split('/')[2] ?? '';
  const groups = PORTAL_GROUPS.map((group) => ({
    ...group,
    modules: group.modules.filter((module) => !module.permission || hasPermission(module.permission)),
  })).filter((group) => group.modules.length > 0);
  const allowed = groups.flatMap((group) => group.modules);
  const current = requested ? findPortalModule(requested) : allowed[0];
  const canOpen = Boolean(current && allowed.includes(current));
  const currentGroup = groups.find((group) => current && group.modules.includes(current));

  const mayApprove = hasPermission('customers.approve');
  const mayNotify = hasPermission('dashboard.view');

  const loadCounts = useCallback(async () => {
    if (!isOnline) return;
    const read = async <T,>(url: string) => {
      try {
        const res = await authFetch(url);
        return res.ok ? ((await res.json()) as T) : null;
      } catch {
        return null; // The connection status already tells the user.
      }
    };
    const [summary, pending] = await Promise.all([
      mayNotify ? read<{ unreadCount: number }>('/api/notifications/summary') : null,
      mayApprove ? read<{ pendingCount: number }>('/api/vet/customer-approvals-pending-count') : null,
    ]);
    if (summary) setUnread(Number(summary.unreadCount) || 0);
    if (pending) setApprovals(Number(pending.pendingCount) || 0);
  }, [isOnline, mayApprove, mayNotify]);

  useEffect(() => {
    void loadCounts();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadCounts();
    }, 120_000);
    return () => window.clearInterval(timer);
  }, [loadCounts]);

  useEffect(() => {
    document.title = `${canOpen && current ? current.label : 'Page not available'} | ${BUSINESS.shortName} portal`;
    setMenuOpen(false);
  }, [current, canOpen]);

  if (!profile) return null;

  const badges: Record<string, number> = {
    customer_approvals: approvals,
    notifications: unread,
    sync: pendingCount + failedCount + conflictCount,
  };

  const navigation = (narrow: boolean) => (
    <nav aria-label="Portal" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
      {groups.map((group) => (
        <div key={group.label}>
          {!narrow && <h2 className="px-2.5 pb-1.5 text-xs font-semibold text-ink-500">{group.label}</h2>}
          <ul className="space-y-0.5">
            {group.modules.map((module) => {
              const active = module === current;
              const badge = badges[module.id] ?? 0;
              const Icon = module.icon;
              return (
                <li key={module.id}>
                  <Link
                    to={portalPath(module.id)}
                    aria-current={active ? 'page' : undefined}
                    title={narrow ? module.label : undefined}
                    onClick={() => setMenuOpen(false)}
                    className={cn(
                      'flex min-h-10 items-center gap-3 rounded-md px-2.5 text-sm font-medium transition-colors',
                      active ? 'bg-forest-800 text-white' : 'text-ink-700 hover:bg-sage-100 hover:text-forest-900',
                      narrow && 'justify-center',
                    )}
                  >
                    <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                    <span className={narrow ? 'sr-only' : 'min-w-0 flex-1 truncate'}>{module.label}</span>
                    {badge > 0 && !narrow && (
                      <span className={cn('rounded-full px-2 text-xs font-semibold tabular-nums', active ? 'bg-white text-forest-900' : 'bg-gold-700 text-white')}>
                        {badge > 99 ? '99+' : badge}
                        <span className="sr-only"> waiting</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );

  const account = (narrow: boolean) => (
    <div className="space-y-1 border-t border-sage-200 p-3">
      <Link to={portalPath('settings')} title={narrow ? 'My account' : undefined} className={cn('flex items-center gap-3 rounded-md px-2.5 py-2 hover:bg-sage-100', narrow && 'justify-center')}>
        <UserCircle className="h-5 w-5 shrink-0 text-forest-800" aria-hidden="true" />
        <span className={narrow ? 'sr-only' : 'min-w-0'}>
          <span className="block truncate text-sm font-medium text-ink-900">{profile.fullName || profile.email}</span>
          <span className="block truncate text-xs text-ink-600">{profile.roleName ?? profile.role}</span>
        </span>
      </Link>
      <Link to="/" title={narrow ? 'Public website' : undefined} className={cn('flex min-h-9 items-center gap-3 rounded-md px-2.5 text-sm text-ink-700 hover:bg-sage-100', narrow && 'justify-center')}>
        <Globe className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <span className={narrow ? 'sr-only' : ''}>Public website</span>
      </Link>
      <button type="button" onClick={() => void signOutUser()} title={narrow ? 'Sign out' : undefined} className={cn('flex min-h-9 w-full items-center gap-3 rounded-md px-2.5 text-sm text-ink-700 hover:bg-red-50 hover:text-red-700', narrow && 'justify-center')}>
        <LogOut className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
        <span className={narrow ? 'sr-only' : ''}>Sign out</span>
      </button>
    </div>
  );

  const problems = failedCount + conflictCount;
  const status = !isOnline
    ? { label: pendingCount ? `Offline, ${pendingCount} saved here` : 'Offline', tone: 'bg-gold-100 text-gold-900', icon: WifiOff }
    : problems
      ? { label: `${problems} not sent`, tone: 'bg-red-50 text-red-800', icon: RefreshCw }
      : isSyncing
        ? { label: 'Sending', tone: 'bg-sage-100 text-forest-900', icon: RefreshCw }
        : pendingCount
          ? { label: `${pendingCount} to send`, tone: 'bg-gold-100 text-gold-900', icon: RefreshCw }
          : { label: 'Online', tone: 'text-forest-800', icon: Wifi };

  return (
    <div className="flex min-h-screen bg-canvas text-ink-900">
      <a href="#portal-content" className="sr-only z-50 rounded-md bg-white px-4 py-2 font-medium focus:not-sr-only focus:fixed focus:left-4 focus:top-4">
        Skip to content
      </a>

      <aside className={cn('sticky top-0 hidden h-screen shrink-0 flex-col border-r border-sage-200 bg-white lg:flex print:hidden', collapsed ? 'w-[4.5rem]' : 'w-64')}>
        <div className={cn('flex h-16 shrink-0 items-center border-b border-sage-200 px-3', collapsed ? 'justify-center' : 'justify-between')}>
          {!collapsed && <span className="truncate pl-2.5 font-display text-base font-bold text-forest-900">{BUSINESS.shortName}</span>}
          <button
            type="button"
            className={iconButton}
            aria-label={collapsed ? 'Widen the menu' : 'Narrow the menu'}
            onClick={() => {
              writeFlag('hv-portal-sidebar-collapsed', !collapsed);
              setCollapsed(!collapsed);
            }}
          >
            {collapsed ? <PanelLeftOpen className="h-5 w-5" aria-hidden="true" /> : <PanelLeftClose className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
        {navigation(collapsed)}
        {account(collapsed)}
      </aside>

      {menuOpen && (
        <MobileMenu onClose={() => setMenuOpen(false)}>
          {navigation(false)}
          {account(false)}
        </MobileMenu>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-16 items-center gap-2 border-b border-sage-200 bg-white px-3 sm:px-6 print:hidden">
          <button type="button" className={cn(iconButton, 'lg:hidden')} aria-label="Open the menu" onClick={() => setMenuOpen(true)}>
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <PortalSearch isOnline={isOnline} />
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Link
              to={portalPath('sync')}
              className={cn('inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm font-medium', status.tone)}
              aria-label={`Connection: ${status.label}`}
            >
              <status.icon className={cn('h-4 w-4', isSyncing && isOnline && 'animate-spin')} aria-hidden="true" />
              <span className="hidden md:inline">{status.label}</span>
            </Link>
            {isOnline && (pendingCount > 0 || problems > 0) && (
              <Button variant="outline" disabled={isSyncing} onClick={() => void syncNow()} className="hidden sm:inline-flex">
                Send now
              </Button>
            )}
            {mayNotify && (
              <Link to={portalPath('notifications')} className={cn(iconButton, 'relative')} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
                <Bell className="h-5 w-5" aria-hidden="true" />
                {unread > 0 && (
                  <span className="absolute right-0.5 top-0.5 min-w-[18px] rounded-full bg-gold-700 px-1 text-center text-[11px] font-semibold leading-[18px] text-white">
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
              </Link>
            )}
            <span className="hidden xl:block"><PWAInstallButton compact /></span>
            <button type="button" className={iconButton} aria-label="Lock the screen" title="Lock the screen" onClick={() => void lockNow()}>
              <Lock className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        <main id="portal-content" className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
          {canOpen && current ? (
            <>
              <ModuleBar key={current.id} module={current} group={currentGroup?.label ?? ''} isFirst={current === allowed[0]} />
              <Suspense fallback={<ModuleLoading />}>
                <PortalModuleView moduleId={current.id} isOnline={isOnline} onUnreadCountChange={setUnread} onPendingApprovalsChange={setApprovals} />
              </Suspense>
            </>
          ) : (
            <div className="py-16">
              <h1 className="font-display text-2xl font-bold text-ink-900">You cannot open this page</h1>
              <p className="mt-2 max-w-prose text-base text-ink-600">
                {current
                  ? `Your role (${profile.roleName ?? profile.role}) does not include ${current.label}. Ask an administrator if you need it.`
                  : 'The address does not match any portal screen.'}
              </p>
              <Button className="mt-6" onClick={() => navigate('/portal')}>Go to my first screen</Button>
            </div>
          )}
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

function ModuleLoading() {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">Loading</span>
      <div className="h-8 w-56 animate-pulse rounded bg-sage-200" />
      <div className="h-40 animate-pulse rounded-lg bg-sage-100" />
      <div className="h-64 animate-pulse rounded-lg bg-sage-100" />
    </div>
  );
}

/** Breadcrumb and help. Help opens by itself the first time a person visits a screen. */
function ModuleBar({ module, group, isFirst }: { module: PortalModule; group: string; isFirst: boolean }) {
  const storageKey = `hv-guide-seen-${module.id}`;
  const [open, setOpen] = useState(() => !readFlag(storageKey));
  const [purpose, ...steps] = module.help;
  const close = () => {
    writeFlag(storageKey, true);
    setOpen(false);
  };
  return (
    <div className="mb-5 print:hidden">
      <div className="flex items-center justify-between gap-3">
        <nav aria-label="Breadcrumb">
          <ol className="flex items-center gap-1.5 text-sm text-ink-600">
            <li>{group}</li>
            <li aria-hidden="true"><ChevronRight className="h-3.5 w-3.5" /></li>
            <li aria-current="page" className="font-medium text-ink-900">{module.label}</li>
          </ol>
        </nav>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => (open ? close() : setOpen(true))}
          className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm font-medium text-forest-800 hover:bg-sage-100"
        >
          <CircleHelp className="h-4 w-4" aria-hidden="true" />
          Help
        </button>
      </div>
      {open && (
        <section aria-label={`Help for ${module.label}`} className="mt-3 animate-page rounded-lg bg-sage-100 p-4 sm:flex sm:items-start sm:justify-between sm:gap-6 sm:p-5">
          <div className="max-w-3xl text-sm leading-relaxed text-ink-800">
            {isFirst && <p className="mb-2 font-display text-base font-semibold text-ink-900">Welcome to the staff portal</p>}
            <p className="font-medium">{purpose}</p>
            {steps.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {steps.map((step) => <li key={step}>{step}</li>)}
              </ul>
            )}
            {isFirst && <p className="mt-2">Every screen has a Help button like this one.</p>}
          </div>
          <Button size="sm" variant="outline" className="mt-3 shrink-0 sm:mt-0" onClick={close}>Got it</Button>
        </section>
      )}
    </div>
  );
}

function MobileMenu({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
      <div className="fixed inset-0 bg-ink-900/50" onClick={onClose} />
      <div className="relative flex w-72 max-w-[85vw] animate-drawer flex-col bg-white">
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-sage-200 px-4">
          <span className="font-display text-base font-bold text-forest-900">{BUSINESS.shortName}</span>
          <button ref={closeButton} type="button" className={iconButton} onClick={onClose} aria-label="Close the menu">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

interface SearchResult {
  module: string;
  title: string;
  subtitle: string;
  id: string;
  recordId: number;
  term: string;
}

function PortalSearch({ isOnline }: { isOnline: boolean }) {
  const { hasPermission } = useAuth();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<SearchResult[] | null>(null);
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const term = query.trim();

  useEffect(() => {
    setResults(null);
    setFailed(false);
    if (!isOnline || term.length < 2) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await authFetch(`/api/dashboard/search?q=${encodeURIComponent(term)}`);
        if (!res.ok) throw new Error('search failed');
        const data = (await res.json()) as { results: SearchResult[] };
        if (!cancelled) setResults(data.results);
      } catch {
        if (!cancelled) setFailed(true);
      }
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [term, isOnline]);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, []);

  if (!hasPermission('dashboard.view')) return null;

  const message = !isOnline
    ? 'Search needs a connection. Lists still show the records saved on this device.'
    : failed
      ? 'Search did not work. Please try again.'
      : results === null
        ? 'Searching…'
        : results.length === 0
          ? `Nothing found for “${term}”.`
          : null;

  return (
    <div
      ref={box}
      className="min-w-0 max-w-md flex-1 sm:relative"
      onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}
    >
      <Search className="pointer-events-none absolute mt-3 ml-3 h-4 w-4 text-ink-500" aria-hidden="true" />
      <input
        type="search"
        value={query}
        aria-label="Search clients, animals, bookings and products"
        placeholder="Search"
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        className="h-10 w-full rounded-md border border-sage-200 bg-sage-50 pl-9 pr-3 text-sm placeholder:text-ink-500 focus:border-forest-700 focus:bg-white focus:outline-none"
      />
      {open && term.length >= 2 && (
        <div className="absolute inset-x-3 top-[3.75rem] z-40 max-h-[70vh] animate-pop overflow-y-auto rounded-lg border border-sage-200 bg-white p-1.5 shadow-lg sm:inset-x-0 sm:top-12">
          {message ? (
            <p role="status" className="px-3 py-3 text-sm text-ink-600">{message}</p>
          ) : (
            <ul>
              {results?.map((result) => (
                <li key={result.id}>
                  <Link
                    to={portalPath(result.module, result.module === 'patients' ? { animal: result.recordId } : { q: result.term })}
                    onClick={() => {
                      setOpen(false);
                      setQuery('');
                    }}
                    className="block rounded-md px-3 py-2.5 hover:bg-sage-100"
                  >
                    <span className="block text-sm font-medium text-ink-900">{result.title}</span>
                    <span className="block text-sm text-ink-600">{result.subtitle}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
