/**
 * @fileoverview Root React application router and shell.
 *
 * Uses History API client-side routing (`window.location.pathname` + `pushState`) to
 * separate three distinct environments:
 * - `/portal/*` — Authenticated Staff, Clinic, Pharmacy, Finance, CMS & Offline Sync Portal.
 * - `/customer/*` — Authenticated Customer self-service Portal.
 * - All other paths — Public Hope Veterinary Services website wrapped in `SiteLayout`.
 *
 * Also renders global `OfflineBanner` and `PWAUpdatePrompt` overlays across all environments.
 */
import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from '@/src/contexts/AuthContext.tsx';
import { useSyncStatus } from '@/src/hooks/useSyncStatus.ts';
import { SiteLayout } from '@/src/components/public/SiteLayout.tsx';
import { HomePage } from '@/src/components/public/HomePage.tsx';
import {
  AboutPage,
  PrivacyPage,
  TermsPage,
} from '@/src/components/public/SecondaryPages.tsx';
import {
  AppointmentBookingPage,
  ContactPage,
} from '@/src/components/public/AppointmentsAndContactPages.tsx';
import {
  ServiceDetailPage,
  ServicesIndexPage,
} from '@/src/components/public/ServicesPages.tsx';
import { OnCallPage } from '@/src/components/public/OnCallPage.tsx';
import { BlogPage, ShopPage } from '@/src/components/public/ShopAndBlogPages.tsx';
import { DoctorPortfolioPage } from '@/src/components/public/DoctorPortfolioPage.tsx';
import { PortalShell } from '@/src/components/portal/PortalShell.tsx';
import { CustomerPortalShell } from '@/src/components/customer/CustomerPortalShell.tsx';
import { OfflineBanner } from '@/src/components/shared/OfflineBanner.tsx';
import { PWAUpdatePrompt } from '@/src/components/shared/PWAUpdatePrompt.tsx';
import type {
  PublicProduct,
  PublicSiteSettings,
  TestimonialRow,
} from '@/src/types/domain.ts';

const EMPTY_SETTINGS: PublicSiteSettings = {
  openingHours: null,
  facebookUrl: null,
  instagramUrl: null,
  xUrl: null,
  linkedinUrl: null,
  doctorPortraitUrl: null,
  doctorBioOverride: null,
};

function parseRoute() {
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

function AppContent() {
  const { firebaseUser } = useAuth();
  const { pendingCount, failedCount, isSyncing } = useSyncStatus();
  const [route, setRoute] = useState(parseRoute);
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [testimonials, setTestimonials] = useState<TestimonialRow[]>([]);
  const [settings, setSettings] = useState<PublicSiteSettings>(EMPTY_SETTINGS);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);

  useEffect(() => {
    const onPopState = () => setRoute(parseRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  const navigate = useCallback((target: string) => {
    if (window.location.pathname + window.location.search !== target) {
      window.history.pushState({}, '', target);
    }
    setRoute(parseRoute());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  // Load live public CMS data from PostgreSQL
  const loadPublicData = useCallback(async () => {
    try {
      const [catRes, testRes, setRes] = await Promise.all([
        fetch('/api/public/catalog'),
        fetch('/api/public/testimonials'),
        fetch('/api/public/settings'),
      ]);
      if (catRes.ok) {
        const d = (await catRes.json()) as { products: PublicProduct[] };
        setProducts(d.products);
      }
      if (testRes.ok) {
        const d = (await testRes.json()) as { testimonials: TestimonialRow[] };
        setTestimonials(d.testimonials);
      }
      if (setRes.ok) {
        const d = (await setRes.json()) as { settings: PublicSiteSettings };
        setSettings(d.settings);
      }
    } catch {
      // Keep rendering public pages cleanly while offline
    }
  }, []);

  useEffect(() => {
    void loadPublicData();
  }, [loadPublicData]);

  if (
    route.pathname === '/customer' ||
    route.pathname.startsWith('/customer/') ||
    route.pathname === '/register' ||
    route.pathname === '/login'
  ) {
    const routeParams = new URLSearchParams(route.search);
    const initialAuthMode =
      route.pathname === '/register' ||
      route.pathname === '/customer/register' ||
      routeParams.get('mode') === 'register'
        ? 'register'
        : routeParams.get('mode') === 'reset'
          ? 'reset'
          : 'login';
    return (
      <>
        <CustomerPortalShell
          initialAuthMode={initialAuthMode}
          onBackToPublic={() => {
            void loadPublicData();
            navigate('/');
          }}
          onGoToStaffPortal={() => navigate('/portal')}
          onNavigate={navigate}
        />
        <OfflineBanner pendingCount={pendingCount} failedCount={failedCount} isSyncing={isSyncing} />
        <PWAUpdatePrompt />
      </>
    );
  }

  if (route.pathname === '/portal' || route.pathname.startsWith('/portal/')) {
    return (
      <>
        <PortalShell
          onBackToPublic={() => {
            void loadPublicData();
            navigate('/');
          }}
        />
        <OfflineBanner pendingCount={pendingCount} failedCount={failedCount} isSyncing={isSyncing} />
        <PWAUpdatePrompt />
      </>
    );
  }

  const safeDecode = (value: string) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };

  const params = new URLSearchParams(route.search);
  const renderPage = () => {
    if (route.pathname === '/about') {
      return <AboutPage onNavigate={navigate} />;
    }
    if (route.pathname === '/veterinarian') {
      return <DoctorPortfolioPage settings={settings} onNavigate={navigate} />;
    }
    if (route.pathname === '/services') {
      return <ServicesIndexPage onNavigate={navigate} />;
    }
    if (route.pathname.startsWith('/services/')) {
      const slug = safeDecode(route.pathname.slice('/services/'.length));
      return <ServiceDetailPage slug={slug} onNavigate={navigate} />;
    }
    if (route.pathname === '/on-call') {
      return <OnCallPage />;
    }
    if (route.pathname === '/shop') {
      return <ShopPage initialCategory={params.get('category') ?? 'all'} />;
    }
    if (route.pathname === '/blog') {
      return <BlogPage onNavigate={navigate} />;
    }
    if (route.pathname.startsWith('/blog/')) {
      const slug = safeDecode(route.pathname.slice('/blog/'.length));
      return <BlogPage slug={slug} onNavigate={navigate} />;
    }
    if (route.pathname === '/book') {
      if (params.get('mode') === 'on-call') {
        return <OnCallPage />;
      }
      return (
        <AppointmentBookingPage
          initialService={params.get('service') ?? undefined}
          onNavigate={navigate}
        />
      );
    }
    if (route.pathname === '/contact') {
      return <ContactPage settings={settings} />;
    }
    if (route.pathname === '/privacy') {
      return <PrivacyPage />;
    }
    if (route.pathname === '/terms') {
      return <TermsPage />;
    }
    return (
      <HomePage
        onNavigate={navigate}
        products={products}
        testimonials={testimonials}
        settings={settings}
      />
    );
  };

  return (
    <>
      {gmpQuotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-50 border-b border-amber-300 bg-amber-100 px-4 py-2.5 text-center text-xs text-amber-950"
        >
          Google Maps Platform quota reached. If you are the app owner, visit{' '}
          <a
            href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline underline-offset-2"
          >
            maps developer site
          </a>{' '}
          to review quota limits.
        </div>
      )}
      <SiteLayout
        currentPath={route.pathname}
        onNavigate={navigate}
        onOpenPortal={() => navigate('/portal')}
        isAuthenticated={Boolean(firebaseUser)}
        settings={settings}
      >
        {renderPage()}
      </SiteLayout>
      <OfflineBanner pendingCount={pendingCount} failedCount={failedCount} isSyncing={isSyncing} />
      <PWAUpdatePrompt />
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
