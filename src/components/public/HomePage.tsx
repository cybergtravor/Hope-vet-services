/**
 * @fileoverview Public homepage. It answers, in order: who this is and where, which animals
 * are treated, who the vet is, what to do in an emergency, what the shop sells, and what a
 * customer account is for. Products and testimonials appear only when real ones exist.
 */
import { ArrowRight, Calendar, MapPin, MessageCircle, Phone } from 'lucide-react';
import { BUSINESS, PHOTO_ASSETS } from '@/src/config/business.ts';
import { DEFAULT_SERVICE_PAGES, FULL_SHOP_CATEGORIES } from '@/src/config/services-catalog.ts';
import type { PublicProduct, PublicSiteSettings, TestimonialRow } from '@/src/types/domain.ts';
import { Link } from '@/src/lib/router.tsx';
import { cn, formatUgx } from '@/src/lib/utils.ts';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { buttonVariants } from '@/src/components/ui/button.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

const ANIMAL_GROUPS = [
  {
    title: 'Dogs and cats',
    text: 'Check-ups, illness, wounds, vaccination and parasite control for the animals you live with.',
    to: '/services/dog-cat-healthcare',
    image: PHOTO_ASSETS.companionPets,
    alt: 'A brindle dog and a calico cat sitting side by side',
  },
  {
    title: 'Poultry',
    text: 'Flock checks, vaccination timetables and disease control for layers, broilers and local birds.',
    to: '/services/poultry-healthcare',
    image: PHOTO_ASSETS.poultry,
    alt: 'Brown laying hens feeding inside an airy poultry house',
  },
  {
    title: 'Cattle, goats, sheep and pigs',
    text: 'Treatment and herd health on your farm, with advice you can follow between visits.',
    to: '/services/cattle-healthcare',
    image: PHOTO_ASSETS.cattle,
    alt: 'Dairy and local cattle grazing on a green hillside',
  },
];

/** Services that apply to every kind of animal; the species pages are covered above. */
const GENERAL_SERVICES = [
  'general-veterinary-consultations',
  'animal-vaccinations',
  'deworming',
  'disease-examination-management',
  'animal-treatment',
  'farm-visits',
];

const ACCOUNT_BENEFITS = [
  ['Your animals’ records', 'Treatments, vaccination dates and prescriptions in one place.'],
  ['Appointments', 'Request, move or cancel a visit and see when it is confirmed.'],
  ['Bills', 'Invoices, payments received and any balance still owed.'],
];

const sectionTitle = 'font-display text-[1.75rem] font-bold leading-tight tracking-tight text-ink-900 sm:text-4xl';
const textLink =
  'group inline-flex items-center gap-1.5 font-semibold text-forest-800 underline decoration-forest-200 decoration-2 underline-offset-4 hover:decoration-forest-700';

function Arrow() {
  return (
    <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" aria-hidden="true" />
  );
}

export function HomePage({
  products,
  testimonials,
  settings,
}: {
  products: PublicProduct[];
  testimonials: TestimonialRow[];
  settings: PublicSiteSettings;
}) {
  usePageSeo({
    title: 'Hope Veterinary Services | Vet in Abaita Ababiri, Entebbe Road',
    description:
      'Vet care for pets, poultry and livestock in Abaita Ababiri, Entebbe Road. Clinic visits, farm visits, urgent on-call help, and a veterinary shop.',
    path: '/',
  });

  const [mainPhone] = BUSINESS.phones;
  const generalServices = DEFAULT_SERVICE_PAGES.filter((s) => GENERAL_SERVICES.includes(s.slug));

  return (
    <>
      <section className="border-b border-sage-200 bg-sage-100">
        <div className="mx-auto grid max-w-7xl lg:grid-cols-[1.05fr_1fr] lg:items-center lg:gap-14 lg:px-8 lg:py-16">
          <div className="order-2 px-4 pb-12 pt-8 sm:px-6 lg:order-1 lg:px-0 lg:py-4">
            <h1 className="animate-rise font-display text-[2.1rem] font-bold leading-[1.1] tracking-tight text-forest-950 sm:text-5xl xl:text-[3.5rem]">
              Good care for your pets, poultry and livestock
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-700">
              {BUSINESS.name} treats animals at our clinic in Abaita Ababiri, and on farms and in homes
              around Entebbe.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/book" className={buttonVariants({ size: 'lg' })}>
                <Calendar className="h-4 w-4" aria-hidden="true" />
                Book a visit
              </Link>
              <Link to="/on-call" className={buttonVariants({ variant: 'outline', size: 'lg', className: 'border-sage-300' })}>
                <Phone className="h-4 w-4" aria-hidden="true" />
                Get urgent help
              </Link>
            </div>
            <dl className="mt-10 grid gap-5 border-t border-sage-300 pt-6 text-[15px] sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-ink-900">Find us</dt>
                <dd className="mt-1 text-ink-700">{BUSINESS.streetAddress}, Entebbe</dd>
                {settings.openingHours && <dd className="text-ink-700">{settings.openingHours}</dd>}
              </div>
              <div>
                <dt className="font-semibold text-ink-900">Call us</dt>
                {BUSINESS.phones.map((phone) => (
                  <dd key={phone.raw} className="mt-1 tabular-nums">
                    <a href={phone.href} className="text-forest-800 underline decoration-forest-200 underline-offset-4 hover:decoration-forest-700">
                      {phone.display}
                    </a>
                  </dd>
                ))}
              </div>
            </dl>
          </div>
          <div className="order-1 overflow-hidden lg:order-2 lg:rounded-2xl">
            <SafeImage
              src={PHOTO_ASSETS.companionPets}
              alt="A calm brindle dog and a calico cat sitting together"
              className="aspect-[3/2] w-full animate-settle lg:aspect-[5/6] xl:aspect-square"
              sizes="(min-width: 1024px) 45vw, 100vw"
              priority
            />
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <h2 className={sectionTitle}>Which animal needs help?</h2>
        <div className="mt-8 grid gap-8 md:grid-cols-3 lg:gap-10">
          {ANIMAL_GROUPS.map((group) => (
            <Link key={group.to} to={group.to} className="group reveal block rounded-2xl">
              <div className="overflow-hidden rounded-2xl bg-sage-100">
                <SafeImage
                  src={group.image}
                  alt={group.alt}
                  className="aspect-[4/3] w-full transition-transform duration-500 group-hover:scale-[1.04]"
                  sizes="(min-width: 768px) 33vw, 100vw"
                />
              </div>
              <h3 className="mt-4 flex items-center gap-2 font-display text-xl font-semibold text-ink-900 group-hover:text-forest-800">
                {group.title}
                <Arrow />
              </h3>
              <p className="mt-1.5 text-base leading-relaxed text-ink-600">{group.text}</p>
            </Link>
          ))}
        </div>

        <ul className="mt-14 grid border-t border-sage-200 sm:grid-cols-2 sm:gap-x-10">
          {generalServices.map((service) => (
            <li key={service.slug} className="border-b border-sage-200">
              <Link
                to={`/services/${service.slug}`}
                className="group flex items-center justify-between gap-4 py-4 text-base font-medium text-ink-900 hover:text-forest-800"
              >
                {service.title}
                <Arrow />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className="bg-white">
        <div
          className={cn(
            'mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:px-8 lg:py-24',
            settings.doctorPortraitUrl ? 'lg:grid-cols-[1fr_1.6fr] lg:items-center' : 'lg:grid-cols-[1.6fr_1fr]',
          )}
        >
          {settings.doctorPortraitUrl && (
            <SafeImage
              src={settings.doctorPortraitUrl}
              alt={`Portrait of ${BUSINESS.doctor.name}`}
              className="aspect-[4/5] w-full max-w-sm rounded-2xl"
              sizes="(min-width: 1024px) 384px, 100vw"
            />
          )}
          <div className="max-w-2xl">
            <h2 className={sectionTitle}>Meet {BUSINESS.doctor.name}</h2>
            <p className="mt-5 text-lg leading-relaxed text-ink-700">
              {settings.doctorBioOverride || BUSINESS.doctor.bio}
            </p>
            <p className="mt-6">
              <Link to="/veterinarian" className={textLink}>
                Training and experience
                <Arrow />
              </Link>
            </p>
          </div>
          {!settings.doctorPortraitUrl && (
            <dl className="h-fit space-y-5 border-l-4 border-gold-300 pl-6 text-base lg:mt-16">
              <div>
                <dt className="text-sm text-ink-500">Role</dt>
                <dd className="font-semibold text-ink-900">{BUSINESS.doctor.role}</dd>
              </div>
              <div>
                <dt className="text-sm text-ink-500">Trained at</dt>
                <dd className="font-semibold text-ink-900">{BUSINESS.doctor.education}</dd>
              </div>
              <div>
                <dt className="text-sm text-ink-500">Experience</dt>
                <dd className="font-semibold text-ink-900">{BUSINESS.doctor.experience}</dd>
              </div>
            </dl>
          )}
        </div>
      </section>

      <section className="bg-forest-900 text-white">
        <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-20">
          <div className="grid gap-10 lg:grid-cols-[1fr_1.3fr] lg:gap-16">
            <div>
              <h2 className="font-display text-[1.75rem] font-bold leading-tight tracking-tight sm:text-4xl">
                Is an animal in trouble now?
              </h2>
              <p className="mt-4 text-lg leading-relaxed text-sage-100">
                Call first. It is the fastest way to reach the vet.
              </p>
              <div className="mt-7 flex flex-col gap-3 sm:flex-row">
                <a href={mainPhone.href} className={buttonVariants({ size: 'lg', className: 'bg-white tabular-nums text-forest-900 hover:bg-sage-100' })}>
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  {mainPhone.display}
                </a>
                <a
                  href={mainPhone.whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonVariants({ size: 'lg', className: 'border border-sage-300/50 bg-transparent hover:bg-forest-800' })}
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  WhatsApp a photo
                </a>
              </div>
            </div>
            <ol className="space-y-6 text-base leading-relaxed text-sage-100">
              {[
                ['Say what you see', 'The kind of animal, its age, what changed and when it started.'],
                ['Follow the first advice', 'The vet may tell you how to keep the animal safe until help arrives.'],
                ['Come in or wait for a visit', 'You agree whether to bring the animal to the clinic or have the vet come to you.'],
              ].map(([title, text], index) => (
                <li key={title} className="reveal flex gap-4">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gold-400 font-display font-semibold text-gold-200">
                    {index + 1}
                  </span>
                  <div>
                    <h3 className="font-display text-lg font-semibold text-white">{title}</h3>
                    <p className="mt-0.5">{text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="max-w-2xl">
            <h2 className={sectionTitle}>Medicines, feeds and farm supplies</h2>
            <p className="mt-3 text-lg leading-relaxed text-ink-600">
              Ask about the right product and dose when you buy. Some medicines need a prescription
              from the vet.
            </p>
          </div>
          <Link to="/shop" className={textLink}>
            Browse the shop
            <Arrow />
          </Link>
        </div>

        {products.length > 0 ? (
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {products.slice(0, 8).map((product) => (
              <li key={product.id} className="reveal rounded-xl border border-sage-200 bg-white p-5">
                <h3 className="font-display text-base font-semibold text-ink-900">{product.name}</h3>
                <p className="mt-2 font-semibold tabular-nums text-forest-800">
                  {product.priceApproved && product.sellPriceUgx !== null
                    ? formatUgx(product.sellPriceUgx)
                    : 'Ask for the price'}
                </p>
                <p className="mt-1 text-sm text-ink-600">
                  Per {product.unit}, {product.stockQty > 0 ? 'in stock' : 'ask if available'}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="mt-8 flex flex-wrap gap-2.5">
            {FULL_SHOP_CATEGORIES.filter((category) => category.key !== 'all').map((category) => (
              <li key={category.key}>
                <Link
                  to={`/shop?category=${category.key}`}
                  className="inline-flex min-h-11 items-center rounded-full border border-sage-300 bg-white px-4 text-[15px] text-ink-800 transition-colors hover:border-forest-700 hover:text-forest-900"
                >
                  {category.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="border-t border-sage-200 bg-sage-100">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.2fr] lg:gap-16 lg:px-8 lg:py-20">
          <div>
            <h2 className={sectionTitle}>Keep your animals’ records on your phone</h2>
            <p className="mt-4 text-lg leading-relaxed text-ink-700">
              Create a customer account. The clinic checks each new account before opening it, so
              your records stay private.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link to="/register" className={buttonVariants({ size: 'lg' })}>
                Create an account
              </Link>
              <Link to="/customer?mode=login" className={buttonVariants({ variant: 'outline', size: 'lg', className: 'border-sage-300' })}>
                Sign in
              </Link>
            </div>
          </div>
          <dl className="divide-y divide-sage-300 border-y border-sage-300">
            {ACCOUNT_BENEFITS.map(([title, text]) => (
              <div key={title} className="reveal py-5 sm:grid sm:grid-cols-[13rem_1fr] sm:gap-6">
                <dt className="font-display text-lg font-semibold text-ink-900">{title}</dt>
                <dd className="mt-1 text-base leading-relaxed text-ink-700 sm:mt-0">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {testimonials.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
          <h2 className={sectionTitle}>What clients say</h2>
          <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {testimonials.slice(0, 6).map((item) => (
              <figure key={item.id} className="reveal flex flex-col justify-between rounded-xl border border-sage-200 bg-white p-6">
                <blockquote className="text-base leading-relaxed text-ink-800">“{item.quote}”</blockquote>
                <figcaption className="mt-5 text-sm">
                  <span className="font-semibold text-ink-900">{item.clientName}</span>
                  <span className="block text-ink-600">
                    {[item.roleOrLocation, item.animalOrService].filter(Boolean).join(', ')}
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <section className="border-t border-sage-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-12 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
          <p className="flex items-start gap-3 text-lg text-ink-800">
            <MapPin className="mt-1 h-5 w-5 shrink-0 text-forest-700" aria-hidden="true" />
            {BUSINESS.location}
          </p>
          <Link to="/contact" className={buttonVariants({ variant: 'outline', className: 'border-sage-300' })}>
            Directions and contact form
          </Link>
        </div>
      </section>
    </>
  );
}
