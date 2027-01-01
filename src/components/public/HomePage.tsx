/**
 * @fileoverview Public homepage (`/`) for Hope Veterinary Services.
 *
 * Displays the hero showcase, core veterinary service highlights, veterinarian
 * introduction (`Mukisa Isa`), featured public shop supplies, approved client
 * testimonials (hidden if none are approved), "Why Choose Us" section, and inline
 * consultation/farm-visit request form.
 */
import {
  ArrowRight,
  Calendar,
  MapPin,
  MessageCircle,
  Phone,
  Stethoscope,
  UserRound,
} from 'lucide-react';
import {
  BUSINESS,
  PHOTO_ASSETS,
  WHY_CHOOSE_US,
} from '@/src/config/business.ts';
import {
  DEFAULT_SERVICE_PAGES,
  FULL_SHOP_CATEGORIES,
} from '@/src/config/services-catalog.ts';
import type {
  PublicProduct,
  PublicSiteSettings,
  TestimonialRow,
} from '@/src/types/domain.ts';
import { formatUgx } from '@/src/lib/utils.ts';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

interface HomePageProps {
  onNavigate: (path: string) => void;
  products: PublicProduct[];
  testimonials: TestimonialRow[];
  settings: PublicSiteSettings;
}

export function HomePage({
  onNavigate,
  products,
  testimonials,
  settings,
}: HomePageProps) {
  usePageSeo({
    title: 'Hope Veterinary Services | Entebbe & Abaita Ababiri',
    description:
      'Compassionate veterinary care, animal treatment, livestock and poultry healthcare, farm visits, and veterinary shop supplies in Abaita Ababiri, Entebbe, Uganda.',
    path: '/',
  });

  const featuredProducts = products.slice(0, 6);
  const doctorBio = settings.doctorBioOverride || BUSINESS.doctor.bio;

  return (
    <div>
      {/* 2. Hero Section */}
      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
        <div className="grid items-stretch gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="flex flex-col justify-center lg:col-span-6">
            <p className="text-xs font-medium tracking-wide text-forest-700">
              {BUSINESS.location}
            </p>
            <h1 className="mt-4 font-display text-[clamp(2.25rem,4vw,3.35rem)] font-bold leading-[1.08] tracking-tight text-ink-900">
              Compassionate Veterinary Care. Healthier Animals. Stronger Communities.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-ink-600">
              Your trusted partner in animal healthcare, veterinary treatment, livestock
              management and quality animal health products.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button type="button" size="lg" onClick={() => onNavigate('/book')}>
                <Calendar className="h-4 w-4" aria-hidden="true" />
                Book a Veterinary Appointment
              </Button>
              <Button
                type="button"
                variant="gold"
                size="lg"
                onClick={() => onNavigate('/on-call')}
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                Request an On-Call Veterinary Visit
              </Button>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
              <button
                type="button"
                onClick={() => onNavigate('/register')}
                className="inline-flex items-center gap-1.5 font-semibold text-forest-900 hover:text-forest-950 underline decoration-forest-700/40 underline-offset-4 hover:decoration-forest-900"
              >
                Create Customer Account
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/customer?mode=login')}
                className="inline-flex items-center gap-1.5 font-medium text-ink-700 hover:text-forest-900 hover:underline underline-offset-4"
              >
                Customer Login
              </button>
              <button
                type="button"
                onClick={() => onNavigate('/services')}
                className="inline-flex items-center gap-1 text-ink-500 hover:text-forest-900 hover:underline underline-offset-4"
              >
                Explore Services
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
              <SafeImage
                src={PHOTO_ASSETS.heroClinic}
                alt="Veterinary doctor caring for a calm dog inside a modern clinic"
                className="h-72 w-full sm:h-96 lg:h-full lg:min-h-[460px]"
                fallbackTitle="Hope Veterinary Services Clinic Care"
              />
            </div>
          </div>
        </div>
      </section>

      {/* 3. About Hope Veterinary Services */}
      <section className="border-y border-sage-200 bg-white py-16 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5">
              <div className="aspect-[4/3] overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
                <SafeImage
                  src={PHOTO_ASSETS.farmVisit}
                  alt="Veterinarian examining a dairy cow on a Ugandan farm"
                  className="h-full w-full"
                  fallbackTitle="On-Farm Veterinary Healthcare"
                />
              </div>
            </div>
            <div className="lg:col-span-7">
              <p className="text-xs font-medium text-forest-700">
                About Hope Veterinary Services
              </p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900">
                Dedicated to animal welfare and practical veterinary medicine.
              </h2>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-600">
                Located at Abaita Ababiri along Entebbe Road in Uganda, Hope Veterinary Services
                supports pet owners, poultry keepers, and livestock farmers with dependable
                clinical care, preventive disease management, mobile farm visits, and genuine
                animal health supplies.
              </p>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-600">
                We focus on careful clinical assessment, responsible medication dispensing, clear
                client guidance, and responsive service designed around the wellbeing of every
                animal we treat.
              </p>
              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => onNavigate('/about')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                >
                  Read more about our practice
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 4. Meet Our Veterinarian */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-4">
            <div className="overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
              {settings.doctorPortraitUrl ? (
                <SafeImage
                  src={settings.doctorPortraitUrl}
                  alt={`Portrait of ${BUSINESS.doctor.name}, Veterinary Doctor`}
                  className="aspect-[3/4] w-full"
                  fallbackTitle={BUSINESS.doctor.name}
                />
              ) : (
                <div className="flex aspect-[3/4] flex-col items-center justify-center bg-gradient-to-br from-sage-100 to-sage-200 p-8 text-center">
                  <div className="flex h-20 w-20 items-center justify-center rounded-full border border-sage-300 bg-white text-forest-800">
                    <UserRound className="h-10 w-10" aria-hidden="true" />
                  </div>
                  <p className="mt-5 font-display text-lg font-semibold text-ink-900">
                    {BUSINESS.doctor.name}
                  </p>
                  <p className="mt-1 text-xs text-ink-600">
                    Portrait photograph awaiting upload
                  </p>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-8 lg:pl-4">
            <p className="text-xs font-medium text-forest-700">Meet Our Veterinarian</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900">
              {BUSINESS.doctor.name}
            </h2>
            <p className="mt-1 text-sm text-ink-500">
              {BUSINESS.doctor.role} · 5 years of veterinary field experience ·{' '}
              {BUSINESS.doctor.education}
            </p>
            <p className="mt-5 max-w-2xl text-base leading-relaxed text-ink-700">
              {doctorBio}
            </p>

            <div className="mt-7 border-t border-sage-200 pt-6">
              <h3 className="font-display text-sm font-semibold text-ink-900">
                Areas of Veterinary Practice
              </h3>
              <ul className="mt-4 grid gap-2.5 text-sm text-ink-700 sm:grid-cols-2">
                {BUSINESS.doctor.areasOfPractice.map((area) => (
                  <li key={area} className="flex items-start gap-2">
                    <Stethoscope className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
                    <span>{area}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-8 flex flex-wrap gap-3">
              <Button type="button" onClick={() => onNavigate('/veterinarian')}>
                View Professional Portfolio
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => onNavigate('/book')}
              >
                Book Consultation
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Veterinary Services (10 Service Cards with Real Animal Photography) */}
      <section className="border-y border-sage-200 bg-sage-50/70 py-16 lg:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-xs font-medium text-forest-700">Veterinary Services</p>
              <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900">
                Comprehensive care for pets, poultry, and livestock.
              </h2>
              <p className="mt-3 text-base text-ink-600">
                Clinical consultations, preventive programs, treatment, and mobile farm care for
                dogs, cats, cattle, goats, sheep, pigs, poultry, and horses.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => onNavigate('/services')}
            >
              View All Services
            </Button>
          </div>

          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {DEFAULT_SERVICE_PAGES.map((service, idx) => (
              <article
                key={service.slug}
                className="group flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white transition-colors hover:border-forest-700/40"
              >
                <button
                  type="button"
                  onClick={() => onNavigate(`/services/${service.slug}`)}
                  className="aspect-[4/3] w-full overflow-hidden bg-sage-100 text-left"
                >
                  <SafeImage
                    src={service.imageUrl}
                    alt={service.title}
                    className="h-full w-full transition-transform duration-300 group-hover:scale-[1.03]"
                    fallbackTitle={service.title}
                  />
                </button>
                <div className="flex flex-1 flex-col p-4">
                  <p className="font-mono text-xs text-ink-500 tabular-nums">
                    {String(idx + 1).padStart(2, '0')} · {service.category}
                  </p>
                  <h3 className="mt-1.5 font-display text-base font-semibold text-ink-900">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/services/${service.slug}`)}
                      className="text-left hover:text-forest-800"
                    >
                      {service.title}
                    </button>
                  </h3>
                  <p className="mt-2 flex-1 text-xs leading-relaxed text-ink-600">
                    {service.summary}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Veterinary Shop Preview (Live from PostgreSQL) */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <p className="text-xs font-medium text-forest-700">Veterinary Shop</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900">
              Medicines, feeds, vaccines, and farm supplies.
            </h2>
            <p className="mt-4 text-base leading-relaxed text-ink-600">
              Our product showcase connects directly to the Hope Veterinary Services management
              catalogue so customers see real stocked supplies across medicines, vaccines,
              dewormers, feeds, supplements, poultry, pet, and livestock equipment.
            </p>
            <div className="mt-6 flex flex-wrap gap-2 text-xs text-ink-600">
              {FULL_SHOP_CATEGORIES.filter((c) => c.key !== 'all').map((cat, idx, arr) => (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => onNavigate(`/shop?category=${cat.key}`)}
                  className="hover:text-forest-800 hover:underline underline-offset-4"
                >
                  {cat.label}
                  {idx < arr.length - 1 ? ' ·' : ''}
                </button>
              ))}
            </div>
            <div className="mt-7">
              <Button type="button" onClick={() => onNavigate('/shop')}>
                Browse Veterinary Shop
              </Button>
            </div>
          </div>

          <div className="lg:col-span-7">
            {featuredProducts.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {featuredProducts.map((product) => (
                  <div
                    key={product.id}
                    className="rounded-lg border border-sage-200 bg-white p-5"
                  >
                    <p className="text-xs text-ink-500 capitalize">
                      {product.category.replace(/_/g, ' ')}
                    </p>
                    <h3 className="mt-1 font-display text-base font-semibold text-ink-900">
                      {product.name}
                    </h3>
                    <p className="mt-3 font-mono text-sm font-semibold text-forest-800 tabular-nums">
                      {product.priceApproved && product.sellPriceUgx !== null
                        ? formatUgx(product.sellPriceUgx)
                        : 'Price on enquiry'}
                    </p>
                    <p className="mt-1 text-xs text-ink-500">
                      Per {product.unit} · {product.stockQty > 0 ? 'In stock' : 'Ask availability'}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="overflow-hidden rounded-lg border border-sage-200 bg-white">
                <div className="aspect-[16/9] w-full overflow-hidden bg-sage-100">
                  <SafeImage
                    src={PHOTO_ASSETS.pharmacy}
                    alt="Clean organized veterinary pharmacy shelving stocked with medicines and supplies"
                    className="h-full w-full"
                    fallbackTitle="Veterinary Pharmacy & Animal Health Shop"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-4 p-6">
                  <div>
                    <h3 className="font-display text-base font-semibold text-ink-900">
                      Catalogue publishing in progress
                    </h3>
                    <p className="mt-1 text-sm text-ink-600">
                      Products appear here automatically as inventory is entered in the Pharmacy
                      portal. Call or message us directly for current stock and pricing.
                    </p>
                  </div>
                  <a
                    href={BUSINESS.phones[0].whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 items-center gap-2 rounded-md border border-sage-300 px-4 text-sm font-medium text-forest-800 hover:bg-sage-50 whitespace-nowrap shrink-0"
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" />
                    Ask on WhatsApp
                  </a>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 7. Why Choose Us */}
      <section className="border-y border-sage-200 bg-white py-16 lg:py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-medium text-forest-700">Why Choose Us</p>
            <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900">
              Practical veterinary care built on trust and accessibility.
            </h2>
          </div>

          <div className="mt-10 grid gap-x-8 gap-y-8 border-t border-sage-200 pt-10 sm:grid-cols-2 lg:grid-cols-3">
            {WHY_CHOOSE_US.map((item, idx) => (
              <div key={item.title}>
                <p className="font-mono text-xs font-medium text-gold-600 tabular-nums">
                  0{idx + 1}.
                </p>
                <h3 className="mt-2 font-display text-lg font-semibold text-ink-900">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-600">
                  {item.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 8. Testimonials (CMS-managed, zero invented reviews) */}
      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="max-w-2xl">
          <p className="text-xs font-medium text-forest-700">Client Testimonials</p>
          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight text-ink-900">
            Verified client feedback.
          </h2>
        </div>

        {testimonials.length > 0 ? (
          <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {testimonials.map((item) => (
              <figure
                key={item.id}
                className="flex flex-col justify-between rounded-lg border border-sage-200 bg-white p-6"
              >
                <blockquote className="text-sm leading-relaxed text-ink-700">
                  “{item.quote}”
                </blockquote>
                <figcaption className="mt-5 border-t border-sage-100 pt-4 text-xs">
                  <p className="font-semibold text-ink-900">{item.clientName}</p>
                  <p className="mt-0.5 text-ink-500">
                    {[item.roleOrLocation, item.animalOrService].filter(Boolean).join(' · ')}
                  </p>
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <div className="mt-8 rounded-lg border border-dashed border-sage-300 bg-sage-50/70 p-8 sm:p-10">
            <h3 className="font-display text-base font-semibold text-ink-900">
              Client testimonials placeholder
            </h3>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-600">
              No invented reviews are displayed on this site. Genuine client testimonials will
              appear here once submitted and approved through the Hope Veterinary Services
              administration dashboard.
            </p>
          </div>
        )}
      </section>

      {/* 9. Strong Call To Action */}
      <section className="bg-forest-900 py-16 text-white lg:py-20">
        <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold tracking-tight text-white">
              Need veterinary assistance for your pet, flock, or farm?
            </h2>
            <p className="mt-3 text-base leading-relaxed text-sage-100">
              Reach Mukisa Isa and Hope Veterinary Services at {BUSINESS.location} for clinic
              consultations, scheduled farm visits, supplies, or urgent on-call attention.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-5 text-xs text-sage-200">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-gold-500" aria-hidden="true" />
                Abaita Ababiri, Entebbe Road
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                <Phone className="h-3.5 w-3.5 text-gold-500" aria-hidden="true" />
                {BUSINESS.phones[0].display} · {BUSINESS.phones[1].display}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 shrink-0">
            <Button
              type="button"
              variant="gold"
              size="lg"
              onClick={() => onNavigate('/book')}
            >
              Book an Appointment
            </Button>
            <a
              href={BUSINESS.phones[0].whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center justify-center gap-2 rounded-md border border-sage-200/40 bg-transparent px-6 text-sm font-medium text-white hover:bg-forest-800 transition-colors whitespace-nowrap"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Chat on WhatsApp
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
