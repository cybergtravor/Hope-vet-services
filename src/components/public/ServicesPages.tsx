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
import { Link } from '@/src/lib/router.tsx';
import { PageHeader } from './PageHeader.tsx';
import { Button, buttonVariants } from '@/src/components/ui/button.tsx';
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

export function ServicesIndexPage() {
  usePageSeo({
    title: 'Veterinary services in Entebbe | Hope Veterinary Services',
    description:
      'Consultations, pet care, cattle, goat, sheep, poultry and pig healthcare, vaccination, deworming, farm visits and on-call help around Entebbe.',
    path: '/services',
  });

  const { services } = useMergedServices();

  return (
    <div>
      <PageHeader
        title="Our services"
        description="Choose a service to see which animals it covers, what happens during the visit and when to call."
      />
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {services.map((service) => (
            <Link key={service.slug} to={`/services/${service.slug}`} className="group block rounded-2xl">
              <div className="overflow-hidden rounded-2xl bg-sage-100">
                <SafeImage
                  src={service.imageUrl}
                  alt=""
                  className="aspect-[3/2] w-full transition-transform duration-500 group-hover:scale-[1.04]"
                  sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                  fallbackTitle={service.title}
                />
              </div>
              <h2 className="mt-4 flex items-center gap-2 font-display text-xl font-semibold text-ink-900 group-hover:text-forest-800">
                {service.title}
                <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1" aria-hidden="true" />
              </h2>
              <p className="mt-1.5 text-base leading-relaxed text-ink-600">{service.summary}</p>
            </Link>
          ))}
        </div>

        <div className="mt-16 flex flex-col gap-6 rounded-2xl bg-forest-900 p-6 text-white sm:p-10 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight">Is it urgent?</h2>
            <p className="mt-2 text-lg leading-relaxed text-sage-100">
              Call the clinic first. If you cannot get through, send an on-call request and we will call you back.
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-3 sm:flex-row">
            <a href={BUSINESS.phones[0].href} className={buttonVariants({ size: 'lg', className: 'bg-white tabular-nums text-forest-900 hover:bg-sage-100' })}>
              <Phone className="h-4 w-4" aria-hidden="true" />
              {BUSINESS.phones[0].display}
            </a>
            <Link to="/on-call" className={buttonVariants({ size: 'lg', className: 'border border-sage-300/50 bg-transparent hover:bg-forest-800' })}>
              Send a request
            </Link>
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
          All services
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
            All services
          </button>

          <div className="mt-6 grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-6">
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
                  {isOnCall ? 'Get urgent help' : 'Book this service'}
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
                About this service
              </h2>
              <p className="mt-4 whitespace-pre-line text-base leading-relaxed text-ink-700">
                {service.description}
              </p>
            </div>

            {service.whatToExpect.length > 0 && (
              <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
                <h2 className="font-display text-xl font-semibold text-ink-900">
                  What to expect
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
                  When to call the vet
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
                <span className="font-semibold text-ink-900">Before you treat at home:</span>{' '}
                this page is general information and does not replace an examination. Do not give
                prescription medicines unless a vet has told you to.
              </p>
            </div>
          </div>

          {/* Contact Sidebar */}
          <aside className="space-y-6 lg:col-span-4">
            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Talk to the clinic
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
                  {isOnCall ? 'Send an on-call request' : 'Book this service'}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => onNavigate('/on-call')}
                >
                  Get urgent help
                </Button>
              </div>
            </div>
          </aside>
        </div>

        {/* Related Services */}
        {relatedServices.length > 0 && (
          <div className="mt-16 border-t border-sage-200 pt-12">
            <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
              Related services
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
