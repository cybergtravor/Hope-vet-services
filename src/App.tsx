/**
 * @fileoverview Chooses which part of the app to show for the current address:
 * - `/portal/*`: staff portal
 * - `/customer/*`, `/login`, `/register`: customer portal
 * - anything else: the public website inside `SiteLayout`
 *
 * Every page except the homepage is loaded when first opened, so a visitor on a slow phone
 * does not download the staff portal. The service worker still stores all of them for
 * offline use.
 */
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { AuthProvider, useAuth } from '@/src/contexts/AuthContext.tsx';
import { useSyncStatus } from '@/src/hooks/useSyncStatus.ts';
import { navigate, useLocation } from '@/src/lib/router.tsx';
import { SiteLayout } from '@/src/components/public/SiteLayout.tsx';
import { HomePage } from '@/src/components/public/HomePage.tsx';
import { NotFoundPage } from '@/src/components/public/NotFoundPage.tsx';
import { OfflineBanner } from '@/src/components/shared/OfflineBanner.tsx';
import { PWAUpdatePrompt } from '@/src/components/shared/PWAUpdatePrompt.tsx';
import type { PublicProduct, PublicSiteSettings, TestimonialRow } from '@/src/types/domain.ts';

const AboutPage = lazy(() =>
  import('@/src/components/public/SecondaryPages.tsx').then((m) => ({ default: m.AboutPage })),
);
const PrivacyPage = lazy(() =>
  import('@/src/components/public/SecondaryPages.tsx').then((m) => ({ default: m.PrivacyPage })),
);
const TermsPage = lazy(() =>
  import('@/src/components/public/SecondaryPages.tsx').then((m) => ({ default: m.TermsPage })),
);
const AppointmentBookingPage = lazy(() =>
  import('@/src/components/public/AppointmentsAndContactPages.tsx').then((m) => ({
    default: m.AppointmentBookingPage,
  })),
);
const ContactPage = lazy(() =>
  import('@/src/components/public/AppointmentsAndContactPages.tsx').then((m) => ({
    default: m.ContactPage,
  })),
);
const ServicesIndexPage = lazy(() =>
  import('@/src/components/public/ServicesPages.tsx').then((m) => ({ default: m.ServicesIndexPage })),
);
const ServiceDetailPage = lazy(() =>
  import('@/src/components/public/ServicesPages.tsx').then((m) => ({ default: m.ServiceDetailPage })),
);
const OnCallPage = lazy(() =>
  import('@/src/components/public/OnCallPage.tsx').then((m) => ({ default: m.OnCallPage })),
);
const ShopPage = lazy(() =>
  import('@/src/components/public/ShopAndBlogPages.tsx').then((m) => ({ default: m.ShopPage })),
);
const BlogPage = lazy(() =>
  import('@/src/components/public/ShopAndBlogPages.tsx').then((m) => ({ default: m.BlogPage })),
);
const DoctorPortfolioPage = lazy(() =>
  import('@/src/components/public/DoctorPortfolioPage.tsx').then((m) => ({
    default: m.DoctorPortfolioPage,
  })),
);
const PortalShell = lazy(() =>
  import('@/src/components/portal/PortalShell.tsx').then((m) => ({ default: m.PortalShell })),
);
const CustomerPortalShell = lazy(() =>
  import('@/src/components/customer/CustomerPortalShell.tsx').then((m) => ({
    default: m.CustomerPortalShell,
  })),
);

const EMPTY_SETTINGS: PublicSiteSettings = {
  openingHours: null,
  facebookUrl: null,
  instagramUrl: null,
  xUrl: null,
  linkedinUrl: null,
  doctorPortraitUrl: null,
  doctorBioOverride: null,
};

const isUnder = (pathname: string, base: string) =>
  pathname === base || pathname.startsWith(`${base}/`);

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function PageLoading() {
  return (
    // As tall as the window, so the footer does not jump when the page arrives.
    <div className="flex min-h-screen items-center justify-center" role="status">
      <span className="h-8 w-8 animate-spin rounded-full border-2 border-sage-300 border-t-forest-800" />
      <span className="sr-only">Loading</span>
    </div>
  );
}

function AppContent() {
  const { firebaseUser } = useAuth();
  const { pendingCount, failedCount, isSyncing } = useSyncStatus();
  const { pathname, params } = useLocation();
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [testimonials, setTestimonials] = useState<TestimonialRow[]>([]);
  const [settings, setSettings] = useState<PublicSiteSettings>(EMPTY_SETTINGS);

  const isCustomerArea =
    isUnder(pathname, '/customer') || pathname === '/register' || pathname === '/login';
  const isPortal = isUnder(pathname, '/portal');
  const isPublicSite = !isCustomerArea && !isPortal;

  const loadPublicData = useCallback(async () => {
    const load = async <T,>(url: string): Promise<T | null> => {
      try {
        const res = await fetch(url);
        return res.ok ? ((await res.json()) as T) : null;
      } catch {
        return null; // Offline: the page shows what it has.
      }
    };
    const [catalog, feedback, site] = await Promise.all([
      load<{ products: PublicProduct[] }>('/api/public/catalog'),
      load<{ testimonials: TestimonialRow[] }>('/api/public/testimonials'),
      load<{ settings: PublicSiteSettings }>('/api/public/settings'),
    ]);
    if (catalog) setProducts(catalog.products);
    if (feedback) setTestimonials(feedback.testimonials);
    if (site) setSettings(site.settings);
  }, []);

  useEffect(() => {
    if (isPublicSite) void loadPublicData();
  }, [isPublicSite, loadPublicData]);

  const renderPublicPage = (): ReactNode => {
    if (pathname.startsWith('/services/')) {
      return (
        <ServiceDetailPage slug={decodeSegment(pathname.slice('/services/'.length))} onNavigate={navigate} />
      );
    }
    if (pathname.startsWith('/blog/')) {
      return <BlogPage slug={decodeSegment(pathname.slice('/blog/'.length))} onNavigate={navigate} />;
    }
    switch (pathname) {
      case '/':
        return <HomePage products={products} testimonials={testimonials} settings={settings} />;
      case '/about':
        return <AboutPage />;
      case '/veterinarian':
        return <DoctorPortfolioPage settings={settings} />;
      case '/services':
        return <ServicesIndexPage />;
      case '/on-call':
        return <OnCallPage />;
      case '/shop':
        return <ShopPage initialCategory={params.get('category') ?? 'all'} />;
      case '/blog':
        return <BlogPage onNavigate={navigate} />;
      case '/book':
        return params.get('mode') === 'on-call' ? (
          <OnCallPage />
        ) : (
          <AppointmentBookingPage initialService={params.get('service') ?? undefined} onNavigate={navigate} />
        );
      case '/contact':
        return <ContactPage settings={settings} />;
      case '/privacy':
        return <PrivacyPage />;
      case '/terms':
        return <TermsPage />;
      default:
        return <NotFoundPage path={pathname} />;
    }
  };

  let page: ReactNode;
  if (isCustomerArea) {
    const mode = params.get('mode');
    const wantsRegistration =
      pathname === '/register' || pathname === '/customer/register' || mode === 'register';
    page = (
      <CustomerPortalShell
        initialAuthMode={wantsRegistration ? 'register' : mode === 'reset' ? 'reset' : 'login'}
        onBackToPublic={() => navigate('/')}
        onGoToStaffPortal={() => navigate('/portal')}
        onNavigate={navigate}
      />
    );
  } else if (isPortal) {
    page = <PortalShell />;
  } else {
    page = (
      <SiteLayout currentPath={pathname} isAuthenticated={Boolean(firebaseUser)} settings={settings}>
        <Suspense fallback={<PageLoading />}>
          <div key={pathname} className="animate-page">
            {renderPublicPage()}
          </div>
        </Suspense>
      </SiteLayout>
    );
  }

  return (
    <>
      <Suspense fallback={<PageLoading />}>{page}</Suspense>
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
