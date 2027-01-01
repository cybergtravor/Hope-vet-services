/**
 * @fileoverview Public veterinarian portfolio page (`/veterinarian`) for Mukisa Isa.
 *
 * Combines static defaults from `BUSINESS.doctor` (`src/config/business.ts`) with
 * dynamic CMS overrides (`site_settings`) and live published portfolio records from
 * `GET /api/public/portfolio` (education, experience, practice areas, gallery, and
 * consent-approved case studies only).
 */
import { Overlay } from '@/src/components/ui/overlay.tsx';
import { useEffect, useState } from 'react';
import { Calendar, Check, Phone } from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import type {
  PublicPortfolioBundle,
  PublicSiteSettings,
} from '@/src/types/domain.ts';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { Link } from '@/src/lib/router.tsx';
import { cn } from '@/src/lib/utils.ts';
import { Button, buttonVariants } from '@/src/components/ui/button.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

const heading = 'font-display text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl';

const GALLERY_LABELS: Record<string, string> = {
  all: 'All Photos',
  examination: 'Animal Examinations',
  consultation: 'Consultations',
  farm_visit: 'Farm Visits',
  livestock: 'Livestock Healthcare',
  poultry: 'Poultry Healthcare',
  activity: 'Professional Activities',
};

export function DoctorPortfolioPage({ settings }: { settings: PublicSiteSettings }) {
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
  const [galleryFilter, setGalleryFilter] = useState('all');
  const [activeCaseId, setActiveCaseId] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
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

  const hasBukalasa = portfolio.education.some((entry) =>
    entry.institution.toLowerCase().includes('bukalasa'),
  );
  const practiceAreas = portfolio.practiceAreas.length
    ? portfolio.practiceAreas
    : BUSINESS.doctor.areasOfPractice.map((title, id) => ({ id, title, description: '' }));

  return (
    <div>
      <section className="border-b border-sage-200 bg-sage-100">
        <div
          className={cn(
            'mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 lg:items-center lg:px-8 lg:py-16',
            settings.doctorPortraitUrl && 'lg:grid-cols-[22rem_1fr] lg:gap-16',
          )}
        >
          {settings.doctorPortraitUrl && (
            <SafeImage
              src={settings.doctorPortraitUrl}
              alt={`Portrait of ${BUSINESS.doctor.name}`}
              className="aspect-[4/5] w-full max-w-sm rounded-2xl"
              fallbackTitle={BUSINESS.doctor.name}
              priority
            />
          )}
          <div>
            <h1 className="font-display text-4xl font-bold leading-tight tracking-tight text-forest-950 sm:text-5xl">
              {BUSINESS.doctor.name}
            </h1>
            <p className="mt-2 text-lg font-semibold text-forest-800">{designation}</p>
            <p className="mt-5 max-w-2xl text-lg leading-relaxed text-ink-700">{intro}</p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link to="/book" className={buttonVariants({ size: 'lg' })}>
                <Calendar className="h-4 w-4" aria-hidden="true" />
                Book a visit
              </Link>
              <a
                href={BUSINESS.phones[0].href}
                className={buttonVariants({ variant: 'outline', size: 'lg', className: 'border-sage-300 tabular-nums' })}
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                {BUSINESS.phones[0].display}
              </a>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-7xl gap-14 px-4 py-14 sm:px-6 lg:grid-cols-[1.5fr_1fr] lg:gap-20 lg:px-8 lg:py-20">
        <div className="space-y-14">
          <section>
            <h2 className={heading}>About {BUSINESS.doctor.name}</h2>
            <p className="mt-4 whitespace-pre-line text-lg leading-relaxed text-ink-700">{bio}</p>
          </section>

          <section>
            <h2 className={heading}>Experience</h2>
            <ul className="mt-4 divide-y divide-sage-200 border-y border-sage-200">
              <li className="py-5">
                <h3 className="font-display text-lg font-semibold text-ink-900">{BUSINESS.name}</h3>
                <p className="mt-1 text-base text-ink-600">
                  {BUSINESS.doctor.experience}. Current practice in {BUSINESS.streetAddress}.
                </p>
              </li>
              {portfolio.experience.map((job) => {
                const dates = [job.startDate, job.isCurrent ? 'present' : job.endDate].filter(Boolean);
                return (
                  <li key={job.id} className="py-5">
                    <h3 className="font-display text-lg font-semibold text-ink-900">
                      {job.jobTitle}, {job.organization}
                    </h3>
                    {dates.length > 0 && (
                      <p className="mt-1 text-sm tabular-nums text-ink-600">{dates.join(' to ')}</p>
                    )}
                    {job.responsibilities && (
                      <p className="mt-2 text-base leading-relaxed text-ink-700">{job.responsibilities}</p>
                    )}
                    {job.achievements && (
                      <p className="mt-2 text-base leading-relaxed text-ink-700">{job.achievements}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <section>
            <h2 className={heading}>Training</h2>
            <ul className="mt-4 divide-y divide-sage-200 border-y border-sage-200">
              {!hasBukalasa && (
                <li className="py-5 font-display text-lg font-semibold text-ink-900">
                  {BUSINESS.doctor.education}
                </li>
              )}
              {portfolio.education.map((entry) => (
                <li key={entry.id} className="py-5">
                  <h3 className="font-display text-lg font-semibold text-ink-900">{entry.institution}</h3>
                  <p className="mt-1 text-base text-ink-700">
                    {[entry.qualification, entry.course, entry.completionYear].filter(Boolean).join(', ')}
                  </p>
                  {entry.certificates && (
                    <p className="mt-1 text-base text-ink-600">Certificates: {entry.certificates}</p>
                  )}
                  {entry.notes && <p className="mt-1 text-base text-ink-600">{entry.notes}</p>}
                </li>
              ))}
            </ul>
          </section>
        </div>

        <section className="h-fit rounded-2xl bg-sage-100 p-6 sm:p-8">
          <h2 className="font-display text-xl font-bold tracking-tight text-ink-900">Ask about</h2>
          <ul className="mt-4 space-y-3 text-base text-ink-800">
            {practiceAreas.map((area) => (
              <li key={area.id} className="flex gap-3">
                <Check className="mt-1 h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
                <span>
                  {area.title}
                  {area.description && <span className="block text-sm text-ink-600">{area.description}</span>}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-6">
            <Link to="/services" className="font-semibold text-forest-800 underline decoration-forest-200 decoration-2 underline-offset-4 hover:decoration-forest-700">
              See all services
            </Link>
          </p>
        </section>
      </div>

      {portfolio.cases.length > 0 && (
      <section className="mx-auto max-w-7xl border-t border-sage-200 px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <h2 className={heading}>Cases</h2>
        <p className="mt-2 text-base text-ink-600">Shared with the owners’ permission.</p>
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

        {/* Case Detail Modal */}
        {selectedCase && (
          <Overlay
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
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
          </Overlay>
        )}
      </section>
      )}

      {portfolio.gallery.length > 0 && (
      <section className="border-t border-sage-200 bg-white py-14 lg:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                Photos from the field
              </h2>
            </div>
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
          </div>

          {filteredGallery.length === 0 ? (
            <div className="mt-8 rounded-lg border border-dashed border-sage-300 bg-sage-50/60 p-8 sm:p-10">
              <p className="text-base text-ink-600">No photos in this group yet.</p>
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
      )}
    </div>
  );
}
