/**
 * @fileoverview Public veterinarian portfolio page (`/veterinarian`) for Mukisa Isa.
 *
 * Combines static defaults from `BUSINESS.doctor` (`src/config/business.ts`) with
 * dynamic CMS overrides (`site_settings`) and live published portfolio records from
 * `GET /api/public/portfolio` (education, experience, practice areas, gallery, and
 * consent-approved case studies only).
 */
import { useEffect, useState } from 'react';
import {
  Briefcase,
  Calendar,
  GraduationCap,
  MapPin,
  MessageCircle,
  Phone,
  Stethoscope,
  UserRound,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import type {
  PublicPortfolioBundle,
  PublicSiteSettings,
} from '@/src/types/domain.ts';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

interface DoctorPortfolioPageProps {
  settings: PublicSiteSettings;
  onNavigate: (path: string) => void;
}

const GALLERY_LABELS: Record<string, string> = {
  all: 'All Photos',
  examination: 'Animal Examinations',
  consultation: 'Consultations',
  farm_visit: 'Farm Visits',
  livestock: 'Livestock Healthcare',
  poultry: 'Poultry Healthcare',
  activity: 'Professional Activities',
};

export function DoctorPortfolioPage({
  settings,
  onNavigate,
}: DoctorPortfolioPageProps) {
  usePageSeo({
    title: 'Mukisa Isa – Veterinary Portfolio | Hope Veterinary Services',
    description:
      'Professional portfolio of Mukisa Isa at Hope Veterinary Services, Abaita Ababiri, Entebbe Road, Uganda. Five years in the veterinary field and educated at Bukalasa Agricultural College.',
    path: '/veterinarian',
  });

  const [portfolio, setPortfolio] = useState<PublicPortfolioBundle>({
    education: [],
    experience: [],
    practiceAreas: [],
    cases: [],
    gallery: [],
  });
  const [loading, setLoading] = useState(true);
  const [galleryFilter, setGalleryFilter] = useState('all');
  const [activeCaseId, setActiveCaseId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetch('/api/public/portfolio')
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load portfolio');
        return (await res.json()) as PublicPortfolioBundle;
      })
      .then((data) => {
        if (!cancelled) setPortfolio(data);
      })
      .catch(() => {
        // Leave verified static foundation info visible if offline
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const designation = settings.doctorDesignation || BUSINESS.doctor.role;
  const intro = settings.doctorIntro || BUSINESS.doctor.shortIntro;
  const bio = settings.doctorBioOverride || BUSINESS.doctor.bio;

  const filteredGallery =
    galleryFilter === 'all'
      ? portfolio.gallery
      : portfolio.gallery.filter((item) => item.category === galleryFilter);

  const selectedCase =
    activeCaseId !== null
      ? portfolio.cases.find((c) => c.id === activeCaseId) ?? null
      : null;

  const effectivePracticeAreas =
    portfolio.practiceAreas.length > 0
      ? portfolio.practiceAreas
      : BUSINESS.doctor.areasOfPractice.map((title, idx) => ({
          id: idx + 1,
          title,
          description:
            'Offered through Hope Veterinary Services in Abaita Ababiri and on-call across Entebbe.',
        }));

  return (
    <div>
      {/* 1. Professional Introduction */}
      <section className="border-b border-sage-200 bg-sage-50/70 py-14 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-stretch gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-4">
              <div className="overflow-hidden rounded-lg border border-sage-200 bg-white">
                {settings.doctorPortraitUrl ? (
                  <SafeImage
                    src={settings.doctorPortraitUrl}
                    alt={`Professional portrait of ${BUSINESS.doctor.name}`}
                    className="aspect-[3/4] w-full"
                    fallbackTitle={BUSINESS.doctor.name}
                  />
                ) : (
                  <div className="flex aspect-[3/4] flex-col items-center justify-center bg-gradient-to-br from-sage-100 to-sage-200 p-8 text-center">
                    <div className="flex h-24 w-24 items-center justify-center rounded-full border border-sage-300 bg-white text-forest-800">
                      <UserRound className="h-12 w-12" aria-hidden="true" />
                    </div>
                    <p className="mt-5 font-display text-lg font-semibold text-ink-900">
                      {BUSINESS.doctor.name}
                    </p>
                    <p className="mt-1 text-xs text-ink-600">
                      Official portrait to be uploaded via Website CMS
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-center lg:col-span-8">
              <p className="text-xs font-medium tracking-wide text-forest-700">
                Professional Portfolio · {BUSINESS.name}
              </p>
              <h1 className="mt-3 font-display text-[clamp(2.25rem,4vw,3.5rem)] font-bold leading-[1.08] tracking-tight text-ink-900">
                {BUSINESS.doctor.name}
              </h1>
              <p className="mt-2 text-base font-medium text-forest-800">
                {designation}
              </p>

              <p className="mt-5 max-w-2xl text-base leading-relaxed text-ink-700">
                {intro}
              </p>

              <dl className="mt-8 grid gap-6 border-y border-sage-200 py-5 sm:grid-cols-3">
                <div>
                  <dt className="text-xs text-ink-500">Field Experience</dt>
                  <dd className="mt-1 font-display text-base font-semibold text-ink-900">
                    Five Years
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-500">Institution Attended</dt>
                  <dd className="mt-1 font-display text-base font-semibold text-ink-900">
                    {BUSINESS.doctor.education}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-500">Location</dt>
                  <dd className="mt-1 font-display text-base font-semibold text-ink-900">
                    Abaita Ababiri, Entebbe
                  </dd>
                </div>
              </dl>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button type="button" size="lg" onClick={() => onNavigate('/book')}>
                  <Calendar className="h-4 w-4" aria-hidden="true" />
                  Book an Appointment
                </Button>
                <a
                  href={BUSINESS.phones[0].href}
                  className="inline-flex h-11 items-center gap-2 rounded-md border border-sage-300 bg-white px-5 text-sm font-medium text-forest-900 hover:bg-sage-100 whitespace-nowrap"
                >
                  <Phone className="h-4 w-4 text-forest-700" aria-hidden="true" />
                  Call {BUSINESS.phones[0].display}
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Biography */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
              Biography
            </h2>
            <p className="mt-2 text-sm text-ink-500">
              Prepared strictly from verified practice information.
            </p>
          </div>
          <div className="lg:col-span-8 space-y-4 max-w-2xl text-base leading-relaxed text-ink-700">
            <p>{bio}</p>
            <p className="text-ink-600">
              Working from Abaita Ababiri along Entebbe Road, {BUSINESS.doctor.name} supports
              companion animal owners, poultry keepers, and livestock farmers with practical
              examinations, preventive programs, treatment guidance, and dependable field visits.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Education & Professional Development */}
      <section className="border-y border-sage-200 bg-white py-14 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2.5">
            <GraduationCap className="h-5 w-5 text-forest-800" aria-hidden="true" />
            <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
              Education & Professional Development
            </h2>
          </div>

          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {/* Always show verified Bukalasa Agricultural College anchor if no custom Bukalasa row exists */}
            {!portfolio.education.some((e) =>
              e.institution.toLowerCase().includes('bukalasa'),
            ) && (
              <div className="rounded-lg border border-sage-200 bg-sage-50/50 p-6">
                <p className="text-xs text-forest-700 font-medium">Education</p>
                <h3 className="mt-2 font-display text-lg font-semibold text-ink-900">
                  {BUSINESS.doctor.education}
                </h3>
                <p className="mt-2 text-sm text-ink-600">
                  Specific qualification title, course name, and completion year will be displayed
                  here once confirmed and published by administration.
                </p>
              </div>
            )}

            {portfolio.education.map((entry) => (
              <article
                key={entry.id}
                className="rounded-lg border border-sage-200 bg-white p-6"
              >
                <p className="text-xs font-medium text-forest-700 capitalize">
                  {entry.entryType}
                  {entry.completionYear ? ` · ${entry.completionYear}` : ''}
                </p>
                <h3 className="mt-2 font-display text-lg font-semibold text-ink-900">
                  {entry.institution}
                </h3>
                {(entry.qualification || entry.course) && (
                  <p className="mt-1 text-sm font-medium text-ink-700">
                    {[entry.qualification, entry.course].filter(Boolean).join(' — ')}
                  </p>
                )}
                {entry.certificates && (
                  <p className="mt-2 text-xs text-ink-600">
                    Certificates: {entry.certificates}
                  </p>
                )}
                {entry.notes && (
                  <p className="mt-2 text-sm leading-relaxed text-ink-600">{entry.notes}</p>
                )}
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Professional Experience */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="flex items-center gap-2.5">
          <Briefcase className="h-5 w-5 text-forest-800" aria-hidden="true" />
          <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Professional Experience
          </h2>
        </div>

        <div className="mt-8 space-y-6">
          <div className="rounded-lg border border-sage-200 bg-white p-6">
            <p className="text-xs text-forest-700 font-medium">
              Current Affiliation · Five Years in the Veterinary Field
            </p>
            <h3 className="mt-2 font-display text-lg font-semibold text-ink-900">
              {BUSINESS.name}
            </h3>
            <p className="mt-1 text-sm text-ink-600">
              {BUSINESS.location} — Veterinary consultations, animal examinations, livestock,
              poultry and pet care, farm visits, and on-call support.
            </p>
          </div>

          {portfolio.experience.map((exp) => (
            <article
              key={exp.id}
              className="rounded-lg border border-sage-200 bg-white p-6"
            >
              <p className="text-xs text-ink-500 font-mono tabular-nums">
                {[exp.startDate, exp.isCurrent ? 'Present' : exp.endDate]
                  .filter(Boolean)
                  .join(' — ') || 'Dates confirmed by administrator'}
              </p>
              <h3 className="mt-2 font-display text-lg font-semibold text-ink-900">
                {exp.jobTitle} · {exp.organization}
              </h3>
              {exp.responsibilities && (
                <p className="mt-2 text-sm leading-relaxed text-ink-700">
                  {exp.responsibilities}
                </p>
              )}
              {exp.achievements && (
                <p className="mt-2 text-sm text-ink-600">
                  <span className="font-medium text-ink-900">Key outcomes: </span>
                  {exp.achievements}
                </p>
              )}
            </article>
          ))}

          {!loading && portfolio.experience.length === 0 && (
            <p className="text-xs text-ink-500">
              Additional prior employment records can be published through the Portfolio CMS when
              supplied and verified.
            </p>
          )}
        </div>
      </section>

      {/* 5. Areas of Professional Practice (framed as business services offered) */}
      <section className="border-y border-sage-200 bg-sage-50/70 py-14 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
              Areas of Professional Practice
            </h2>
            <p className="mt-2 text-sm text-ink-600">
              Core animal healthcare services offered through {BUSINESS.name} rather than formal
              board-certified specialisations.
            </p>
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {effectivePracticeAreas.map((area) => (
              <div
                key={area.id}
                className="flex flex-col rounded-lg border border-sage-200 bg-white p-5"
              >
                <div className="flex items-start gap-2.5">
                  <Stethoscope
                    className="mt-0.5 h-4 w-4 shrink-0 text-forest-700"
                    aria-hidden="true"
                  />
                  <div>
                    <h3 className="font-display text-base font-semibold text-ink-900">
                      {area.title}
                    </h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-600">
                      {area.description}
                    </p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. Veterinary Case Portfolio (Customer Consent Gated) */}
      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="max-w-2xl">
          <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Veterinary Case Portfolio
          </h2>
          <p className="mt-2 text-sm text-ink-600">
            Documented cases published only after administrator approval and verified customer
            consent, with confidential owner details removed.
          </p>
        </div>

        {portfolio.cases.length === 0 ? (
          <div className="mt-8 rounded-lg border border-dashed border-sage-300 bg-sage-50/60 p-8 sm:p-10">
            <h3 className="font-display text-base font-semibold text-ink-900">
              Case studies awaiting approval and customer consent
            </h3>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-600">
              Genuine veterinary cases will be published here once documented, reviewed for
              patient confidentiality, consented to by the animal owner, and approved in the
              Portfolio CMS.
            </p>
          </div>
        ) : (
          <div className="mt-8 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {portfolio.cases.map((item) => (
              <article
                key={item.id}
                className="flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white"
              >
                {item.photoUrls.length > 0 && (
                  <div className="aspect-[4/3] overflow-hidden bg-sage-100">
                    <SafeImage
                      src={item.photoUrls[0]}
                      alt={item.title}
                      className="h-full w-full"
                    />
                  </div>
                )}
                <div className="flex flex-1 flex-col p-6">
                  <p className="text-xs text-ink-500">
                    {item.species}
                    {item.caseDate ? ` · ${item.caseDate}` : ''}
                  </p>
                  <h3 className="mt-2 font-display text-lg font-semibold text-ink-900">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-sm text-ink-600 line-clamp-3">
                    {item.presentingConcern}
                  </p>
                  <div className="mt-5 pt-4 border-t border-sage-100">
                    <button
                      type="button"
                      onClick={() => setActiveCaseId(item.id)}
                      className="text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                    >
                      Read case summary
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {/* Case Detail Modal */}
        {selectedCase && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="case-detail-title"
          >
            <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
              <p className="text-xs text-ink-500">
                {selectedCase.species}
                {selectedCase.caseDate ? ` · ${selectedCase.caseDate}` : ''} · Published with owner
                consent
              </p>
              <h3
                id="case-detail-title"
                className="mt-2 font-display text-2xl font-bold text-ink-900"
              >
                {selectedCase.title}
              </h3>

              {selectedCase.photoUrls.length > 0 && (
                <div className="mt-5 grid gap-3 sm:grid-cols-2">
                  {selectedCase.photoUrls.map((url, idx) => (
                    <div
                      key={`${url}-${idx}`}
                      className="aspect-[4/3] overflow-hidden rounded-md border border-sage-200 bg-sage-100"
                    >
                      <SafeImage
                        src={url}
                        alt={`${selectedCase.title} photograph ${idx + 1}`}
                        className="h-full w-full"
                      />
                    </div>
                  ))}
                </div>
              )}

              <dl className="mt-6 space-y-4 text-sm">
                <div>
                  <dt className="font-semibold text-ink-900">Presenting Concern</dt>
                  <dd className="mt-1 text-ink-700 leading-relaxed">
                    {selectedCase.presentingConcern}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-ink-900">Examination Summary</dt>
                  <dd className="mt-1 text-ink-700 leading-relaxed">
                    {selectedCase.examinationSummary}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-ink-900">Treatment Approach</dt>
                  <dd className="mt-1 text-ink-700 leading-relaxed">
                    {selectedCase.treatmentApproach}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold text-ink-900">Outcome</dt>
                  <dd className="mt-1 text-ink-700 leading-relaxed">
                    {selectedCase.outcome}
                  </dd>
                </div>
              </dl>

              <div className="mt-8 flex justify-end">
                <Button type="button" variant="outline" onClick={() => setActiveCaseId(null)}>
                  Close
                </Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 7. Professional Gallery */}
      <section className="border-t border-sage-200 bg-white py-14 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                Professional Gallery
              </h2>
              <p className="mt-2 text-sm text-ink-600">
                Genuine photographs of examinations, consultations, farm visits, livestock,
                poultry, and professional activities uploaded through the CMS.
              </p>
            </div>
            {portfolio.gallery.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(GALLERY_LABELS).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setGalleryFilter(key)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      galleryFilter === key
                        ? 'bg-forest-800 text-white'
                        : 'bg-sage-100 text-ink-700 hover:bg-sage-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {filteredGallery.length === 0 ? (
            <div className="mt-8 rounded-lg border border-dashed border-sage-300 bg-sage-50/60 p-8 sm:p-10">
              <p className="text-sm text-ink-600">
                No professional activity photographs have been published yet. Authorised
                administrators can upload genuine field and clinic photographs from the Website
                CMS inside the portal.
              </p>
            </div>
          ) : (
            <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {filteredGallery.map((photo) => (
                <figure
                  key={photo.id}
                  className="overflow-hidden rounded-lg border border-sage-200 bg-white"
                >
                  <div className="aspect-[4/3] overflow-hidden bg-sage-100">
                    <SafeImage
                      src={photo.imageUrl}
                      alt={photo.title}
                      className="h-full w-full"
                    />
                  </div>
                  <figcaption className="p-4">
                    <p className="text-xs text-ink-500">
                      {GALLERY_LABELS[photo.category] ?? photo.category}
                      {photo.takenDate ? ` · ${photo.takenDate}` : ''}
                    </p>
                    <p className="mt-1 font-display text-sm font-semibold text-ink-900">
                      {photo.title}
                    </p>
                    {photo.caption && (
                      <p className="mt-1 text-xs leading-relaxed text-ink-600">
                        {photo.caption}
                      </p>
                    )}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 8. Contact and Booking */}
      <section className="bg-forest-900 py-14 text-white lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl font-bold tracking-tight text-white">
                Contact & book with {BUSINESS.doctor.name}
              </h2>
              <p className="mt-3 text-base text-sage-100">
                Available for consultations, examinations, livestock and poultry healthcare, farm
                visits, and on-call veterinary assistance in Entebbe.
              </p>
              <div className="mt-5 flex flex-wrap gap-5 text-sm">
                <span className="inline-flex items-center gap-1.5 text-sage-200">
                  <MapPin className="h-4 w-4 text-gold-500" aria-hidden="true" />
                  {BUSINESS.location}
                </span>
              </div>
              <div className="mt-4 flex flex-wrap gap-4 font-mono text-sm tabular-nums">
                {BUSINESS.phones.map((phone) => (
                  <a
                    key={phone.raw}
                    href={phone.href}
                    className="inline-flex items-center gap-2 text-gold-100 hover:text-white hover:underline underline-offset-4"
                  >
                    <Phone className="h-4 w-4" aria-hidden="true" />
                    Call {phone.display}
                  </a>
                ))}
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
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="border-sage-200/40 bg-transparent text-white hover:bg-forest-800 hover:text-white"
                onClick={() => onNavigate('/book?mode=on-call')}
              >
                Request Veterinary Services
              </Button>
              <a
                href={BUSINESS.phones[0].whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-11 items-center gap-2 rounded-md border border-sage-200/40 px-5 text-sm font-medium text-white hover:bg-forest-800 whitespace-nowrap"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                WhatsApp
              </a>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
