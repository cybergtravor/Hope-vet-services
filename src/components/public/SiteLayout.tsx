/**
 * @fileoverview Frame of the public website: contact strip, navigation, page, footer.
 * Contact details come from `src/config/business.ts`; opening hours and social links come
 * from the website settings staff edit in the portal.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MapPin, Menu, MessageCircle, Phone, X } from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { Link } from '@/src/lib/router.tsx';
import { cn } from '@/src/lib/utils.ts';
import { buttonVariants } from '@/src/components/ui/button.tsx';
import type { PublicSiteSettings } from '@/src/types/domain.ts';
import { PWAInstallButton } from '@/src/components/shared/PWAInstallButton.tsx';

const NAV_LINKS = [
  { path: '/services', label: 'Services' },
  { path: '/veterinarian', label: 'Our vet' },
  { path: '/shop', label: 'Shop' },
  { path: '/blog', label: 'Animal health advice' },
  { path: '/about', label: 'About' },
  { path: '/contact', label: 'Contact' },
] as const;

const SIGN_IN_PATH = '/customer?mode=login';

const isCurrent = (currentPath: string, path: string) =>
  currentPath === path || currentPath.startsWith(`${path}/`);

export function BrandLogo({ inverted = false }: { inverted?: boolean }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap">
      <svg width="32" height="32" viewBox="0 0 64 64" fill="none" aria-hidden="true" className="shrink-0">
        <rect width="64" height="64" rx="14" fill={inverted ? '#FAFBF9' : '#1B4332'} />
        <path
          d="M28 15h8v13h13v8H36v13h-8V36H15v-8h13V15z"
          fill={inverted ? '#1B4332' : '#FAFBF9'}
        />
      </svg>
      <span
        className={cn(
          'font-display text-[15px] font-bold tracking-tight sm:text-base',
          inverted ? 'text-white' : 'text-forest-900',
        )}
      >
        {BUSINESS.name}
      </span>
    </span>
  );
}

export function SiteLayout({
  currentPath,
  isAuthenticated,
  settings,
  children,
}: {
  currentPath: string;
  isAuthenticated: boolean;
  settings: PublicSiteSettings;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => setMenuOpen(false), [currentPath]);

  useEffect(() => {
    if (!menuOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [menuOpen]);

  const [mainPhone, secondPhone] = BUSINESS.phones;
  const accountLabel = isAuthenticated ? 'My account' : 'Sign in';

  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink-900">
      <a
        href="#content"
        className="sr-only z-50 rounded-md bg-white px-4 py-2 font-medium text-forest-900 focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>

      <div className="hidden bg-forest-900 text-sm text-white md:block">
        <div className="mx-auto flex h-10 max-w-7xl items-center justify-between gap-6 px-4 sm:px-6 lg:px-8">
          <p className="flex min-w-0 items-center gap-2 text-sage-100">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-gold-400" aria-hidden="true" />
            <span className="truncate">
              {BUSINESS.streetAddress}
              {settings.openingHours ? ` · ${settings.openingHours}` : ''}
            </span>
          </p>
          <div className="flex shrink-0 items-center gap-5 tabular-nums">
            <a href={mainPhone.href} className="inline-flex items-center gap-1.5 font-medium hover:underline underline-offset-4">
              <Phone className="h-3.5 w-3.5 text-gold-400" aria-hidden="true" />
              {mainPhone.display}
            </a>
            <a href={secondPhone.href} className="hidden text-sage-100 hover:text-white hover:underline underline-offset-4 lg:inline">
              {secondPhone.display}
            </a>
            <a
              href={mainPhone.whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-medium hover:underline underline-offset-4"
            >
              <MessageCircle className="h-3.5 w-3.5 text-gold-400" aria-hidden="true" />
              WhatsApp
            </a>
          </div>
        </div>
      </div>

      <header className="sticky top-0 z-40 border-b border-sage-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link to="/" aria-label={`${BUSINESS.name}, home`} className="rounded-md">
            <BrandLogo />
          </Link>

          <nav aria-label="Main" className="hidden items-center gap-5 text-sm font-medium lg:flex xl:gap-7">
            {NAV_LINKS.map((link) => (
              <Link
                key={link.path}
                to={link.path}
                aria-current={isCurrent(currentPath, link.path) ? 'page' : undefined}
                className="relative whitespace-nowrap py-2 text-ink-700 transition-colors after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:origin-left after:scale-x-0 after:bg-forest-700 after:transition-transform after:duration-200 hover:text-forest-900 hover:after:scale-x-100 aria-[current=page]:text-forest-900 aria-[current=page]:after:scale-x-100"
              >
                {link.label}
              </Link>
            ))}
          </nav>

          <div className="hidden shrink-0 items-center gap-2 lg:flex">
            <Link to={SIGN_IN_PATH} className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'text-sm' })}>
              {accountLabel}
            </Link>
            <Link to="/book" className={buttonVariants({ size: 'sm', className: 'text-sm' })}>
              Book a visit
            </Link>
          </div>

          <div className="flex shrink-0 items-center gap-2 lg:hidden">
            <a
              href={mainPhone.href}
              aria-label={`Call the clinic on ${mainPhone.display}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md text-forest-800 hover:bg-sage-100"
            >
              <Phone className="h-5 w-5" aria-hidden="true" />
            </a>
            <button
              ref={menuButton}
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-controls="site-menu"
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-sage-200 text-ink-900 hover:bg-sage-50"
            >
              {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <div
            id="site-menu"
            className="max-h-[calc(100dvh-4rem)] animate-page overflow-y-auto border-t border-sage-200 bg-white px-4 pb-6 pt-2 lg:hidden"
          >
            <nav aria-label="Main">
              <ul className="divide-y divide-sage-100">
                {NAV_LINKS.map((link) => (
                  <li key={link.path}>
                    <Link
                      to={link.path}
                      aria-current={isCurrent(currentPath, link.path) ? 'page' : undefined}
                      className="block py-3.5 text-base font-medium text-ink-900 aria-[current=page]:text-forest-700"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              <Link to="/book" className={buttonVariants({ size: 'lg' })}>
                Book a visit
              </Link>
              <Link to="/on-call" className={buttonVariants({ variant: 'gold', size: 'lg' })}>
                Get urgent help
              </Link>
              <Link to={SIGN_IN_PATH} className={buttonVariants({ variant: 'outline', size: 'lg' })}>
                {accountLabel}
              </Link>
              <a
                href={mainPhone.whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: 'outline', size: 'lg' })}
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                WhatsApp
              </a>
            </div>
          </div>
        )}
      </header>

      <main id="content" className="flex-1">
        {children}
      </main>

      <SiteFooter settings={settings} isAuthenticated={isAuthenticated} />
    </div>
  );
}

const footerLink = 'text-sage-200 transition-colors hover:text-white hover:underline underline-offset-4';

function SiteFooter({
  settings,
  isAuthenticated,
}: {
  settings: PublicSiteSettings;
  isAuthenticated: boolean;
}) {
  const social = [
    { label: 'Facebook', url: settings.facebookUrl },
    { label: 'Instagram', url: settings.instagramUrl },
    { label: 'X', url: settings.xUrl },
    { label: 'LinkedIn', url: settings.linkedinUrl },
  ].filter((item): item is { label: string; url: string } => Boolean(item.url));

  const groups = [
    {
      title: 'Animal care',
      links: [
        { to: '/services', label: 'All services' },
        { to: '/book', label: 'Book a visit' },
        { to: '/on-call', label: 'Urgent and on-call help' },
        { to: '/shop', label: 'Veterinary shop' },
        { to: '/blog', label: 'Animal health advice' },
      ],
    },
    {
      title: 'The clinic',
      links: [
        { to: '/about', label: 'About us' },
        { to: '/veterinarian', label: 'Our vet' },
        { to: '/contact', label: 'Contact and directions' },
      ],
    },
    {
      title: 'Your account',
      links: [
        { to: SIGN_IN_PATH, label: isAuthenticated ? 'My account' : 'Customer sign in' },
        { to: '/register', label: 'Create an account' },
        { to: '/portal', label: 'Staff sign in' },
      ],
    },
  ];

  return (
    <footer className="bg-forest-950 text-sage-100">
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div>
            <BrandLogo inverted />
            <address className="mt-5 space-y-2 text-sm not-italic leading-relaxed text-sage-200">
              <p>{BUSINESS.location}</p>
              {BUSINESS.phones.map((phone) => (
                <p key={phone.raw} className="tabular-nums">
                  <a href={phone.href} className="font-medium text-white hover:underline underline-offset-4">
                    {phone.display}
                  </a>
                </p>
              ))}
              {settings.openingHours && <p>Open: {settings.openingHours}</p>}
            </address>
            {social.length > 0 && (
              <ul className="mt-5 flex flex-wrap gap-4 text-sm">
                {social.map((item) => (
                  <li key={item.label}>
                    <a href={item.url} target="_blank" rel="noopener noreferrer" className={footerLink}>
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-6">
              <PWAInstallButton compact />
            </div>
          </div>

          {groups.map((group) => (
            <nav key={group.title} aria-label={group.title}>
              <h2 className="font-display text-sm font-semibold text-white">{group.title}</h2>
              <ul className="mt-4 space-y-2.5 text-sm">
                {group.links.map((link) => (
                  <li key={link.to}>
                    <Link to={link.to} className={footerLink}>
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-forest-700 pt-6 text-sm text-sage-300 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {BUSINESS.name}
          </p>
          <p className="flex gap-5">
            <Link to="/privacy" className={footerLink}>
              Privacy
            </Link>
            <Link to="/terms" className={footerLink}>
              Terms
            </Link>
          </p>
        </div>
      </div>
    </footer>
  );
}
