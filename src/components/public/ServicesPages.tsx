/**
 * @fileoverview Public veterinary services index (`/services`) and individual service
 * detail pages (`/services/:slug`). Fetches live CMS-managed content from
 * `/api/public/services` and falls back seamlessly to `DEFAULT_SERVICE_PAGES` offline.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  MessageCircle,
  Phone,
  ShieldAlert,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { DEFAULT_SERVICE_PAGES } from '@/src/config/services-catalog.ts';
import type { ServicePageContent } from '@/src/types/domain.ts';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

function useMergedServices() {
  const [cmsServices, setCmsServices] = useState<ServicePageContent[] | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/public/services')
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { services: ServicePageContent[] };
      })
      .then((data) => {
        if (!cancelled && data?.services) {
          setCmsServices(data.services);
        }
      })
      .catch(() => {
        // Fallback smoothly to verified default services offline
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const services = useMemo(() => {
    if (!cmsServices || cmsServices.length === 0) {
      return DEFAULT_SERVICE_PAGES;
    }
    const bySlug = new Map<string, ServicePageContent>();
    for (const def of DEFAULT_SERVICE_PAGES) {
      bySlug.set(def.slug, def);
    }
    for (const row of cmsServices) {
      bySlug.set(row.slug, row);
    }
    return Array.from(bySlug.values())
      .filter((s) => s.isPublished)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }, [cmsServices]);

  return { services, loading };
}

export function ServicesIndexPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  usePageSeo({
    title: 'Veterinary Services in Entebbe | Hope Veterinary Services',
    description:
      'Explore 12 veterinary services including consultations, pet care, cattle, goat, sheep, poultry and pig healthcare, vaccination, deworming, treatment, farm visits, and on-call care in Entebbe.',
    path: '/services',
  });

  const { services } = useMergedServices();

  return (
    <div>
      <section className="border-b border-sage-200 bg-sage-50/70 py-14 lg:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-xs font-medium text-forest-700">Veterinary Services</p>
              <h1 className="mt-2 max-w-3xl font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
                Clinical care, preventive medicine, and mobile farm services.
              </h1>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-600">
                Select any service below to see which animals are covered, what to expect during a
                visit, and when to contact a veterinarian.
              </p>
            </div>
            <Button
              type="button"
              variant="gold"
              size="lg"
              onClick={() => onNavigate('/on-call')}
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Request On-Call Service
            </Button>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-3">
          {services.map((service, idx) => (
            <article
              key={service.slug}
              className="group flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white transition-colors hover:border-forest-700/40"
            >
              <button
                type="button"
                onClick={() => onNavigate(`/services/${service.slug}`)}
                className="aspect-[4/3] w-full overflow-hidden bg-sage-100 text-left focus-visible:outline-2 focus-visible:outline-forest-700"
              >
                <SafeImage
                  src={service.imageUrl}
                  alt={service.title}
                  className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
                  fallbackTitle={service.title}
                />
              </button>
              <div className="flex flex-1 flex-col p-6">
                <p className="font-mono text-xs text-ink-500 tabular-nums">
                  {String(idx + 1).padStart(2, '0')} · {service.category}
                </p>
                <h2 className="mt-2 font-display text-xl font-semibold text-ink-900">
                  <button
                    type="button"
                    onClick={() => onNavigate(`/services/${service.slug}`)}
                    className="text-left hover:text-forest-800"
                  >
                    {service.title}
                  </button>
                </h2>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-ink-600">
                  {service.summary}
                </p>
                <p className="mt-3 text-xs text-ink-500">
                  <span className="font-medium text-ink-700">Animals:</span> {service.animalsCovered}
                </p>
                <div className="mt-5 flex items-center justify-between border-t border-sage-100 pt-4">
                  <button
                    type="button"
                    onClick={() => onNavigate(`/services/${service.slug}`)}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                  >
                    View service details
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>

        {/* Dedicated On-Call Banner */}
        <div className="mt-16 flex flex-col gap-6 rounded-lg border border-gold-500/40 bg-gold-100/50 p-6 sm:p-8 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-gold-700">Urgent Veterinary Assistance</p>
            <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-ink-900">
              Need an on-call veterinarian for a sick animal or farm emergency?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink-700">
              Call us directly on{' '}
              <span className="font-mono font-semibold tabular-nums">{BUSINESS.phones[0].display}</span>{' '}
              or{' '}
              <span className="font-mono font-semibold tabular-nums">{BUSINESS.phones[1].display}</span>{' '}
              for immediate discussion, or submit a structured on-call request online.
            </p>
          </div>
          <div className="flex flex-wrap gap-3 shrink-0">
            <Button type="button" variant="gold" onClick={() => onNavigate('/on-call')}>
              Go to On-Call Request
            </Button>
            <a
              href={BUSINESS.phones[0].href}
              className="inline-flex h-10 items-center gap-2 rounded-md border border-sage-300 bg-white px-4 text-sm font-medium text-forest-900 hover:bg-sage-50"
            >
              <Phone className="h-4 w-4" aria-hidden="true" />
              Call Now
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}

export function ServiceDetailPage({
  slug,
  onNavigate,
}: {
  slug: string;
  onNavigate: (path: string) => void;
}) {
  const { services } = useMergedServices();
  const service = services.find((s) => s.slug === slug);

  usePageSeo({
    title: service
      ? `${service.title} | Hope Veterinary Services Entebbe`
      : 'Veterinary Service | Hope Veterinary Services',
    description:
      service?.summary ??
      'Veterinary care and farm services provided by Hope Veterinary Services in Abaita Ababiri, Entebbe, Uganda.',
    path: `/services/${slug}`,
  });

  if (!service) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('/services')}
          className="inline-flex items-center gap-2 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to All Services
        </button>
        <div className="mt-8 rounded-lg border border-sage-200 bg-white p-8">
          <h1 className="font-display text-2xl font-bold text-ink-900">Service not found</h1>
          <p className="mt-2 text-sm text-ink-600">
            This service page is unavailable or may have been moved. Browse all veterinary services
            for current information.
          </p>
        </div>
      </div>
    );
  }

  const relatedServices = service.relatedSlugs
    .map((relSlug) => services.find((s) => s.slug === relSlug))
    .filter((s): s is ServicePageContent => Boolean(s));

  const isOnCall = service.slug === 'on-call-veterinary-services';

  return (
    <div>
      {/* Header */}
      <section className="border-b border-sage-200 bg-sage-50/70 py-10 lg:py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => onNavigate('/services')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            All Veterinary Services
          </button>

          <div className="mt-6 grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-6">
              <p className="text-xs font-medium text-forest-700">{service.category}</p>
              <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
                {service.title}
              </h1>
              <p className="mt-4 text-base leading-relaxed text-ink-600">{service.summary}</p>
              <p className="mt-4 text-sm text-ink-700">
                <span className="font-semibold text-ink-900">Animals covered:</span>{' '}
                {service.animalsCovered}
              </p>
              <div className="mt-7 flex flex-wrap gap-3">
                <Button
                  type="button"
                  size="lg"
                  variant={isOnCall ? 'gold' : 'default'}
                  onClick={() =>
                    onNavigate(
                      isOnCall
                        ? '/on-call'
                        : `/book?service=${encodeURIComponent(service.title)}`,
                    )
                  }
                >
                  {isOnCall ? (
                    <Phone className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Calendar className="h-4 w-4" aria-hidden="true" />
                  )}
                  {isOnCall ? 'Request On-Call Assistance' : 'Request Appointment'}
                </Button>
                <a
                  href={BUSINESS.phones[0].href}
                  className="inline-flex h-11 items-center gap-2 rounded-md border border-sage-300 bg-white px-5 text-sm font-medium text-forest-900 hover:bg-sage-50"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  {BUSINESS.phones[0].display}
                </a>
              </div>
            </div>
            <div className="lg:col-span-6">
              <div className="aspect-[4/3] overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
                <SafeImage
                  src={service.imageUrl}
                  alt={service.title}
                  className="h-full w-full"
                  fallbackTitle={service.title}
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-12 lg:grid-cols-12">
          <div className="space-y-10 lg:col-span-8">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                Service Overview
              </h2>
              <p className="mt-4 whitespace-pre-line text-base leading-relaxed text-ink-700">
                {service.description}
              </p>
            </div>

            {service.whatToExpect.length > 0 && (
              <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
                <h2 className="font-display text-xl font-semibold text-ink-900">
                  What Customers Can Expect
                </h2>
                <ul className="mt-4 space-y-3 text-sm text-ink-700">
                  {service.whatToExpect.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-forest-700"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {service.whenToSeekHelp.length > 0 && (
              <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
                <h2 className="font-display text-xl font-semibold text-ink-900">
                  When to Seek Veterinary Assistance
                </h2>
                <ul className="mt-4 space-y-3 text-sm text-ink-700">
                  {service.whenToSeekHelp.map((item) => (
                    <li key={item} className="flex items-start gap-2.5">
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0 text-gold-600"
                        aria-hidden="true"
                      />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Responsible veterinary safety guidance */}
            <div className="flex items-start gap-3 rounded-lg border border-sage-300 bg-sage-50 p-5 text-sm text-ink-700">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-forest-800" aria-hidden="true" />
              <p className="leading-relaxed">
                <span className="font-semibold text-ink-900">Responsible Veterinary Care:</span>{' '}
                Information on this page is for general awareness and does not replace a physical
                examination. Please do not administer prescription veterinary medicines without
                appropriate veterinary direction.
              </p>
            </div>
          </div>

          {/* Contact Sidebar */}
          <aside className="space-y-6 lg:col-span-4">
            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Contact Hope Veterinary Services
              </h2>
              <p className="mt-2 text-sm text-ink-600">{BUSINESS.location}</p>
              <div className="mt-5 space-y-3">
                {BUSINESS.phones.map((phone) => (
                  <div
                    key={phone.raw}
                    className="flex items-center justify-between gap-2 rounded-md border border-sage-200 bg-sage-50/70 px-3.5 py-2.5"
                  >
                    <a
                      href={phone.href}
                      className="font-mono text-sm font-medium text-forest-900 hover:underline underline-offset-4 tabular-nums"
                    >
                      {phone.display}
                    </a>
                    <a
                      href={phone.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-forest-800 hover:underline underline-offset-4"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      WhatsApp
                    </a>
                  </div>
                ))}
              </div>
              <div className="mt-5 space-y-2.5">
                <Button
                  type="button"
                  className="w-full"
                  onClick={() =>
                    onNavigate(
                      isOnCall
                        ? '/on-call'
                        : `/book?service=${encodeURIComponent(service.title)}`,
                    )
                  }
                >
                  {isOnCall ? 'Open On-Call Request Form' : 'Book This Service'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => onNavigate('/on-call')}
                >
                  Urgent On-Call Help
                </Button>
              </div>
            </div>
          </aside>
        </div>

        {/* Related Services */}
        {relatedServices.length > 0 && (
          <div className="mt-16 border-t border-sage-200 pt-12">
            <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
              Related Veterinary Services
            </h2>
            <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {relatedServices.map((rel) => (
                <article
                  key={rel.slug}
                  className="flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white"
                >
                  <div className="aspect-[16/10] w-full overflow-hidden bg-sage-100">
                    <SafeImage
                      src={rel.imageUrl}
                      alt={rel.title}
                      className="h-full w-full"
                      fallbackTitle={rel.title}
                    />
                  </div>
                  <div className="flex flex-1 flex-col p-5">
                    <p className="text-xs text-ink-500">{rel.category}</p>
                    <h3 className="mt-1 font-display text-lg font-semibold text-ink-900">
                      {rel.title}
                    </h3>
                    <p className="mt-2 flex-1 text-sm text-ink-600">{rel.summary}</p>
                    <button
                      type="button"
                      onClick={() => onNavigate(`/services/${rel.slug}`)}
                      className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                    >
                      Learn more
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
