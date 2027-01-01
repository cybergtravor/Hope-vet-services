/**
 * @fileoverview Website CMS Manager (`CmsManager`).
 * Manages Animal Health Blog articles, client testimonial approvals, and dynamic
 * `site_settings` (opening hours, social media links, doctor portrait/bio override).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ImagePlus, Pencil, Trash2 } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { BLOG_CATEGORIES } from '@/src/config/services-catalog.ts';
import type {
  BlogPostRow,
  PublicSiteSettings,
  TestimonialRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { PortfolioCmsManager } from './PortfolioCmsManager.tsx';
import { ProductsEditor, ServicesEditor } from './CatalogCmsManager.tsx';

function toSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
}

export function CmsManager({ canManage = true }: { canManage?: boolean } = {}) {
  const blogFileRef = useRef<HTMLInputElement | null>(null);
  const [section, setSection] = useState<
    'portfolio' | 'services' | 'products' | 'blog' | 'testimonials' | 'settings'
  >('portfolio');
  const [posts, setPosts] = useState<BlogPostRow[]>([]);
  const [testimonials, setTestimonials] = useState<TestimonialRow[]>([]);
  const [settings, setSettings] = useState<PublicSiteSettings>({
    openingHours: '',
    facebookUrl: '',
    instagramUrl: '',
    xUrl: '',
    linkedinUrl: '',
    doctorPortraitUrl: '',
    doctorBioOverride: '',
  });
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Blog form
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string>(BLOG_CATEGORIES[0]);
  const [excerpt, setExcerpt] = useState('');
  const [seoDescription, setSeoDescription] = useState('');
  const [content, setContent] = useState('');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [uploadingCover, setUploadingCover] = useState(false);
  const [publishNow, setPublishNow] = useState(true);

  // Testimonial form
  const [clientName, setClientName] = useState('');
  const [roleOrLocation, setRoleOrLocation] = useState('');
  const [animalOrService, setAnimalOrService] = useState('');
  const [quote, setQuote] = useState('');
  const [approveNow, setApproveNow] = useState(false);

  const loadAll = useCallback(async () => {
    setErrorMessage(null);
    try {
      const [blogRes, testRes, setRes] = await Promise.all([
        authFetch('/api/admin/cms/blog'),
        authFetch('/api/admin/cms/testimonials'),
        fetch('/api/public/settings'),
      ]);
      if (blogRes.ok) {
        const d = (await blogRes.json()) as { posts: BlogPostRow[] };
        setPosts(d.posts);
      }
      if (testRes.ok) {
        const d = (await testRes.json()) as { testimonials: TestimonialRow[] };
        setTestimonials(d.testimonials);
      }
      if (setRes.ok) {
        const d = (await setRes.json()) as { settings: PublicSiteSettings };
        setSettings({
          openingHours: d.settings.openingHours ?? '',
          facebookUrl: d.settings.facebookUrl ?? '',
          instagramUrl: d.settings.instagramUrl ?? '',
          xUrl: d.settings.xUrl ?? '',
          linkedinUrl: d.settings.linkedinUrl ?? '',
          doctorPortraitUrl: d.settings.doctorPortraitUrl ?? '',
          doctorBioOverride: d.settings.doctorBioOverride ?? '',
        });
      }
    } catch {
      setErrorMessage('Unable to load CMS content right now.');
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const resetBlogForm = () => {
    setEditingPostId(null);
    setTitle('');
    setCategory(BLOG_CATEGORIES[0]);
    setExcerpt('');
    setSeoDescription('');
    setContent('');
    setCoverImageUrl('');
    setPublishNow(true);
  };

  const handleEditPost = (post: BlogPostRow) => {
    setEditingPostId(post.id);
    setTitle(post.title);
    setCategory(post.category);
    setExcerpt(post.excerpt);
    setSeoDescription(post.seoDescription ?? '');
    setContent(post.content);
    setCoverImageUrl(post.coverImageUrl ?? '');
    setPublishNow(post.isPublished);
    setStatusMessage(null);
    setErrorMessage(null);
  };

  const handleBlogCoverUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage(null);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setErrorMessage('Only JPEG, PNG, and WebP images are supported.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorMessage('Image must be 2 MB or smaller.');
      return;
    }
    setUploadingCover(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });
      const res = await authFetch('/api/admin/uploads/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, originalName: file.name }),
      });
      if (!res.ok) throw new Error('Upload failed');
      const d = (await res.json()) as { url: string };
      setCoverImageUrl(d.url);
      setStatusMessage('Cover image uploaded.');
    } catch {
      setErrorMessage('Unable to upload cover image.');
    } finally {
      setUploadingCover(false);
      if (blogFileRef.current) blogFileRef.current.value = '';
    }
  };

  const handleSavePost = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    const slug = toSlug(title);
    const res = await authFetch(
      editingPostId ? `/api/admin/cms/blog/${editingPostId}` : '/api/admin/cms/blog',
      {
        method: editingPostId ? 'PATCH' : 'POST',
        body: JSON.stringify({
          title,
          ...(editingPostId ? {} : { slug }),
          category,
          excerpt,
          seoDescription: seoDescription || excerpt,
          content,
          coverImageUrl: coverImageUrl || null,
          authorName: 'Mukisa Isa',
          isPublished: publishNow,
        }),
      },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorMessage(err.error ?? 'Could not save article.');
      return;
    }
    resetBlogForm();
    setStatusMessage(editingPostId ? 'Article updated.' : 'Article saved.');
    await loadAll();
  };

  const handleTogglePost = async (post: BlogPostRow) => {
    await authFetch(`/api/admin/cms/blog/${post.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isPublished: !post.isPublished }),
    });
    await loadAll();
  };

  const handleDeletePost = async (id: number) => {
    await authFetch(`/api/admin/cms/blog/${id}`, { method: 'DELETE' });
    if (editingPostId === id) resetBlogForm();
    await loadAll();
  };

  const handleCreateTestimonial = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    const res = await authFetch('/api/admin/cms/testimonials', {
      method: 'POST',
      body: JSON.stringify({
        clientName,
        roleOrLocation,
        animalOrService,
        quote,
        isApproved: approveNow,
      }),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorMessage(err.error ?? 'Could not save testimonial.');
      return;
    }
    setClientName('');
    setRoleOrLocation('');
    setAnimalOrService('');
    setQuote('');
    setApproveNow(false);
    setStatusMessage('Testimonial saved.');
    await loadAll();
  };

  const handleToggleTestimonial = async (item: TestimonialRow) => {
    await authFetch(`/api/admin/cms/testimonials/${item.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isApproved: !item.isApproved }),
    });
    await loadAll();
  };

  const handleDeleteTestimonial = async (id: number) => {
    await authFetch(`/api/admin/cms/testimonials/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);
    setErrorMessage(null);
    const res = await authFetch('/api/admin/cms/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorMessage(err.error ?? 'Could not save settings.');
      return;
    }
    setStatusMessage('Website settings updated.');
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Website CMS
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Manage services, shop products, blog articles, doctor portfolio, verified testimonials,
            and business settings.
          </p>
        </div>

        <div className="flex flex-wrap gap-1 rounded-md bg-sage-100 p-1">
          {(['portfolio', 'services', 'products', 'blog', 'testimonials', 'settings'] as const).map(
            (tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setSection(tab);
                  setStatusMessage(null);
                  setErrorMessage(null);
                }}
                className={`rounded px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap ${
                  section === tab
                    ? 'bg-white text-forest-900 shadow-xs'
                    : 'text-ink-600 hover:text-ink-900'
                }`}
              >
                {tab === 'blog'
                  ? 'Health Blog'
                  : tab === 'portfolio'
                    ? 'Doctor Portfolio'
                    : tab === 'products'
                      ? 'Shop Products'
                      : tab}
              </button>
            ),
          )}
        </div>
      </div>

      {!canManage && (
        <div className="rounded-md border border-sage-200 bg-sage-50 px-4 py-2.5 text-xs text-ink-700">
          Read-only view — your role has permission to inspect website content without publishing or editing it.
        </div>
      )}
      {statusMessage && (
        <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-2.5 text-sm text-forest-900">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
          {errorMessage}
        </div>
      )}

      {section === 'portfolio' && <PortfolioCmsManager />}
      {section === 'services' && <ServicesEditor />}
      {section === 'products' && <ProductsEditor />}

      {section === 'blog' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleSavePost(e)}
            className="space-y-4 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base font-semibold text-ink-900">
                {editingPostId ? 'Edit Article' : 'Publish Article'}
              </h2>
              {editingPostId && (
                <button
                  type="button"
                  onClick={resetBlogForm}
                  className="text-xs font-medium text-forest-800 hover:underline"
                >
                  Cancel edit
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-blog-title">Title</Label>
              <Input
                id="cms-blog-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-blog-category">Category</Label>
              <Select
                id="cms-blog-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              >
                {BLOG_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-blog-excerpt">Short summary</Label>
              <Textarea
                id="cms-blog-excerpt"
                value={excerpt}
                onChange={(e) => setExcerpt(e.target.value)}
                required
                className="min-h-[72px]"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-blog-seo">SEO description (optional)</Label>
              <Input
                id="cms-blog-seo"
                value={seoDescription}
                onChange={(e) => setSeoDescription(e.target.value)}
                placeholder="Shown in search engine results"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-blog-content">Article body</Label>
              <Textarea
                id="cms-blog-content"
                value={content}
                onChange={(e) => setContent(e.target.value)}
                required
                className="min-h-[140px]"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-blog-cover">Featured image (optional)</Label>
              <div className="flex gap-2">
                <Input
                  id="cms-blog-cover"
                  value={coverImageUrl}
                  onChange={(e) => setCoverImageUrl(e.target.value)}
                  placeholder="/uploads/... or /src/assets/images/..."
                />
                <input
                  ref={blogFileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleBlogCoverUpload(e)}
                  className="sr-only"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  disabled={uploadingCover}
                  onClick={() => blogFileRef.current?.click()}
                  title="Upload cover image"
                  aria-label="Upload cover image"
                >
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={publishNow}
                onChange={(e) => setPublishNow(e.target.checked)}
              />
              Publish immediately
            </label>
            <Button type="submit" className="w-full" disabled={!canManage}>
              {editingPostId ? 'Update Article' : 'Save Article'}
            </Button>
          </form>

          <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
            <div className="border-b border-sage-200 px-5 py-4">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Saved Articles ({posts.length})
              </h2>
            </div>
            {posts.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-ink-500">
                No blog articles created yet.
              </p>
            ) : (
              <ul className="divide-y divide-sage-100">
                {posts.map((post) => (
                  <li
                    key={post.id}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-ink-900 truncate">{post.title}</p>
                      <p className="text-xs text-ink-500">
                        {post.category} · {post.isPublished ? 'Published' : 'Draft'}
                      </p>
                    </div>
                    {canManage && (
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleEditPost(post)}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleTogglePost(post)}
                        >
                          {post.isPublished ? 'Unpublish' : 'Publish'}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => void handleDeletePost(post.id)}
                          aria-label={`Delete ${post.title}`}
                        >
                          <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {section === 'testimonials' && (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={(e) => void handleCreateTestimonial(e)}
            className="space-y-4 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
          >
            <h2 className="font-display text-base font-semibold text-ink-900">
              Add Verified Client Testimonial
            </h2>
            <p className="text-xs text-ink-500">
              Only add genuine feedback provided by real clients. Unapproved entries remain hidden
              from the public website.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="cms-t-name">Client name</Label>
              <Input
                id="cms-t-name"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-t-loc">Location or role</Label>
              <Input
                id="cms-t-loc"
                value={roleOrLocation}
                onChange={(e) => setRoleOrLocation(e.target.value)}
                placeholder="e.g. Poultry Farmer, Entebbe"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-t-service">Animal / Service</Label>
              <Input
                id="cms-t-service"
                value={animalOrService}
                onChange={(e) => setAnimalOrService(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-t-quote">Client quote</Label>
              <Textarea
                id="cms-t-quote"
                value={quote}
                onChange={(e) => setQuote(e.target.value)}
                required
              />
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input
                type="checkbox"
                checked={approveNow}
                onChange={(e) => setApproveNow(e.target.checked)}
              />
              Approve for public display
            </label>
            <Button type="submit" className="w-full" disabled={!canManage}>
              Save Testimonial
            </Button>
          </form>

          <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
            <div className="border-b border-sage-200 px-5 py-4">
              <h2 className="font-display text-base font-semibold text-ink-900">
                Testimonials ({testimonials.length})
              </h2>
            </div>
            {testimonials.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-ink-500">
                No testimonials added yet.
              </p>
            ) : (
              <ul className="divide-y divide-sage-100">
                {testimonials.map((t) => (
                  <li key={t.id} className="space-y-2 px-5 py-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-ink-900">{t.clientName}</p>
                        <p className="text-xs text-ink-500">
                          {t.roleOrLocation || 'Client'} · {t.isApproved ? 'Approved' : 'Pending approval'}
                        </p>
                      </div>
                      {canManage && (
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleToggleTestimonial(t)}
                          >
                            {t.isApproved ? 'Hide' : 'Approve'}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => void handleDeleteTestimonial(t.id)}
                            aria-label={`Delete testimonial by ${t.clientName}`}
                          >
                            <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                          </Button>
                        </div>
                      )}
                    </div>
                    <p className="text-sm text-ink-700">“{t.quote}”</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {section === 'settings' && (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="max-w-2xl space-y-5 rounded-lg border border-sage-200 bg-white p-6"
        >
          <h2 className="font-display text-base font-semibold text-ink-900">
            Supplied Business Details & Links
          </h2>
          <div className="space-y-1.5">
            <Label htmlFor="cms-hours">Opening hours (leave blank if unconfirmed)</Label>
            <Input
              id="cms-hours"
              value={settings.openingHours ?? ''}
              onChange={(e) => setSettings({ ...settings, openingHours: e.target.value })}
              placeholder="e.g. Mon – Sat, 8:00 AM – 6:00 PM"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cms-portrait">Mukisa Isa portrait photograph URL</Label>
            <Input
              id="cms-portrait"
              value={settings.doctorPortraitUrl ?? ''}
              onChange={(e) => setSettings({ ...settings, doctorPortraitUrl: e.target.value })}
              placeholder="https://... or /images/..."
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cms-bio">Veterinarian biography override (optional)</Label>
            <Textarea
              id="cms-bio"
              value={settings.doctorBioOverride ?? ''}
              onChange={(e) => setSettings({ ...settings, doctorBioOverride: e.target.value })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="cms-fb">Facebook URL</Label>
              <Input
                id="cms-fb"
                value={settings.facebookUrl ?? ''}
                onChange={(e) => setSettings({ ...settings, facebookUrl: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-ig">Instagram URL</Label>
              <Input
                id="cms-ig"
                value={settings.instagramUrl ?? ''}
                onChange={(e) => setSettings({ ...settings, instagramUrl: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-x">X / Twitter URL</Label>
              <Input
                id="cms-x"
                value={settings.xUrl ?? ''}
                onChange={(e) => setSettings({ ...settings, xUrl: e.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cms-li">LinkedIn URL</Label>
              <Input
                id="cms-li"
                value={settings.linkedinUrl ?? ''}
                onChange={(e) => setSettings({ ...settings, linkedinUrl: e.target.value })}
              />
            </div>
          </div>
          <Button type="submit" disabled={!canManage}>Save Website Settings</Button>
        </form>
      )}
    </div>
  );
}
