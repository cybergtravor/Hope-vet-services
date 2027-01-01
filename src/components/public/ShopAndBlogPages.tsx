/**
 * @fileoverview Public Veterinary Shop (`/shop`) and Animal Health Blog (`/blog`,
 * `/blog/:slug`) pages. Shop hides expired stock and unapproved prices (enforced by
 * `GET /api/public/catalog`). Blog renders only published CMS articles from PostgreSQL.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  MessageCircle,
  Phone,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { BUSINESS, PHOTO_ASSETS } from '@/src/config/business.ts';
import { BLOG_CATEGORIES, FULL_SHOP_CATEGORIES } from '@/src/config/services-catalog.ts';
import type { BlogPostRow, PublicProduct } from '@/src/types/domain.ts';
import { useOnlineStatus } from '@/src/hooks/useOnlineStatus.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId, formatUgx } from '@/src/lib/utils.ts';
import { SafeImage } from '@/src/components/shared/SafeImage.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { usePageSeo } from '@/src/hooks/usePageSeo.ts';

const CATEGORY_LABEL_MAP = new Map<string, string>(
  FULL_SHOP_CATEGORIES.map((c) => [c.key, c.label]),
);

function formatCategoryLabel(key: string): string {
  return CATEGORY_LABEL_MAP.get(key) ?? key.replace(/_/g, ' ');
}

function ProductEnquiryModal({
  product,
  onClose,
}: {
  product: PublicProduct;
  onClose: () => void;
}) {
  const isOnline = useOnlineStatus();
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [preferredContactMethod, setPreferredContactMethod] = useState<'phone' | 'whatsapp'>('phone');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<'submitted' | 'queued' | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      requestKind: 'product_enquiry' as const,
      fullName: fullName.trim(),
      phone: phone.trim(),
      location: location.trim() || 'Entebbe Area',
      animalType: 'Shop Product Enquiry',
      animalCount: 1,
      serviceType: `Product Enquiry: ${product.name} (${product.sku})`,
      urgency: 'routine' as const,
      preferredContactMethod,
      notes: notes.trim() || `Enquiring about availability and guidance for ${product.name}.`,
    };

    setSubmitting(true);
    try {
      if (!isOnline) {
        await queueOfflineMutation('service_requests', 'create', payload, clientMutationId);
        setStatus('queued');
      } else {
        const res = await fetch('/api/service-requests', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(err.error ?? 'Unable to send product enquiry.');
        }
        setStatus('submitted');
      }
    } catch (err) {
      if (err instanceof TypeError) {
        await queueOfflineMutation('service_requests', 'create', payload, clientMutationId);
        setStatus('queued');
      } else {
        setError(err instanceof Error ? err.message : 'Could not send enquiry.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="enquiry-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-lg rounded-lg border border-sage-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-forest-700">
              {formatCategoryLabel(product.category)} · {product.sku}
            </p>
            <h2
              id="enquiry-modal-title"
              className="mt-1 font-display text-xl font-bold text-ink-900"
            >
              Enquire about {product.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close enquiry dialog"
            className="rounded-md p-1 text-ink-500 hover:bg-sage-100 hover:text-ink-900"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {product.requiresPrescription && (
          <div className="mt-4 flex items-start gap-2.5 rounded-md border border-gold-500/50 bg-gold-100/60 p-3 text-xs text-ink-800">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
            <p>
              This item requires veterinary authorisation before dispensing and cannot be purchased
              online. Submitting an enquiry lets our team advise you on assessment requirements.
            </p>
          </div>
        )}

        {status ? (
          <div className="mt-5 space-y-4">
            <div className="flex items-start gap-3 rounded-md border border-sage-300 bg-sage-100 p-4 text-sm text-forest-900">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-forest-800" aria-hidden="true" />
              <p>
                {status === 'queued'
                  ? 'Your enquiry is saved offline and will send once you reconnect.'
                  : 'Your product enquiry has been received. Hope Veterinary Services will contact you to confirm availability and pricing.'}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={onClose}>
                Done
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
            {error && (
              <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {error}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pe-name">Your name</Label>
                <Input
                  id="pe-name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pe-phone">Telephone</Label>
                <Input
                  id="pe-phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  required
                  placeholder="+256 7XX XXX XXX"
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pe-location">Your area</Label>
                <Input
                  id="pe-location"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Abaita Ababiri"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pe-method">Preferred reply</Label>
                <Select
                  id="pe-method"
                  value={preferredContactMethod}
                  onChange={(e) =>
                    setPreferredContactMethod(e.target.value === 'whatsapp' ? 'whatsapp' : 'phone')
                  }
                >
                  <option value="phone">Phone call</option>
                  <option value="whatsapp">WhatsApp</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pe-notes">Quantity or question</Label>
              <Textarea
                id="pe-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="min-h-[84px]"
                placeholder="Tell us the quantity you need or any questions about this product."
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sage-100 pt-4">
              <a
                href={`${BUSINESS.phones[0].whatsappHref}?text=${encodeURIComponent(`Hello Hope Veterinary Services, I would like to enquire about ${product.name} (${product.sku}).`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-medium text-forest-800 hover:underline underline-offset-4"
              >
                <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                Ask on WhatsApp instead
              </a>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={onClose}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submitting}>
                  {submitting ? 'Sending…' : 'Send Enquiry'}
                </Button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function ShopPage({ initialCategory = 'all' }: { initialCategory?: string }) {
  usePageSeo({
    title: 'Veterinary Shop in Entebbe | Medicines, Feeds & Equipment',
    description:
      'Browse veterinary medicines, vaccines, dewormers, animal and poultry feeds, supplements, vitamins, pet-care products, and livestock equipment from Hope Veterinary Services.',
    path: '/shop',
  });

  const [category, setCategory] = useState(initialCategory);
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<PublicProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enquiryProduct, setEnquiryProduct] = useState<PublicProduct | null>(null);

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
        if (!cancelled) {
          const todayIso = clinicToday();
          setProducts(
            data.products.filter((p) => !p.expiryDate || p.expiryDate >= todayIso),
          );
        }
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
      formatCategoryLabel(item.category).toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.sku.toLowerCase().includes(q)
    );
  });

  return (
    <div>
      <section className="border-b border-sage-200 bg-sage-50/70 py-14 lg:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-medium text-forest-700">Veterinary Shop & Pharmacy</p>
          <h1 className="mt-2 max-w-3xl font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
            Animal health products, feeds, and farm equipment.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-600">
            Live catalogue connected to our pharmacy inventory. Expired stock is automatically
            hidden, and prices appear only where approved for publication. Visit the shop or send
            an enquiry — online checkout is not currently enabled.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {FULL_SHOP_CATEGORIES.map((cat) => (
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

          <div className="relative w-full shrink-0 lg:w-72">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-400"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products, feeds, SKU…"
              className="pl-9"
              aria-label="Search veterinary shop products"
            />
          </div>
        </div>

        {/* Responsible Pharmacy Notice */}
        <div className="mt-6 flex items-start gap-2.5 rounded-md border border-sage-200 bg-white px-4 py-3 text-xs text-ink-600">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-forest-800" aria-hidden="true" />
          <p>
            Prescription veterinary medicines require professional veterinary guidance before
            dispensing. Products shown here are for enquiry and in-shop collection at{' '}
            {BUSINESS.location}.
          </p>
        </div>

        {error && (
          <div className="mt-8 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {loading ? (
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-64 animate-pulse rounded-lg border border-sage-200 bg-sage-100/70"
              />
            ))}
          </div>
        ) : filtered.length > 0 ? (
          <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((product) => (
              <article
                key={product.id}
                className="flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white"
              >
                <div className="aspect-[16/10] w-full overflow-hidden bg-sage-100">
                  <SafeImage
                    src={product.imageUrl || PHOTO_ASSETS.pharmacy}
                    alt={product.name}
                    className="h-full w-full"
                    fallbackTitle={product.name}
                  />
                </div>
                <div className="flex flex-1 flex-col p-5">
                  <p className="text-xs text-ink-500">
                    {formatCategoryLabel(product.category)} · {product.sku}
                  </p>
                  <h2 className="mt-1.5 font-display text-lg font-semibold text-ink-900">
                    {product.name}
                  </h2>
                  {product.description && (
                    <p className="mt-2 text-sm leading-relaxed text-ink-600">
                      {product.description}
                    </p>
                  )}
                  <p className="mt-3 text-xs font-medium text-ink-700">
                    {product.requiresPrescription
                      ? 'Veterinary authorisation required — cannot be purchased online'
                      : 'Available for in-shop enquiry and collection'}
                  </p>

                  <div className="mt-auto flex items-end justify-between gap-3 border-t border-sage-100 pt-4 mt-5">
                    <div>
                      <p className="font-mono text-base font-semibold text-forest-800 tabular-nums">
                        {product.priceApproved && product.sellPriceUgx !== null
                          ? formatUgx(product.sellPriceUgx)
                          : 'Price on enquiry'}
                      </p>
                      <p className="text-xs text-ink-500">
                        Per {product.unit} ·{' '}
                        {product.stockQty > 0 ? 'In stock' : 'Currently out of stock'}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setEnquiryProduct(product)}
                    >
                      Enquire
                    </Button>
                  </div>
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
                {search || category !== 'all'
                  ? 'No matching products in this view'
                  : 'Catalogue items are being added'}
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-600">
                {search || category !== 'all'
                  ? 'Try clearing your search or selecting All Products. You can also call or message us to check current shop stock.'
                  : 'We do not publish placeholder prices or invented inventory. Products appear here automatically once entered and approved in the Shop Products manager.'}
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

      {enquiryProduct && (
        <ProductEnquiryModal
          product={enquiryProduct}
          onClose={() => setEnquiryProduct(null)}
        />
      )}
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
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [posts, setPosts] = useState<BlogPostRow[]>([]);
  const [article, setArticle] = useState<BlogPostRow | null>(null);
  const [relatedPosts, setRelatedPosts] = useState<BlogPostRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  usePageSeo({
    title: slug && article
      ? `${article.title} | Hope Veterinary Services`
      : 'Animal Health Blog | Hope Veterinary Services Entebbe',
    description:
      slug && article
        ? article.seoDescription || article.excerpt
        : 'Educational veterinary articles on pet care, poultry management, livestock health, animal nutrition, vaccination, disease prevention, farm hygiene, and responsible healthcare.',
    path: slug ? `/blog/${slug}` : '/blog',
  });

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const url = slug ? `/api/public/blog/${encodeURIComponent(slug)}` : '/api/public/blog';
    fetch(url)
      .then(async (res) => {
        if (!res.ok) throw new Error('Not found');
        return (await res.json()) as {
          posts?: BlogPostRow[];
          post?: BlogPostRow;
          relatedPosts?: BlogPostRow[];
        };
      })
      .then((data) => {
        if (cancelled) return;
        if (slug) {
          setArticle(data.post ?? null);
          setRelatedPosts(data.relatedPosts ?? []);
        } else {
          setPosts(data.posts ?? []);
        }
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
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:py-16">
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
            <p className="mt-2 text-sm text-ink-600">
              {error ?? 'This article could not be found.'}
            </p>
          </div>
        ) : (
          <>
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
              <div className="mt-10 rounded-lg border border-sage-200 bg-sage-50/70 p-5 text-xs text-ink-600">
                Educational guidance only. Always consult a qualified veterinary practitioner before
                administering prescription medicines or diagnosing serious illness.
              </div>
            </article>

            {relatedPosts.length > 0 && (
              <section className="mt-14 border-t border-sage-200 pt-10">
                <h2 className="font-display text-xl font-bold text-ink-900">
                  Related Articles
                </h2>
                <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {relatedPosts.map((rel) => (
                    <article
                      key={rel.id}
                      className="flex flex-col overflow-hidden rounded-lg border border-sage-200 bg-white"
                    >
                      {rel.coverImageUrl && (
                        <div className="aspect-[16/10] overflow-hidden bg-sage-100">
                          <SafeImage
                            src={rel.coverImageUrl}
                            alt={rel.title}
                            className="h-full w-full"
                          />
                        </div>
                      )}
                      <div className="flex flex-1 flex-col p-5">
                        <p className="text-xs text-ink-500">{rel.category}</p>
                        <h3 className="mt-1 font-display text-base font-semibold text-ink-900">
                          {rel.title}
                        </h3>
                        <button
                          type="button"
                          onClick={() => onNavigate(`/blog/${rel.slug}`)}
                          className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                        >
                          Read article
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    );
  }

  const visiblePosts =
    selectedCategory === 'all'
      ? posts
      : posts.filter((p) => p.category.toLowerCase() === selectedCategory.toLowerCase());

  return (
    <div>
      <section className="border-b border-sage-200 bg-sage-50/70 py-14 lg:py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <p className="text-xs font-medium text-forest-700">Animal Health Blog</p>
          <h1 className="mt-2 max-w-3xl font-display text-3xl font-bold tracking-tight text-ink-900 sm:text-4xl">
            Educational guides for pet owners and farmers.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-ink-600">
            Practical, responsible veterinary content published through Hope Veterinary Services.
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              selectedCategory === 'all'
                ? 'bg-forest-800 text-white'
                : 'bg-sage-100 text-ink-700 hover:bg-sage-200'
            }`}
          >
            All Topics
          </button>
          {BLOG_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selectedCategory === cat
                  ? 'bg-forest-800 text-white'
                  : 'bg-sage-100 text-ink-700 hover:bg-sage-200'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>

        <div className="mt-10">
          {loading ? (
            <p className="text-sm text-ink-500">Loading published articles…</p>
          ) : error ? (
            <p className="text-sm text-red-700">{error}</p>
          ) : visiblePosts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-sage-300 bg-sage-50/70 p-10">
              <h2 className="font-display text-lg font-semibold text-ink-900">
                {selectedCategory === 'all'
                  ? 'Articles coming soon'
                  : `No published articles under "${selectedCategory}" yet`}
              </h2>
              <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-600">
                Educational articles created and published inside the Website CMS will appear here
                automatically.
              </p>
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {visiblePosts.map((post) => (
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
                      {post.publishedAt
                        ? ` · ${new Date(post.publishedAt).toLocaleDateString()}`
                        : ''}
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
                        className="inline-flex items-center gap-1.5 text-sm font-medium text-forest-800 hover:underline underline-offset-4"
                      >
                        Read article
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
