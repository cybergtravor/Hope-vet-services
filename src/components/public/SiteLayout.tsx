/**
 * @fileoverview Shared public website layout (`SiteLayout`) and inline SVG `BrandLogo`.
 *
 * Renders the top contact bar, responsive sticky header navigation, mobile drawer,
 * PWA install button, WhatsApp/call actions, and multi-column footer using business
 * details from `src/config/business.ts` and dynamic `site_settings` overrides.
 */
import { useState, type ReactNode } from 'react';
import { Menu, MessageCircle, Phone, X } from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { DEFAULT_SERVICE_PAGES } from '@/src/config/services-catalog.ts';
import type { PublicSiteSettings } from '@/src/types/domain.ts';
import { PWAInstallButton } from '@/src/components/shared/PWAInstallButton.tsx';

export interface SiteLayoutProps {
  currentPath: string;
  onNavigate: (path: string) => void;
  onOpenPortal: () => void;
  isAuthenticated: boolean;
  settings: PublicSiteSettings;
  children: ReactNode;
}

const NAV_LINKS = [
  { path: '/', label: 'Home' },
  { path: '/about', label: 'About Us' },
  { path: '/veterinarian', label: 'Our Veterinarian' },
  { path: '/services', label: 'Services' },
  { path: '/shop', label: 'Veterinary Shop' },
  { path: '/blog', label: 'Animal Health Blog' },
  { path: '/contact', label: 'Contact' },
] as const;

export function BrandLogo() {
  return (
    <span className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0">
      <svg
        width="30"
        height="30"
        viewBox="0 0 64 64"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect width="64" height="64" rx="12" fill="#1B4332" />
        <rect
          x="8"
          y="8"
          width="48"
          height="48"
          rx="8"
          stroke="#B88A3B"
          strokeWidth="1.75"
          strokeOpacity="0.65"
        />
        <path d="M28 17h8v11h11v8H36v11h-8V36H17v-8h11V17z" fill="#FAFBF9" />
      </svg>
      <span className="font-display text-base font-bold tracking-tight text-forest-900">
        Hope Veterinary Services
      </span>
    </span>
  );
}

export function SiteLayout({
  currentPath,
  onNavigate,
  onOpenPortal,
  isAuthenticated,
  settings,
  children,
}: SiteLayoutProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleLink = (path: string) => {
    setMobileMenuOpen(false);
    onNavigate(path);
  };

  const socialItems = [
    { label: 'Facebook', url: settings.facebookUrl },
    { label: 'Instagram', url: settings.instagramUrl },
    { label: 'X', url: settings.xUrl },
    { label: 'LinkedIn', url: settings.linkedinUrl },
  ].filter((item): item is { label: string; url: string } => Boolean(item.url));

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink-900">
      {/* Emergency / On-Call utility strip on larger screens */}
      <div className="hidden bg-forest-900 text-white sm:block">
        <div className="mx-auto flex h-9 max-w-7xl items-center justify-between gap-4 px-4 text-xs sm:px-6 lg:px-8">
          <p className="truncate text-sage-100">
            {BUSINESS.location}
            {settings.openingHours ? ` · ${settings.openingHours}` : ''}
          </p>
          <div className="flex items-center gap-5 shrink-0 font-mono tabular-nums">
            <a
              href={BUSINESS.phones[0].href}
              className="inline-flex items-center gap-1.5 text-white hover:text-gold-100 whitespace-nowrap"
            >
              <Phone className="h-3 w-3 text-gold-500" aria-hidden="true" />
              {BUSINESS.phones[0].display}
            </a>
            <a
              href={BUSINESS.phones[1].href}
              className="hidden md:inline-flex items-center gap-1.5 text-sage-100 hover:text-white whitespace-nowrap"
            >
              {BUSINESS.phones[1].display}
            </a>
            <a
              href={BUSINESS.phones[0].whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-gold-100 hover:text-white font-sans font-medium whitespace-nowrap"
            >
              <MessageCircle className="h-3 w-3" aria-hidden="true" />
              WhatsApp
            </a>
            <span className="h-3.5 w-px bg-forest-700" aria-hidden="true" />
            <button
              type="button"
              onClick={() => handleLink('/customer?mode=login')}
              className="font-sans font-medium text-white hover:text-gold-100 hover:underline underline-offset-4 whitespace-nowrap"
            >
              Customer Login
            </button>
            <button
              type="button"
              onClick={() => handleLink('/register')}
              className="font-sans font-semibold text-gold-100 hover:text-white hover:underline underline-offset-4 whitespace-nowrap"
            >
              Create Account
            </button>
          </div>
        </div>
      </div>

      {/* Main Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-sage-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => handleLink('/')}
            className="text-left focus-visible:outline-2 focus-visible:outline-forest-700 rounded-md"
          >
            <BrandLogo />
          </button>

          <nav
            aria-label="Main navigation"
            className="hidden xl:flex items-center gap-3.5 text-sm font-medium text-ink-600"
          >
            {NAV_LINKS.map((link) => {
              const isActive =
                link.path === '/'
                  ? currentPath === '/'
                  : currentPath === link.path || currentPath.startsWith(`${link.path}/`);
              return (
                <button
                  key={link.path}
                  type="button"
                  onClick={() => handleLink(link.path)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'text-forest-900 underline decoration-forest-800 decoration-2 underline-offset-8'
                      : 'hover:text-forest-800'
                  }`}
                >
                  {link.label}
                </button>
              );
            })}
          </nav>

          <div className="hidden xl:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleLink('/customer?mode=login')}
              className="inline-flex h-9 items-center justify-center rounded-md border border-sage-300 bg-white px-2.5 text-xs font-semibold text-forest-900 hover:bg-sage-50 transition-colors whitespace-nowrap shrink-0"
            >
              Customer Login
            </button>
            <button
              type="button"
              onClick={() => handleLink('/register')}
              className="inline-flex h-9 items-center justify-center rounded-md border border-forest-700/30 bg-sage-50 px-2.5 text-xs font-semibold text-forest-900 hover:bg-sage-100 transition-colors whitespace-nowrap shrink-0"
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => handleLink('/on-call')}
              className="inline-flex h-9 items-center gap-1 rounded-md border border-gold-500/50 bg-gold-100/70 px-2.5 text-xs font-semibold text-ink-900 hover:bg-gold-100 transition-colors whitespace-nowrap shrink-0"
            >
              <Phone className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />
              On-Call
            </button>
            <button
              type="button"
              onClick={() => handleLink('/book')}
              className="inline-flex h-9 items-center justify-center rounded-md bg-forest-800 px-3 text-xs font-semibold text-white hover:bg-forest-900 transition-colors whitespace-nowrap shrink-0"
            >
              Book Appointment
            </button>
          </div>

          {/* Compact / Mobile controls */}
          <div className="flex xl:hidden items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleLink('/customer?mode=login')}
              className="hidden sm:inline-flex h-9 items-center justify-center rounded-md border border-sage-300 bg-white px-2.5 text-xs font-semibold text-forest-900 whitespace-nowrap shrink-0"
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => handleLink('/on-call')}
              className="inline-flex h-9 items-center gap-1.5 rounded-md border border-gold-500/50 bg-gold-100/80 px-2.5 text-xs font-semibold text-ink-900 whitespace-nowrap shrink-0"
            >
              <Phone className="h-3.5 w-3.5 text-gold-600" aria-hidden="true" />
              <span className="hidden sm:inline">On-Call</span>
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((open) => !open)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex h-10 w-10 items-center justify-center rounded-md border border-sage-200 text-ink-900 hover:bg-sage-50"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-sage-200 bg-white px-4 py-4 shadow-sm xl:hidden">
            <nav aria-label="Mobile navigation" className="grid gap-1 sm:grid-cols-2">
              {NAV_LINKS.map((link) => {
                const isActive =
                  link.path === '/'
                    ? currentPath === '/'
                    : currentPath === link.path || currentPath.startsWith(`${link.path}/`);
                return (
                  <button
                    key={link.path}
                    type="button"
                    onClick={() => handleLink(link.path)}
                    className={`rounded-md px-3 py-2.5 text-left text-sm font-medium ${
                      isActive
                        ? 'bg-sage-100 text-forest-900'
                        : 'text-ink-700 hover:bg-sage-50'
                    }`}
                  >
                    {link.label}
                  </button>
                );
              })}
            </nav>
            <div className="mt-4 grid gap-2 border-t border-sage-100 pt-4 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => handleLink('/book')}
                className="rounded-md bg-forest-800 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-forest-900"
              >
                Book Veterinary Appointment
              </button>
              <button
                type="button"
                onClick={() => handleLink('/on-call')}
                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-gold-500/50 bg-gold-100/70 px-4 py-2.5 text-sm font-semibold text-ink-900 hover:bg-gold-100"
              >
                <Phone className="h-4 w-4 text-gold-600" aria-hidden="true" />
                Request On-Call Visit
              </button>
              <button
                type="button"
                onClick={() => handleLink('/customer?mode=login')}
                className="rounded-md border border-sage-300 bg-white px-4 py-2.5 text-center text-sm font-semibold text-forest-900 hover:bg-sage-50"
              >
                Customer Login
              </button>
              <button
                type="button"
                onClick={() => handleLink('/register')}
                className="rounded-md border border-forest-700/30 bg-sage-50 px-4 py-2.5 text-center text-sm font-semibold text-forest-900 hover:bg-sage-100"
              >
                Create Customer Account
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-sage-100 pt-3 text-xs text-ink-600">
              <div className="flex items-center gap-4">
                <a
                  href={BUSINESS.phones[0].whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-forest-800 hover:underline underline-offset-4"
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  WhatsApp
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenPortal();
                  }}
                  className="font-medium text-ink-600 hover:underline underline-offset-4"
                >
                  {isAuthenticated ? 'Staff Portal' : 'Staff Sign In'}
                </button>
              </div>
              <span className="font-mono tabular-nums">{BUSINESS.phones[0].display}</span>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      {/* Comprehensive Footer */}
      <footer className="border-t border-sage-200 bg-forest-950 text-sage-100">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
          <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-4">
            {/* Brand & Official Contact */}
            <div>
              <p className="font-display text-lg font-bold text-white">
                {BUSINESS.name}
              </p>
              <p className="mt-3 text-sm leading-relaxed text-sage-200">
                {BUSINESS.location}
              </p>
              <div className="mt-4 space-y-2 text-sm font-mono tabular-nums">
                {BUSINESS.phones.map((phone) => (
                  <div key={phone.raw} className="flex items-center gap-3">
                    <a
                      href={phone.href}
                      className="text-white hover:text-gold-100 hover:underline underline-offset-4"
                    >
                      {phone.display}
                    </a>
                    <a
                      href={phone.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-sans text-xs text-gold-100 hover:underline underline-offset-4"
                    >
                      WhatsApp
                    </a>
                  </div>
                ))}
              </div>
              {settings.openingHours && (
                <p className="mt-4 text-xs text-sage-200">
                  Hours: {settings.openingHours}
                </p>
              )}
              {socialItems.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-3 text-xs">
                  {socialItems.map((s) => (
                    <a
                      key={s.label}
                      href={s.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sage-100 hover:text-white underline underline-offset-4"
                    >
                      {s.label}
                    </a>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Links */}
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Quick Links
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm text-sage-200">
                {NAV_LINKS.map((link) => (
                  <li key={link.path}>
                    <button
                      type="button"
                      onClick={() => handleLink(link.path)}
                      className="hover:text-white hover:underline underline-offset-4"
                    >
                      {link.label}
                    </button>
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    onClick={() => handleLink('/book')}
                    className="hover:text-white hover:underline underline-offset-4"
                  >
                    Book Appointment
                  </button>
                </li>
              </ul>
            </div>

            {/* Services */}
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Veterinary Services
              </h2>
              <ul className="mt-4 space-y-2.5 text-sm text-sage-200">
                {DEFAULT_SERVICE_PAGES.slice(0, 7).map((service) => (
                  <li key={service.slug}>
                    <button
                      type="button"
                      onClick={() => handleLink(`/services/${service.slug}`)}
                      className="text-left hover:text-white hover:underline underline-offset-4"
                    >
                      {service.title}
                    </button>
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    onClick={() => handleLink('/on-call')}
                    className="text-left text-gold-100 hover:text-white hover:underline underline-offset-4"
                  >
                    On-Call Veterinary Services
                  </button>
                </li>
              </ul>
            </div>

            {/* Portal & Policies */}
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Access & Policies
              </h2>
              <div className="mt-4 space-y-3 text-sm text-sage-200">
                <div className="space-y-2">
                  <div>
                    <button
                      type="button"
                      onClick={() => handleLink('/customer?mode=login')}
                      className="text-white font-semibold hover:text-gold-100 hover:underline underline-offset-4"
                    >
                      Customer Login (My Animals)
                    </button>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={() => handleLink('/register')}
                      className="text-gold-100 font-medium hover:text-white hover:underline underline-offset-4"
                    >
                      Create Customer Account
                    </button>
                  </div>
                  <div>
                    <button
                      type="button"
                      onClick={onOpenPortal}
                      className="text-sage-200 text-xs hover:text-white hover:underline underline-offset-4"
                    >
                      {isAuthenticated ? 'Open Staff Management Portal' : 'Staff Portal Sign In'}
                    </button>
                  </div>
                </div>
                <div className="pt-1">
                  <PWAInstallButton compact />
                </div>
                <div className="flex flex-col items-start gap-2 pt-3 border-t border-forest-700 text-xs">
                  <button
                    type="button"
                    onClick={() => handleLink('/privacy')}
                    className="hover:text-white hover:underline underline-offset-4"
                  >
                    Privacy Policy
                  </button>
                  <button
                    type="button"
                    onClick={() => handleLink('/terms')}
                    className="hover:text-white hover:underline underline-offset-4"
                  >
                    Terms & Conditions
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-12 flex flex-col gap-3 border-t border-forest-700 pt-6 text-xs text-sage-300 sm:flex-row sm:items-center sm:justify-between">
            <p>© {new Date().getFullYear()} {BUSINESS.name}. All rights reserved.</p>
            <p>Abaita Ababiri, Entebbe Road, Uganda</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
