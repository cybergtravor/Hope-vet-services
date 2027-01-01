/**
 * @fileoverview Website Catalogue CMS Editors:
 * - `ServicesEditor`: CRUD editor for the 12 public veterinary service detail pages (`services_content`).
 * - `ProductsEditor`: CRUD editor for public shop products, images, and `priceApproved` visibility.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ImagePlus, Pencil, Trash2 } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { DEFAULT_SERVICE_PAGES, FULL_SHOP_CATEGORIES } from '@/src/config/services-catalog.ts';
import type { AdminProductRow, ServicePageContent } from '@/src/types/domain.ts';
import { formatUgx } from '@/src/lib/utils.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';

function toSlug(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 120);
}

async function uploadAdminImage(file: File): Promise<string> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Only JPEG, PNG, and WebP images are supported.');
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error('Image must be 2 MB or smaller.');
  }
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
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? 'Upload failed.');
  }
  const data = (await res.json()) as { url: string };
  return data.url;
}

export function ServicesEditor() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<ServicePageContent[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [category, setCategory] = useState('Clinical Care');
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [animalsCovered, setAnimalsCovered] = useState('');
  const [whatToExpectText, setWhatToExpectText] = useState('');
  const [whenToSeekText, setWhenToSeekText] = useState('');
  const [relatedSlugsText, setRelatedSlugsText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [sortOrder, setSortOrder] = useState('1');
  const [isPublished, setIsPublished] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadServices = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/services');
      if (res.ok) {
        const d = (await res.json()) as { services: ServicePageContent[] };
        setItems(d.services);
      }
    } catch {
      setError('Unable to load services.');
    }
  }, []);

  useEffect(() => {
    void loadServices();
  }, [loadServices]);

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setSlug('');
    setCategory('Clinical Care');
    setSummary('');
    setDescription('');
    setAnimalsCovered('');
    setWhatToExpectText('');
    setWhenToSeekText('');
    setRelatedSlugsText('');
    setImageUrl('');
    setSortOrder(String(items.length + 1));
    setIsPublished(true);
  };

  const loadIntoForm = (svc: ServicePageContent, existingId?: number) => {
    setEditingId(existingId ?? null);
    setTitle(svc.title);
    setSlug(svc.slug);
    setCategory(svc.category);
    setSummary(svc.summary);
    setDescription(svc.description);
    setAnimalsCovered(svc.animalsCovered);
    setWhatToExpectText(svc.whatToExpect.join('\n'));
    setWhenToSeekText(svc.whenToSeekHelp.join('\n'));
    setRelatedSlugsText(svc.relatedSlugs.join(', '));
    setImageUrl(svc.imageUrl);
    setSortOrder(String(svc.sortOrder));
    setIsPublished(svc.isPublished);
    setMessage(null);
    setError(null);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const url = await uploadAdminImage(file);
      setImageUrl(url);
      setMessage('Service image uploaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    const payload = {
      title: title.trim(),
      slug: (slug.trim() || toSlug(title)).toLowerCase(),
      category: category.trim(),
      summary: summary.trim(),
      description: description.trim(),
      animalsCovered: animalsCovered.trim(),
      whatToExpect: whatToExpectText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      whenToSeekHelp: whenToSeekText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      relatedSlugs: relatedSlugsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      imageUrl: imageUrl.trim(),
      sortOrder: Number.parseInt(sortOrder, 10) || 0,
      isPublished,
    };

    const res = await authFetch(
      editingId ? `/api/admin/services/${editingId}` : '/api/admin/services',
      {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(err.error ?? 'Could not save service.');
      return;
    }
    setMessage(editingId ? 'Service updated.' : 'Service saved to CMS.');
    resetForm();
    await loadServices();
  };

  const handleDelete = async (id: number) => {
    await authFetch(`/api/admin/services/${id}`, { method: 'DELETE' });
    if (editingId === id) resetForm();
    await loadServices();
  };

  const savedSlugs = new Set(items.map((i) => i.slug));

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-ink-900">
            {editingId ? 'Edit Service Page' : 'Create / Override Service'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-forest-800 hover:underline"
            >
              Cancel edit
            </button>
          )}
        </div>
        {message && (
          <p className="rounded-md bg-sage-100 px-3 py-2 text-xs text-forest-900">{message}</p>
        )}
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}

        <div className="space-y-1.5">
          <Label htmlFor="svc-title">Service title</Label>
          <Input
            id="svc-title"
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (!editingId && !slug) setSlug(toSlug(e.target.value));
            }}
            required
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="svc-slug">URL slug</Label>
            <Input
              id="svc-slug"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="cattle-healthcare"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="svc-cat">Category</Label>
            <Input
              id="svc-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              required
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-animals">Animals covered</Label>
          <Input
            id="svc-animals"
            value={animalsCovered}
            onChange={(e) => setAnimalsCovered(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-summary">Short summary</Label>
          <Textarea
            id="svc-summary"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="min-h-[64px]"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-desc">Full description</Label>
          <Textarea
            id="svc-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="min-h-[96px]"
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-expect">What customers expect (one per line)</Label>
          <Textarea
            id="svc-expect"
            value={whatToExpectText}
            onChange={(e) => setWhatToExpectText(e.target.value)}
            className="min-h-[76px]"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-seek">When to seek vet help (one per line)</Label>
          <Textarea
            id="svc-seek"
            value={whenToSeekText}
            onChange={(e) => setWhenToSeekText(e.target.value)}
            className="min-h-[76px]"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-related">Related service slugs (comma-separated)</Label>
          <Input
            id="svc-related"
            value={relatedSlugsText}
            onChange={(e) => setRelatedSlugsText(e.target.value)}
            placeholder="farm-visits, deworming"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="svc-img">Featured image URL</Label>
          <div className="flex gap-2">
            <Input
              id="svc-img"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="/src/assets/images/..."
              required
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => void handleUpload(e)}
              className="sr-only"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              title="Upload image"
              aria-label="Upload service image"
            >
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Label htmlFor="svc-order">Order</Label>
            <Input
              id="svc-order"
              type="number"
              min={0}
              max={999}
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="w-20 font-mono tabular-nums"
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input
              type="checkbox"
              checked={isPublished}
              onChange={(e) => setIsPublished(e.target.checked)}
            />
            Published
          </label>
        </div>
        <Button type="submit" className="w-full">
          {editingId ? 'Update Service' : 'Save Service'}
        </Button>
      </form>

      <div className="space-y-6 lg:col-span-7">
        <div className="rounded-lg border border-sage-200 bg-white">
          <div className="border-b border-sage-200 px-5 py-4">
            <h2 className="font-display text-base font-semibold text-ink-900">
              Customised Services in Database ({items.length})
            </h2>
          </div>
          {items.length === 0 ? (
            <p className="px-5 py-8 text-center text-sm text-ink-500">
              No custom overrides saved yet. All 12 default service pages are live — click Edit on
              any default below to customise its copy or image.
            </p>
          ) : (
            <ul className="divide-y divide-sage-100">
              {items.map((svc) => (
                <li
                  key={svc.id ?? svc.slug}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-ink-900">{svc.title}</p>
                    <p className="text-xs text-ink-500">
                      /{svc.slug} · {svc.isPublished ? 'Published' : 'Hidden'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => loadIntoForm(svc, svc.id)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                    {svc.id && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => void handleDelete(svc.id!)}
                        aria-label={`Delete ${svc.title}`}
                      >
                        <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-lg border border-sage-200 bg-white">
          <div className="border-b border-sage-200 px-5 py-4">
            <h3 className="font-display text-sm font-semibold text-ink-900">
              Default 12 Service Templates
            </h3>
          </div>
          <ul className="grid divide-y divide-sage-100 sm:grid-cols-2 sm:divide-y-0">
            {DEFAULT_SERVICE_PAGES.filter((d) => !savedSlugs.has(d.slug)).map((def) => (
              <li
                key={def.slug}
                className="flex items-center justify-between gap-2 border-b border-sage-100 px-4 py-3 text-sm"
              >
                <span className="truncate text-ink-800">{def.title}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => loadIntoForm(def)}
                >
                  Customise
                </Button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

export function ProductsEditor() {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<AdminProductRow[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>('veterinary_medicines');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [unit, setUnit] = useState('bottle');
  const [costPriceUgx, setCostPriceUgx] = useState('0');
  const [sellPriceUgx, setSellPriceUgx] = useState('0');
  const [priceApproved, setPriceApproved] = useState(false);
  const [stockQty, setStockQty] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [expiryDate, setExpiryDate] = useState('');
  const [batchNumber, setBatchNumber] = useState('');
  const [requiresPrescription, setRequiresPrescription] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadProducts = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/products');
      if (res.ok) {
        const d = (await res.json()) as { products: AdminProductRow[] };
        setItems(d.products);
      }
    } catch {
      setError('Unable to load products.');
    }
  }, []);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  const resetForm = () => {
    setEditingId(null);
    setSku('');
    setName('');
    setCategory('veterinary_medicines');
    setDescription('');
    setImageUrl('');
    setUnit('bottle');
    setCostPriceUgx('0');
    setSellPriceUgx('0');
    setPriceApproved(false);
    setStockQty('0');
    setReorderLevel('5');
    setExpiryDate('');
    setBatchNumber('');
    setRequiresPrescription(false);
    setIsActive(true);
  };

  const loadIntoForm = (p: AdminProductRow) => {
    setEditingId(p.id);
    setSku(p.sku);
    setName(p.name);
    setCategory(p.category);
    setDescription(p.description ?? '');
    setImageUrl(p.imageUrl ?? '');
    setUnit(p.unit);
    setCostPriceUgx(String(p.costPriceUgx ?? '0'));
    setSellPriceUgx(String(p.sellPriceUgx ?? '0'));
    setPriceApproved(Boolean(p.priceApproved));
    setStockQty(String(p.stockQty));
    setReorderLevel(String(p.reorderLevel ?? 5));
    setExpiryDate(p.expiryDate ?? '');
    setBatchNumber(p.batchNumber ?? '');
    setRequiresPrescription(Boolean(p.requiresPrescription));
    setIsActive(Boolean(p.isActive));
    setMessage(null);
    setError(null);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const url = await uploadAdminImage(file);
      setImageUrl(url);
      setMessage('Product image uploaded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);
    const payload = {
      sku: sku.trim(),
      name: name.trim(),
      category,
      description: description.trim(),
      imageUrl: imageUrl.trim() || null,
      unit: unit.trim(),
      costPriceUgx: costPriceUgx.trim() || '0',
      sellPriceUgx: sellPriceUgx.trim() || '0',
      priceApproved,
      stockQty: Number.parseInt(stockQty, 10) || 0,
      reorderLevel: Number.parseInt(reorderLevel, 10) || 5,
      expiryDate: expiryDate.trim() || null,
      batchNumber: batchNumber.trim() || null,
      requiresPrescription,
      isActive,
    };

    const res = await authFetch(
      editingId ? `/api/admin/products/${editingId}` : '/api/admin/products',
      {
        method: editingId ? 'PATCH' : 'POST',
        body: JSON.stringify(payload),
      },
    );
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(err.error ?? 'Could not save product.');
      return;
    }
    setMessage(editingId ? 'Product updated.' : 'Product added to catalogue.');
    resetForm();
    await loadProducts();
  };

  const handleDelete = async (id: number) => {
    await authFetch(`/api/admin/products/${id}`, { method: 'DELETE' });
    if (editingId === id) resetForm();
    await loadProducts();
  };

  const todayIso = clinicToday();

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-4 rounded-lg border border-sage-200 bg-white p-6 lg:col-span-5"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-ink-900">
            {editingId ? 'Edit Shop Product' : 'Add Shop Product'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="text-xs font-medium text-forest-800 hover:underline"
            >
              Cancel edit
            </button>
          )}
        </div>
        {message && (
          <p className="rounded-md bg-sage-100 px-3 py-2 text-xs text-forest-900">{message}</p>
        )}
        {error && <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-800">{error}</p>}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="prd-sku">SKU / Code</Label>
            <Input
              id="prd-sku"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="e.g. HVS-MED-001"
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="prd-unit">Unit</Label>
            <Input
              id="prd-unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="bottle, bag, dose"
              required
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prd-name">Product name</Label>
          <Input
            id="prd-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prd-cat">Category</Label>
          <Select
            id="prd-cat"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {FULL_SHOP_CATEGORIES.filter((c) => c.key !== 'all').map((cat) => (
              <option key={cat.key} value={cat.key}>
                {cat.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prd-desc">Description</Label>
          <Textarea
            id="prd-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="min-h-[72px]"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="prd-img">Product image URL</Label>
          <div className="flex gap-2">
            <Input
              id="prd-img"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="/uploads/... or https://..."
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => void handleUpload(e)}
              className="sr-only"
            />
            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              title="Upload product image"
              aria-label="Upload product image"
            >
              <ImagePlus className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="prd-cost">Cost price (UGX)</Label>
            <Input
              id="prd-cost"
              type="number"
              min={0}
              value={costPriceUgx}
              onChange={(e) => setCostPriceUgx(e.target.value)}
              className="font-mono tabular-nums"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="prd-sell">Sell price (UGX)</Label>
            <Input
              id="prd-sell"
              type="number"
              min={0}
              value={sellPriceUgx}
              onChange={(e) => setSellPriceUgx(e.target.value)}
              className="font-mono tabular-nums"
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="prd-qty">Stock quantity</Label>
            <Input
              id="prd-qty"
              type="number"
              min={0}
              value={stockQty}
              onChange={(e) => setStockQty(e.target.value)}
              className="font-mono tabular-nums"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="prd-reorder">Reorder level</Label>
            <Input
              id="prd-reorder"
              type="number"
              min={0}
              value={reorderLevel}
              onChange={(e) => setReorderLevel(e.target.value)}
              className="font-mono tabular-nums"
            />
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="prd-expiry">Expiry date (optional)</Label>
            <Input
              id="prd-expiry"
              type="date"
              value={expiryDate}
              onChange={(e) => setExpiryDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="prd-batch">Batch number</Label>
            <Input
              id="prd-batch"
              value={batchNumber}
              onChange={(e) => setBatchNumber(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-2 pt-1 text-sm text-ink-700">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={priceApproved}
              onChange={(e) => setPriceApproved(e.target.checked)}
            />
            Approve selling price for public website display
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={requiresPrescription}
              onChange={(e) => setRequiresPrescription(e.target.checked)}
            />
            Requires veterinary authorisation (Rx)
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Active in catalogue
          </label>
        </div>
        <Button type="submit" className="w-full">
          {editingId ? 'Update Product' : 'Save Product'}
        </Button>
      </form>

      <div className="rounded-lg border border-sage-200 bg-white lg:col-span-7">
        <div className="border-b border-sage-200 px-5 py-4">
          <h2 className="font-display text-base font-semibold text-ink-900">
            Shop Inventory & Catalogue ({items.length})
          </h2>
          <p className="mt-1 text-xs text-ink-500">
            Expired items are automatically hidden from the public Veterinary Shop. Unapproved
            prices show as “Price on enquiry”.
          </p>
        </div>
        {items.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-ink-500">
            No products added yet. Only real inventory should be entered here.
          </p>
        ) : (
          <ul className="divide-y divide-sage-100">
            {items.map((p) => {
              const expired = Boolean(p.expiryDate && p.expiryDate < todayIso);
              return (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-ink-900">{p.name}</p>
                      {expired && (
                        <span className="inline-flex items-center gap-1 rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-medium text-red-800">
                          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                          Expired — Hidden Publicly
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-ink-500 font-mono tabular-nums">
                      {p.sku} · Qty {p.stockQty} ·{' '}
                      {p.priceApproved && p.sellPriceUgx
                        ? formatUgx(p.sellPriceUgx)
                        : 'Price hidden (unapproved)'}
                      {p.expiryDate ? ` · Exp ${p.expiryDate}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => loadIntoForm(p)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => void handleDelete(p.id)}
                      aria-label={`Delete ${p.name}`}
                    >
                      <Trash2 className="h-4 w-4 text-red-700" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
