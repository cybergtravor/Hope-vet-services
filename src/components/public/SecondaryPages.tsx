/** @fileoverview The About, Privacy and Terms pages of the public website. */
import { BUSINESS, PHOTO_ASSETS, WHY_CHOOSE_US } from '@/src/config/business.ts';
import { Link } from '@/src/lib/router.tsx';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { buttonVariants } from '@/src/components/ui/button.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';
import { PageHeader } from './PageHeader.tsx';

export function AboutPage() {
  usePageSeo({
    title: 'About us | Hope Veterinary Services, Entebbe Road',
    description:
      'Hope Veterinary Services treats pets, poultry and livestock from its clinic in Abaita Ababiri, Entebbe Road, Uganda.',
    path: '/about',
  });

  return (
    <>
      <PageHeader
        title="A vet for the whole neighbourhood’s animals"
        description="From one sick puppy to a house of layers, we help people around Entebbe look after the animals they depend on."
      />
      <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-10 lg:grid-cols-2 lg:items-center lg:gap-16">
          <SafeImage
            src={PHOTO_ASSETS.goatsSheep}
            alt="Goats and sheep grazing beside banana trees"
            className="aspect-[4/3] w-full rounded-2xl"
            priority
          />
          <div className="space-y-4 text-lg leading-relaxed text-ink-700">
            <p>
              {BUSINESS.name} is in Abaita Ababiri, along Entebbe Road. Pet owners, poultry keepers and
              livestock farmers come to us for consultations, treatment, vaccination and veterinary
              supplies. When an animal cannot travel, we can visit.
            </p>
            <p>
              The clinic is led by {BUSINESS.doctor.name}, who trained at {BUSINESS.doctor.education} and
              has worked in the veterinary field for five years.
            </p>
            <div className="flex flex-wrap gap-3 pt-3">
              <Link to="/veterinarian" className={buttonVariants()}>
                Meet {BUSINESS.doctor.name}
              </Link>
              <Link to="/services" className={buttonVariants({ variant: 'outline' })}>
                See our services
              </Link>
            </div>
          </div>
        </div>

        <h2 className="mt-20 font-display text-3xl font-bold tracking-tight text-ink-900">
          What you can expect
        </h2>
        <dl className="mt-6 grid gap-x-12 border-t border-sage-200 md:grid-cols-2">
          {WHY_CHOOSE_US.map((item) => (
            <div key={item.title} className="border-b border-sage-200 py-6">
              <dt className="font-display text-lg font-semibold text-ink-900">{item.title}</dt>
              <dd className="mt-1.5 text-base leading-relaxed text-ink-600">{item.description}</dd>
            </div>
          ))}
        </dl>
      </div>
    </>
  );
}

export function PrivacyPage() {
  usePageSeo({
    title: 'Privacy Policy | Hope Veterinary Services',
    description:
      'How Hope Veterinary Services collects, uses, and protects client and animal health information submitted through our platform.',
    path: '/privacy',
  });

  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:py-20 space-y-6">
      <h1 className="font-display text-3xl font-bold text-ink-900">Privacy Policy</h1>
      <p className="text-sm leading-relaxed text-ink-700">
        Hope Veterinary Services collects only the personal and animal health information you
        voluntarily submit when booking a consultation, requesting a farm visit, or using our
        authenticated client portal.
      </p>
      <p className="text-sm leading-relaxed text-ink-700">
        Submitted contact details (such as your name, phone number, and location) are used
        exclusively to coordinate veterinary services, respond to supply enquiries, and maintain
        accurate animal care records.
      </p>
      <p className="text-sm leading-relaxed text-ink-700">
        When you use the site offline, request records are temporarily stored in your device
        browser storage until connectivity is restored and they synchronise securely with the
        clinic database.
      </p>
    </div>
  );
}

export function TermsPage() {
  usePageSeo({
    title: 'Terms & Conditions | Hope Veterinary Services',
    description:
      'Terms and conditions governing the use of Hope Veterinary Services website, booking requests, and veterinary information.',
    path: '/terms',
  });

  return (
    <div className="mx-auto max-w-3xl px-4 py-14 sm:px-6 lg:py-20 space-y-6">
      <h1 className="font-display text-3xl font-bold text-ink-900">Terms & Conditions</h1>
      <p className="text-sm leading-relaxed text-ink-700">
        Information published on the Hope Veterinary Services website is intended for general
        guidance and service booking. It does not replace direct physical examination by a
        veterinary practitioner.
      </p>
      <p className="text-sm leading-relaxed text-ink-700">
        Appointment and farm-visit requests submitted online are confirmed directly by phone or
        WhatsApp. Prescription veterinary medicines are dispensed subject to appropriate clinical
        guidance and availability.
      </p>
    </div>
  );
}
