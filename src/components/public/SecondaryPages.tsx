/**
 * @fileoverview Secondary public website pages: `AboutPage` (`/about`), `PrivacyPage`
 * (`/privacy`), and `TermsPage` (`/terms`), plus legacy standalone page components
 * retained for compatibility. Current routing in `App.tsx` uses dedicated modules for
 * `/veterinarian`, `/services`, `/shop`, `/blog`, `/book`, and `/contact`.
 */
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  MapPin,
  MessageCircle,
  Phone,
  Search,
  Stethoscope,
  UserRound,
} from 'lucide-react';
import {
  BUSINESS,
  DETAILED_SERVICES,
  PHOTO_ASSETS,
  SHOP_CATEGORIES,
  WHY_CHOOSE_US,
} from '@/src/config/business.ts';
import type {
  BlogPostRow,
  PublicProduct,
  PublicSiteSettings,
} from '@/src/types/domain.ts';
import { formatUgx } from '@/src/lib/utils.ts';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { Input } from '@/src/components/ui/fields.tsx';
import { ServiceRequestForm } from './ServiceRequestForm.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

function PageHeader({
  kicker,
  title,
  description,
}: {
  kicker: string;
  title: string;
  description: string;
}) {
  return (
    <section className="border-b border-sage-200 bg-sage-50/70 py-14 lg:py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <p className="text-xs font-medium text-forest-700">{kicker}</p>
        <h1 className="mt-2 max-w-3xl font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
          {title}
        </h1>
        <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-600">
          {description}
        </p>
      </div>
    </section>
  );
}

export function AboutPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  usePageSeo({
    title: 'About Us | Hope Veterinary Services Entebbe',
    description:
      'Learn about Hope Veterinary Services in Abaita Ababiri, Entebbe Road, Uganda, our commitment to animal health, livestock care, and veterinary pharmacy services.',
    path: '/about',
  });

  return (
    <div>
      <PageHeader
        kicker="About Hope Veterinary Services"
        title="Practical veterinary medicine for Entebbe and neighbouring communities."
        description="Committed to dependable animal healthcare, responsible veterinary treatment, livestock management, and genuine animal health products."
      />

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-6">
            <div className="aspect-[4/3] overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
              <SafeImage
                src={PHOTO_ASSETS.heroClinic}
                alt="Veterinary clinical care inside Hope Veterinary Services"
                className="h-full w-full"
              />
            </div>
          </div>
          <div className="space-y-4 lg:col-span-6 text-base leading-relaxed text-ink-700">
            <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
              Our commitment to animal welfare and client care
            </h2>
            <p>
              Hope Veterinary Services operates in Abaita Ababiri along Entebbe Road, Entebbe,
              Uganda. We serve companion pet owners, smallholder poultry keepers, and livestock
              farmers with clinical consultations, on-call visits, preventive health programs,
              and veterinary supplies.
            </p>
            <p>
              Led by Mukisa Isa, trained at Bukalasa Agricultural College with five years of
              veterinary field experience, our practice emphasises accurate examination,
              responsible medication guidance, clear communication, and accessible follow-up.
            </p>
            <div className="pt-3 flex flex-wrap gap-3">
              <Button type="button" onClick={() => onNavigate('/veterinarian')}>
                Meet Mukisa Isa
              </Button>
              <Button type="button" variant="outline" onClick={() => onNavigate('/services')}>
                Explore Services
              </Button>
            </div>
          </div>
        </div>

        <div className="mt-16 grid gap-x-8 gap-y-8 border-t border-sage-200 pt-12 sm:grid-cols-2 lg:grid-cols-3">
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
      </section>
    </div>
  );
}

export function VeterinarianPage({
  settings,
  onNavigate,
}: {
  settings: PublicSiteSettings;
  onNavigate: (path: string) => void;
}) {
  usePageSeo({
    title: 'Mukisa Isa – Veterinary Doctor in Abaita Ababiri, Entebbe',
    description:
      'Professional portfolio of Mukisa Isa at Hope Veterinary Services, trained at Bukalasa Agricultural College with 5 years of veterinary field experience in Entebbe.',
    path: '/veterinarian',
  });

  const bio = settings.doctorBioOverride || BUSINESS.doctor.bio;

  return (
    <div>
      <PageHeader
        kicker="Veterinary Practitioner Portfolio"
        title={BUSINESS.doctor.name}
        description={`${BUSINESS.doctor.role} · 5 years in veterinary practice · ${BUSINESS.doctor.education}`}
      />

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-12 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-4 space-y-6">
            <div className="overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
              {settings.doctorPortraitUrl ? (
                <SafeImage
                  src={settings.doctorPortraitUrl}
                  alt={`Portrait of ${BUSINESS.doctor.name}`}
                  className="aspect-[3/4] w-full"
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
                    Official portrait placeholder
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-sm font-semibold text-ink-900">
                Direct Contact
              </h2>
              <div className="mt-4 space-y-3 text-sm">
                <p className="flex items-start gap-2.5 text-ink-600">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
                  <span>{BUSINESS.location}</span>
                </p>
                {BUSINESS.phones.map((phone) => (
                  <div key={phone.raw} className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums">
                    <a
                      href={phone.href}
                      className="inline-flex items-center gap-2 text-forest-800 hover:underline underline-offset-4"
                    >
                      <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      {phone.display}
                    </a>
                    <a
                      href={phone.whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-sans font-medium text-forest-700 hover:underline underline-offset-4"
                    >
                      WhatsApp
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 space-y-10">
            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                Professional Biography
              </h2>
              <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-700">
                {bio}
              </p>
            </div>

            <div className="grid gap-6 border-y border-sage-200 py-8 sm:grid-cols-2">
              <div>
                <p className="text-xs text-ink-500">Education</p>
                <p className="mt-1 font-display text-lg font-semibold text-ink-900">
                  {BUSINESS.doctor.education}
                </p>
              </div>
              <div>
                <p className="text-xs text-ink-500">Veterinary Experience</p>
                <p className="mt-1 font-display text-lg font-semibold text-ink-900">
                  5 Years in Veterinary Practice
                </p>
              </div>
            </div>

            <div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-ink-900">
                Areas of Veterinary Practice
              </h2>
              <ul className="mt-5 grid gap-3 sm:grid-cols-2">
                {BUSINESS.doctor.areasOfPractice.map((area) => (
                  <li
                    key={area}
                    className="flex items-start gap-2.5 rounded-lg border border-sage-200 bg-white p-4 text-sm text-ink-800"
                  >
                    <Stethoscope className="mt-0.5 h-4 w-4 shrink-0 text-forest-700" aria-hidden="true" />
                    <span>{area}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap gap-3">
              <Button type="button" size="lg" onClick={() => onNavigate('/book')}>
                <Calendar className="h-4 w-4" aria-hidden="true" />
                Book a Consultation
              </Button>
              <Button
                type="button"
                variant="gold"
                size="lg"
                onClick={() => onNavigate('/book?mode=on-call')}
              >
                Request On-Call Service
              </Button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function ServicesPage({ onNavigate }: { onNavigate: (path: string) => void }) {
  usePageSeo({
    title: 'Veterinary Services in Entebbe | Hope Veterinary Services',
    description:
      'Pet healthcare, livestock healthcare, poultry healthcare, consultations, vaccination, deworming, diagnosis, treatment, farm visits, and on-call veterinary care in Entebbe.',
    path: '/services',
  });

  return (
    <div>
      <PageHeader
        kicker="Veterinary Services"
        title="Animal treatment, preventive medicine, and farm visits."
        description="Dependable care for dogs, cats, cattle, goats, sheep, pigs, poultry flocks, and horses in Entebbe and surrounding areas."
      />

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-3">
          {DETAILED_SERVICES.map((service) => (
            <article
              key={service.slug}
              className="flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white"
            >
              <div className="aspect-[4/3] w-full overflow-hidden bg-sage-100">
                <SafeImage
                  src={service.image}
                  alt={service.alt}
                  className="h-full w-full"
                  fallbackTitle={service.title}
                />
              </div>
              <div className="flex flex-1 flex-col p-6">
                <p className="text-xs text-ink-500">
                  {service.index} · {service.category}
                </p>
                <h2 className="mt-2 font-display text-xl font-semibold text-ink-900">
                  {service.title}
                </h2>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-ink-600">
                  {service.summary}
                </p>
                <div className="mt-5 pt-4 border-t border-sage-100">
                  <button
                    type="button"
                    onClick={() =>
                      onNavigate(
                        service.slug === 'on-call-veterinary-services'
                          ? '/book?mode=on-call'
                          : '/book',
                      )
                    }
                    className="text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                  >
                    Request this service
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

export function ShopPage({ initialCategory = 'all' }: { initialCategory?: string }) {
  usePageSeo({
    title: 'Veterinary Shop in Entebbe | Medicines, Feeds & Supplies',
    description:
      'Browse veterinary medicines, vaccines, dewormers, animal feeds, supplements, poultry supplies, pet supplies, and livestock equipment from Hope Veterinary Services.',
    path: '/shop',
  });

  const [category, setCategory] = useState(initialCategory);
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const query = category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
    fetch(`/api/public/catalog${query}`)
      .then(async (res) => {
        if (!res.ok) throw new Error('Unable to load catalogue');
        return (await res.json()) as { products: PublicProduct[] };
      })
      .then((data) => {
        if (!cancelled) setProducts(data.products);
      })
      .catch(() => {
        if (!cancelled) setError('Unable to reach the product catalogue right now.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [category]);

  const filtered = products.filter((item) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      item.name.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      item.sku.toLowerCase().includes(q)
    );
  });

  return (
    <div>
      <PageHeader
        kicker="Veterinary Shop & Pharmacy"
        title="Animal health products and farm supplies."
        description="Connected directly to the Hope Veterinary Services product catalogue. Call or message us on WhatsApp to confirm stock or arrange pickup along Entebbe Road."
      />

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {SHOP_CATEGORIES.map((cat) => (
              <button
                key={cat.key}
                type="button"
                onClick={() => setCategory(cat.key)}
                className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  category === cat.key
                    ? 'bg-forest-800 text-white'
                    : 'bg-sage-100 text-ink-700 hover:bg-sage-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search medicines, feeds, SKU…"
              className="pl-9"
              aria-label="Search veterinary shop products"
            />
          </div>
        </div>

        {error && (
          <div className="mt-8 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-36 animate-pulse rounded-lg border border-sage-200 bg-sage-100/70"
              />
            ))}
          </div>
        ) : filtered.length > 0 ? (
          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((product) => (
              <article
                key={product.id}
                className="flex flex-col justify-between rounded-lg border border-sage-200 bg-white p-6"
              >
                <div>
                  <p className="text-xs text-ink-500 capitalize">
                    {product.category.replace('_', ' ')} · {product.sku}
                  </p>
                  <h2 className="mt-2 font-display text-lg font-semibold text-ink-900">
                    {product.name}
                  </h2>
                  <p className="mt-1 text-xs text-ink-600">
                    {product.requiresPrescription
                      ? 'Veterinary prescription guidance required'
                      : 'Over-the-counter supply'}
                  </p>
                </div>

                <div className="mt-6 flex items-end justify-between border-t border-sage-100 pt-4">
                  <div>
                    <p className="font-mono text-base font-semibold text-forest-800 tabular-nums">
                      {product.priceApproved && product.sellPriceUgx !== null
                        ? formatUgx(product.sellPriceUgx)
                        : 'Price on enquiry'}
                    </p>
                    <p className="text-xs text-ink-500">
                      Per {product.unit} · {product.stockQty > 0 ? `${product.stockQty} in stock` : 'Out of stock'}
                    </p>
                  </div>
                  <a
                    href={`${BUSINESS.phones[0].whatsappHref}?text=${encodeURIComponent(`Hello Hope Veterinary Services, I would like to enquire about ${product.name} (${product.sku}).`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-forest-800 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Enquire
                  </a>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="mt-10 grid gap-8 rounded-lg border border-sage-200 bg-white p-6 sm:p-8 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5">
              <div className="aspect-[4/3] overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
                <SafeImage
                  src={PHOTO_ASSETS.pharmacy}
                  alt="Hope Veterinary Services pharmacy shelves"
                  className="h-full w-full"
                />
              </div>
            </div>
            <div className="lg:col-span-7">
              <h2 className="font-display text-xl font-semibold text-ink-900">
                {search ? 'No matching products found' : 'Shop catalogue syncing soon'}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-600">
                {search
                  ? 'Try another search term or switch categories to view available items.'
                  : 'We do not display placeholder prices or invented inventory. Products will appear here automatically as they are added inside the Pharmacy & Inventory management portal.'}
              </p>
              <p className="mt-3 text-sm text-ink-600">
                We stock medicines, vaccines, dewormers, animal feeds, supplements, poultry
                supplies, pet supplies, and livestock equipment. Contact us directly for current
                availability:
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <a
                  href={BUSINESS.phones[0].href}
                  className="inline-flex h-10 items-center gap-2 rounded-md bg-forest-800 px-4 text-sm font-medium text-white hover:bg-forest-900"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                  Call {BUSINESS.phones[0].display}
                </a>
                <a
                  href={BUSINESS.phones[0].whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-10 items-center gap-2 rounded-md border border-sage-300 px-4 text-sm font-medium text-forest-800 hover:bg-sage-50"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  WhatsApp Enquiry
                </a>
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function BlogPage({
  slug,
  onNavigate,
}: {
  slug?: string;
  onNavigate: (path: string) => void;
}) {
  usePageSeo({
    title: slug
      ? 'Animal Health Article | Hope Veterinary Services'
      : 'Animal Health Blog | Hope Veterinary Services Entebbe',
    description:
      'Practical veterinary guides on livestock management, poultry care, pet vaccination, and disease prevention from Hope Veterinary Services.',
    path: slug ? `/blog/${slug}` : '/blog',
  });

  const [posts, setPosts] = useState<BlogPostRow[]>([]);
  const [article, setArticle] = useState<BlogPostRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const url = slug ? `/api/public/blog/${encodeURIComponent(slug)}` : '/api/public/blog';
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error('Not found');
        return (await res.json()) as { posts?: BlogPostRow[]; post?: BlogPostRow };
      })
      .then((data) => {
        if (cancelled) return;
        if (slug) setArticle(data.post ?? null);
        else setPosts(data.posts ?? []);
      })
      .catch(() => {
        if (!cancelled) setError(slug ? 'Article not found.' : 'Unable to load articles.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (slug) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6 lg:py-16">
        <button
          type="button"
          onClick={() => onNavigate('/blog')}
          className="inline-flex items-center gap-2 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Animal Health Blog
        </button>

        {loading ? (
          <p className="mt-8 text-sm text-ink-500">Loading article…</p>
        ) : error || !article ? (
          <div className="mt-8 rounded-lg border border-sage-200 bg-white p-8">
            <h1 className="font-display text-2xl font-bold text-ink-900">Article unavailable</h1>
            <p className="mt-2 text-sm text-ink-600">{error ?? 'This article could not be found.'}</p>
          </div>
        ) : (
          <article className="mt-8">
            <p className="text-xs text-ink-500">
              {article.category} · By {article.authorName}
              {article.publishedAt
                ? ` · ${new Date(article.publishedAt).toLocaleDateString()}`
                : ''}
            </p>
            <h1 className="mt-3 font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
              {article.title}
            </h1>
            <p className="mt-4 text-lg leading-relaxed text-ink-600">{article.excerpt}</p>
            {article.coverImageUrl && (
              <div className="mt-8 aspect-[16/9] overflow-hidden rounded-lg border border-sage-200 bg-sage-100">
                <SafeImage
                  src={article.coverImageUrl}
                  alt={article.title}
                  className="h-full w-full"
                />
              </div>
            )}
            <div className="mt-8 space-y-4 whitespace-pre-line text-base leading-relaxed text-ink-700">
              {article.content}
            </div>
          </article>
        )}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        kicker="Animal Health Blog"
        title="Practical veterinary guidance for owners and farmers."
        description="Articles published by Hope Veterinary Services covering animal health, disease prevention, livestock care, and vaccination schedules."
      />

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        {loading ? (
          <p className="text-sm text-ink-500">Loading published articles…</p>
        ) : error ? (
          <p className="text-sm text-red-700">{error}</p>
        ) : posts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-sage-300 bg-sage-50/70 p-10">
            <h2 className="font-display text-lg font-semibold text-ink-900">
              Articles coming soon
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-600">
              Published animal health guidance authored through the Website CMS in the management
              portal will appear here automatically.
            </p>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {posts.map((post) => (
              <article
                key={post.id}
                className="flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white"
              >
                {post.coverImageUrl && (
                  <div className="aspect-[16/9] overflow-hidden bg-sage-100">
                    <SafeImage
                      src={post.coverImageUrl}
                      alt={post.title}
                      className="h-full w-full"
                    />
                  </div>
                )}
                <div className="flex flex-1 flex-col p-6">
                  <p className="text-xs text-ink-500">
                    {post.category} · {post.authorName}
                  </p>
                  <h2 className="mt-2 font-display text-lg font-semibold text-ink-900">
                    {post.title}
                  </h2>
                  <p className="mt-2 flex-1 text-sm leading-relaxed text-ink-600">
                    {post.excerpt}
                  </p>
                  <div className="mt-5 border-t border-sage-100 pt-4">
                    <button
                      type="button"
                      onClick={() => onNavigate(`/blog/${post.slug}`)}
                      className="text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                    >
                      Read article
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

export function BookPage({
  onCallMode = false,
  initialService,
}: {
  onCallMode?: boolean;
  initialService?: string;
}) {
  usePageSeo({
    title: onCallMode
      ? 'Request On-Call Veterinary Services | Entebbe'
      : 'Book a Veterinary Appointment | Hope Veterinary Services',
    description:
      'Schedule a clinic consultation, vaccination, deworming, farm visit, or request urgent on-call veterinary services in Abaita Ababiri, Entebbe, Uganda.',
    path: onCallMode ? '/book?mode=on-call' : '/book',
  });

  return (
    <div>
      <PageHeader
        kicker={onCallMode ? 'Emergency / On-Call Dispatch' : 'Appointment Booking'}
        title={
          onCallMode
            ? 'Request on-call veterinary services.'
            : 'Book a clinic consultation or farm visit.'
        }
        description="Submit your request directly to our clinic system. For urgent cases requiring immediate attention, please call us directly."
      />

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-6">
            <div className="rounded-lg border border-sage-200 bg-white p-6">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Urgent On-Call Lines
              </h2>
              <p className="mt-2 text-sm text-ink-600">
                Call or message directly on WhatsApp if your animal needs immediate veterinary
                attention.
              </p>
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
                      className="text-xs font-medium text-forest-800 hover:underline underline-offset-4"
                    >
                      WhatsApp
                    </a>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-8">
            <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
              <ServiceRequestForm
                defaultServiceType={
                  initialService ||
                  (onCallMode ? 'On-Call Emergency' : 'Veterinary Consultation')
                }
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function ContactPage({ settings }: { settings: PublicSiteSettings }) {
  usePageSeo({
    title: 'Contact Hope Veterinary Services | Abaita Ababiri, Entebbe',
    description:
      'Contact Hope Veterinary Services in Abaita Ababiri along Entebbe Road, Uganda. Call +256766781392 or +256746523215 for consultations, pharmacy supplies, and farm visits.',
    path: '/contact',
  });

  return (
    <div>
      <PageHeader
        kicker="Contact Us"
        title="Reach Hope Veterinary Services in Entebbe."
        description={BUSINESS.location}
      />

      <section className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:px-8 lg:py-20">
        <div className="grid gap-10 lg:grid-cols-12">
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-5">
              <div>
                <h2 className="font-display text-sm font-semibold text-ink-900">Location</h2>
                <p className="mt-1 text-sm text-ink-600">{BUSINESS.location}</p>
              </div>
              <div className="border-t border-sage-100 pt-4">
                <h2 className="font-display text-sm font-semibold text-ink-900">
                  Telephone & WhatsApp
                </h2>
                <div className="mt-2 space-y-2.5 text-sm">
                  {BUSINESS.phones.map((phone) => (
                    <div key={phone.raw} className="flex items-center justify-between gap-3">
                      <a
                        href={phone.href}
                        className="font-mono text-forest-800 hover:underline underline-offset-4 tabular-nums"
                      >
                        {phone.display}
                      </a>
                      <a
                        href={phone.whatsappHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-forest-700 hover:underline underline-offset-4"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Chat on WhatsApp
                      </a>
                    </div>
                  ))}
                </div>
              </div>
              {settings.openingHours && (
                <div className="border-t border-sage-100 pt-4">
                  <h2 className="font-display text-sm font-semibold text-ink-900">
                    Opening Hours
                  </h2>
                  <p className="mt-1 text-sm text-ink-600">{settings.openingHours}</p>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-lg border border-sage-200 bg-white p-6 sm:p-8">
              <h2 className="font-display text-lg font-semibold text-ink-900 mb-5">
                Send a message or service request
              </h2>
              <ServiceRequestForm />
            </div>
          </div>
        </div>
      </section>
    </div>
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
