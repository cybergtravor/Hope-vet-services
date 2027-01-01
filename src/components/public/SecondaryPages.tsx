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

function Policy({ title, intro, sections }: { title: string; intro: string; sections: [string, string[]][] }) {
  return (
    <>
      <PageHeader title={title} description={intro} />
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="max-w-2xl space-y-10">
          {sections.map(([heading, paragraphs]) => (
            <section key={heading}>
              <h2 className="font-display text-xl font-semibold text-ink-900">{heading}</h2>
              {paragraphs.map((text) => (
                <p key={text} className="mt-3 text-base leading-relaxed text-ink-700">
                  {text}
                </p>
              ))}
            </section>
          ))}
          <p className="text-base text-ink-700">
            Questions? Call{' '}
            <a href={BUSINESS.phones[0].href} className="font-semibold tabular-nums text-forest-800 underline underline-offset-4">
              {BUSINESS.phones[0].display}
            </a>{' '}
            or{' '}
            <Link to="/contact" className="font-semibold text-forest-800 underline underline-offset-4">
              send us a message
            </Link>
            .
          </p>
        </div>
      </div>
    </>
  );
}

export function PrivacyPage() {
  usePageSeo({
    title: 'Privacy | Hope Veterinary Services',
    description: 'What Hope Veterinary Services keeps about you and your animals, why, and who can see it.',
    path: '/privacy',
  });
  return (
    <Policy
      title="Privacy"
      intro="What we keep about you and your animals, why we keep it, and who can see it."
      sections={[
        ['What we keep', [
          'When you book, send a request or create an account, we keep your name, phone number, location and email if you give one, and what you tell us about your animals, including photos.',
          'When we treat an animal, we keep its medical record, along with your bills and payments.',
        ]],
        ['Why we keep it', [
          'We use it to arrange visits, treat your animals safely, remind you when a vaccination is due and keep proper accounts. We do not sell it.',
        ]],
        ['Who can see it', [
          'Clinic staff see what their job requires. Signed-in clients see only their own animals, visits and bills.',
          'Sign-in is handled by Google Firebase. Messages may go through an email, SMS or WhatsApp provider. Those services receive only what they need to do that.',
        ]],
        ['What stays on your phone', [
          'The website saves some information on your phone so that it works without internet. Requests you make offline wait there until they can be sent. Sign out when you use a shared phone.',
        ]],
        ['Seeing, correcting or removing it', [
          'You can change your contact details in your account. Call us to see what we hold, to correct it or to ask us to remove it. We may have to keep medical and payment records.',
        ]],
      ]}
    />
  );
}

export function TermsPage() {
  usePageSeo({
    title: 'Terms | Hope Veterinary Services',
    description: 'Terms for using the Hope Veterinary Services website, bookings and client accounts.',
    path: '/terms',
  });
  return (
    <Policy
      title="Terms of use"
      intro="The rules for using this website, booking visits and holding a client account."
      sections={[
        ['Bookings and requests', [
          'A booking or on-call request is confirmed only when the clinic tells you so. In an emergency, call us. Do not wait for a reply on the website.',
        ]],
        ['Advice on this website', [
          'Articles here are general guidance. They do not replace an examination by a vet.',
        ]],
        ['Medicines', [
          'Some medicines need a vet’s prescription, and we will not supply them without one. Follow the dose and the withdrawal period you are given before you use or sell milk, meat or eggs.',
        ]],
        ['Your account', [
          'The clinic checks and approves each account, and may suspend one that is misused. Give correct details and keep your password to yourself.',
        ]],
        ['Prices and payment', [
          'Prices and stock on the website can change. The clinic confirms the price before you pay, and your receipt is the record of payment.',
        ]],
      ]}
    />
  );
}
