/**
 * @fileoverview Pharmacy Catalogue & Batch/Expiry Tracking manager (`PharmacyCatalogBatches`).
 * Manages product records, categories, batch receipts (`product_batches`), expiry alerts
 * (expired & near-expiry within 60 days), and FEFO stock visibility.
 */
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, PackagePlus, Pill, Plus, ShieldAlert, X } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import type {
  AdminProductRow,
  PrescriptionRow,
  ProductBatchRow,
  ProductCategoryRow,
  SupplierRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label } from '@/src/components/ui/fields.tsx';

function formatUgx(n: number): string {
  return `UGX ${Math.round(n).toLocaleString()}`;
}

interface BatchIntelPayload {
  asOf: string;
  totalAtRiskCostUgx: number;
  totalAtRiskRetailUgx: number;
  buckets: {
    expired: { batches: number; units: number; costValueUgx: number; retailValueUgx: number };
    d30: { batches: number; units: number; costValueUgx: number; retailValueUgx: number };
    d60: { batches: number; units: number; costValueUgx: number; retailValueUgx: number };
    d90: { batches: number; units: number; costValueUgx: number; retailValueUgx: number };
    healthy: { batches: number; units: number; costValueUgx: number; retailValueUgx: number };
  };
}

export function PharmacyCatalogBatches({
  initialTab = 'catalogue',
  title = 'Pharmacy & Veterinary Shop',
  canManageCatalog,
  canManageBatches,
  canDispense,
}: {
  initialTab?: 'catalogue' | 'batches' | 'dispensing';
  title?: string;
  canManageCatalog: boolean;
  canManageBatches: boolean;
  canDispense: boolean;
}) {
  const [tab, setTab] = useState<'catalogue' | 'batches' | 'dispensing'>(initialTab);
  const [products, setProducts] = useState<AdminProductRow[]>([]);
  const [categories, setCategories] = useState<ProductCategoryRow[]>([]);
  const [batches, setBatches] = useState<ProductBatchRow[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [rxRows, setRxRows] = useState<PrescriptionRow[]>([]);
  const [batchIntel, setBatchIntel] = useState<BatchIntelPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Category adder
  const [newCategoryName, setNewCategoryName] = useState('');

  // Product form
  const [editingId, setEditingId] = useState<number | null>(null);
  const [showProdForm, setShowProdForm] = useState(false);
  const [pName, setPName] = useState('');
  const [pSku, setPSku] = useState('');
  const [pBarcode, setPBarcode] = useState('');
  const [pCategory, setPCategory] = useState('Veterinary medicines');
  const [pDescription, setPDescription] = useState('');
  const [pUnit, setPUnit] = useState('bottle');
  const [pCost, setPCost] = useState('');
  const [pRetail, setPRetail] = useState('');
  const [pWholesale, setPWholesale] = useState('');
  const [pStock, setPStock] = useState('0');
  const [pMinStock, setPMinStock] = useState('5');
  const [pImageUrl, setPImageUrl] = useState('');
  const [pRx, setPRx] = useState(false);
  const [pApproved, setPApproved] = useState(false);
  const [pActive, setPActive] = useState(true);

  // Batch form
  const [bProductId, setBProductId] = useState('');
  const [bSupplierId, setBSupplierId] = useState('');
  const [bNumber, setBNumber] = useState('');
  const [bMfgDate, setBMfgDate] = useState('');
  const [bExpDate, setBExpDate] = useState('');
  const [bPrice, setBPrice] = useState('');
  const [bQty, setBQty] = useState('');
  const [bLocation, setBLocation] = useState('Main Store');

  // Dispensing modal
  const [dispenseTarget, setDispenseTarget] = useState<PrescriptionRow | null>(null);
  const [dispenseProdId, setDispenseProdId] = useState('');
  const [dispenseBatchId, setDispenseBatchId] = useState('');
  const [dispenseQty, setDispenseQty] = useState('1');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, cRes, bRes, sRes, rxRes, iRes] = await Promise.all([
        authFetch('/api/pharmacy/products'),
        authFetch('/api/pharmacy/categories'),
        authFetch('/api/pharmacy/batches'),
        authFetch('/api/pharmacy/suppliers'),
        authFetch('/api/pharmacy/prescriptions/pending'),
        authFetch('/api/pharmacy/batches/intelligence'),
      ]);
      if (pRes.ok) setProducts(((await pRes.json()) as { products: AdminProductRow[] }).products ?? []);
      if (cRes.ok) setCategories(((await cRes.json()) as { categories: ProductCategoryRow[] }).categories ?? []);
      if (bRes.ok) setBatches(((await bRes.json()) as { batches: ProductBatchRow[] }).batches ?? []);
      if (sRes.ok) setSuppliers(((await sRes.json()) as { suppliers: SupplierRow[] }).suppliers ?? []);
      if (rxRes.ok) setRxRows(((await rxRes.json()) as { prescriptions: PrescriptionRow[] }).prescriptions ?? []);
      if (iRes.ok) setBatchIntel((await iRes.json()) as BatchIntelPayload);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const resetProductForm = () => {
    setEditingId(null);
    setPName('');
    setPSku('');
    setPBarcode('');
    setPCategory(categories[0]?.name || 'Veterinary medicines');
    setPDescription('');
    setPUnit('unit');
    setPCost('');
    setPRetail('');
    setPWholesale('');
    setPStock('0');
    setPMinStock('5');
    setPImageUrl('');
    setPRx(false);
    setPApproved(false);
    setPActive(true);
    setShowProdForm(false);
  };

  const editProduct = (p: AdminProductRow) => {
    setEditingId(p.id);
    setPName(p.name);
    setPSku(p.sku);
    setPBarcode(p.barcode ?? '');
    setPCategory(p.category);
    setPDescription(p.description ?? '');
    setPUnit(p.unit);
    setPCost(p.costPriceUgx);
    setPRetail(p.sellPriceUgx ?? '');
    setPWholesale(p.wholesalePriceUgx ?? '');
    setPStock(String(p.stockQty));
    setPMinStock(String(p.reorderLevel));
    setPImageUrl(p.imageUrl ?? '');
    setPRx(p.requiresPrescription);
    setPApproved(p.priceApproved);
    setPActive(p.isActive);
    setShowProdForm(true);
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name: pName.trim(),
      sku: pSku.trim(),
      barcode: pBarcode.trim() || null,
      category: pCategory,
      description: pDescription.trim(),
      unit: pUnit.trim(),
      costPriceUgx: Number(pCost) || 0,
      sellPriceUgx: Number(pRetail) || 0,
      wholesalePriceUgx: Number(pWholesale) || 0,
      stockQty: editingId ? undefined : Number(pStock) || 0,
      reorderLevel: Number(pMinStock) || 5,
      imageUrl: pImageUrl.trim() || null,
      requiresPrescription: pRx,
      priceApproved: pApproved,
      isActive: pActive,
    };
    const res = await authFetch(editingId ? `/api/pharmacy/products/${editingId}` : '/api/pharmacy/products', {
      method: editingId ? 'PATCH' : 'POST',
      body: JSON.stringify(payload),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Could not save product.' });
      return;
    }
    setNotice({ kind: 'ok', text: editingId ? 'Product updated.' : 'Product registered.' });
    resetProductForm();
    void loadAll();
  };

  const addCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    const res = await authFetch('/api/pharmacy/categories', {
      method: 'POST',
      body: JSON.stringify({ name: newCategoryName.trim() }),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Could not add category.' });
      return;
    }
    setNewCategoryName('');
    setNotice({ kind: 'ok', text: 'Custom category created.' });
    void loadAll();
  };

  const recordBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/pharmacy/batches', {
      method: 'POST',
      body: JSON.stringify({
        productId: Number(bProductId),
        supplierId: bSupplierId ? Number(bSupplierId) : null,
        batchNumber: bNumber.trim(),
        manufacturingDate: bMfgDate || null,
        expiryDate: bExpDate,
        purchasePriceUgx: Number(bPrice) || 0,
        quantityReceived: Number(bQty) || 0,
        location: bLocation.trim() || 'Main Store',
      }),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Could not save batch.' });
      return;
    }
    setBNumber('');
    setBMfgDate('');
    setBExpDate('');
    setBPrice('');
    setBQty('');
    setNotice({ kind: 'ok', text: 'Batch recorded and stock updated in ledger.' });
    void loadAll();
  };

  const submitDispense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispenseTarget) return;
    const res = await authFetch(`/api/pharmacy/prescriptions/${dispenseTarget.id}/dispense-batch`, {
      method: 'POST',
      body: JSON.stringify({
        productId: dispenseProdId ? Number(dispenseProdId) : null,
        batchId: dispenseBatchId ? Number(dispenseBatchId) : null,
        dispensedQty: Number(dispenseQty) || dispenseTarget.quantity,
      }),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Dispensing blocked.' });
      return;
    }
    setNotice({ kind: 'ok', text: `Dispensed Rx #${dispenseTarget.id} with batch audit record.` });
    setDispenseTarget(null);
    void loadAll();
  };

  const authorizeRx = async (rx: PrescriptionRow) => {
    const res = await authFetch(`/api/clinic/prescriptions/${rx.id}/authorize`, {
      method: 'POST',
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Only authorised veterinarians can approve this prescription.' });
      return;
    }
    setNotice({ kind: 'ok', text: `Authorised RX-${rx.id} for dispensing.` });
    void loadAll();
  };

  const expiredBatches = batches.filter((b) => b.isExpired && b.quantityRemaining > 0);
  const nearExpiryBatches = batches.filter((b) => b.isNearExpiry && b.quantityRemaining > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">{title}</h1>
          <p className="mt-1 text-sm text-ink-600">
            Product catalogue, custom categories, batch expiry control, and prescription dispensing.
          </p>
        </div>
        {canManageCatalog && tab === 'catalogue' && (
          <Button type="button" onClick={() => setShowProdForm((v) => !v)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            {showProdForm ? 'Hide Form' : 'Register Product'}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-2 border-b border-sage-200 pb-3">
        {[
          { id: 'catalogue', label: `Product Catalogue (${products.length})` },
          { id: 'batches', label: `Batches & Expiry (${expiredBatches.length + nearExpiryBatches.length} alerts)` },
          { id: 'dispensing', label: `Prescription Dispensing (${rxRows.filter((r) => r.status === 'pending').length} pending)` },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id as typeof tab)}
            className={`rounded-md px-3.5 py-2 text-xs font-medium ${
              tab === item.id
                ? 'bg-forest-800 text-white'
                : 'border border-sage-200 bg-white text-ink-700 hover:bg-sage-50'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {notice && (
        <div
          className={`flex items-center justify-between rounded-md border px-4 py-3 text-xs ${
            notice.kind === 'err'
              ? 'border-red-200 bg-red-50 text-red-800'
              : 'border-sage-300 bg-sage-100 text-forest-900'
          }`}
          role="status"
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {tab === 'catalogue' && (
        <div className="space-y-5">
          {canManageCatalog && (
            <form onSubmit={(e) => void addCategory(e)} className="flex flex-wrap items-end gap-2 rounded-lg border border-sage-200 bg-white p-4">
              <div className="flex-1 min-w-[200px] space-y-1">
                <Label htmlFor="custom-cat">Add custom category</Label>
                <Input
                  id="custom-cat"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="e.g., Cold-chain supplies or Dairy accessories"
                />
              </div>
              <Button type="submit" variant="outline">
                Add Category
              </Button>
            </form>
          )}

          {showProdForm && canManageCatalog && (
            <form onSubmit={(e) => void saveProduct(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-ink-900">
                {editingId ? 'Edit Product' : 'Register New Product'}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1 lg:col-span-2">
                  <Label htmlFor="p-name">Product Name</Label>
                  <Input id="p-name" required value={pName} onChange={(e) => setPName(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-sku">SKU</Label>
                  <Input id="p-sku" required value={pSku} onChange={(e) => setPSku(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-barcode">Barcode</Label>
                  <Input id="p-barcode" value={pBarcode} onChange={(e) => setPBarcode(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-cat">Category</Label>
                  <select
                    id="p-cat"
                    value={pCategory}
                    onChange={(e) => setPCategory(e.target.value)}
                    className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.name}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-unit">Unit</Label>
                  <Input id="p-unit" required value={pUnit} onChange={(e) => setPUnit(e.target.value)} placeholder="bottle, bag, dose" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-cost">Purchase Price (UGX)</Label>
                  <Input id="p-cost" type="number" min={0} value={pCost} onChange={(e) => setPCost(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-retail">Retail Price (UGX)</Label>
                  <Input id="p-retail" type="number" min={0} value={pRetail} onChange={(e) => setPRetail(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="p-ws">Wholesale Price (UGX)</Label>
                  <Input id="p-ws" type="number" min={0} value={pWholesale} onChange={(e) => setPWholesale(e.target.value)} className="font-mono" />
                </div>
                {!editingId && (
                  <div className="space-y-1">
                    <Label htmlFor="p-stock">Opening Stock</Label>
                    <Input id="p-stock" type="number" min={0} value={pStock} onChange={(e) => setPStock(e.target.value)} className="font-mono" />
                  </div>
                )}
                <div className="space-y-1">
                  <Label htmlFor="p-min">Minimum Stock Alert</Label>
                  <Input id="p-min" type="number" min={0} value={pMinStock} onChange={(e) => setPMinStock(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1 lg:col-span-2">
                  <Label htmlFor="p-img">Product Image URL</Label>
                  <Input id="p-img" value={pImageUrl} onChange={(e) => setPImageUrl(e.target.value)} placeholder="https://… or /uploads/…" />
                </div>
                <div className="space-y-1 lg:col-span-4">
                  <Label htmlFor="p-desc">Description</Label>
                  <Input id="p-desc" value={pDescription} onChange={(e) => setPDescription(e.target.value)} />
                </div>
              </div>
              <div className="flex flex-wrap gap-5 text-xs text-ink-700">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={pRx} onChange={(e) => setPRx(e.target.checked)} />
                  Requires prescription (restricted dispensing)
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={pApproved} onChange={(e) => setPApproved(e.target.checked)} />
                  Approve price for public website shop
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={pActive} onChange={(e) => setPActive(e.target.checked)} />
                  Active
                </label>
              </div>
              <div className="flex gap-2">
                <Button type="submit">{editingId ? 'Save Changes' : 'Register Product'}</Button>
                <Button type="button" variant="outline" onClick={resetProductForm}>Cancel</Button>
              </div>
            </form>
          )}

          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">SKU / Barcode</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Purchase</th>
                  <th className="px-4 py-3 text-right">Retail</th>
                  <th className="px-4 py-3 text-right">Wholesale</th>
                  <th className="px-4 py-3 text-right">Stock</th>
                  <th className="px-4 py-3">Flags</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {loading ? (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-ink-500">Loading products…</td></tr>
                ) : products.length === 0 ? (
                  <tr><td colSpan={9} className="px-4 py-8 text-center text-ink-500">No products registered yet.</td></tr>
                ) : (
                  products.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-medium text-ink-900">{p.name}</td>
                      <td className="px-4 py-3 font-mono text-ink-600">
                        {p.sku}
                        {p.barcode ? <span className="block text-[10px] text-ink-400">{p.barcode}</span> : null}
                      </td>
                      <td className="px-4 py-3 text-ink-600">{p.category}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatUgx(Number(p.costPriceUgx))}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">{formatUgx(Number(p.sellPriceUgx ?? 0))}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatUgx(Number(p.wholesalePriceUgx ?? 0))}</td>
                      <td className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${p.stockQty <= p.reorderLevel ? 'text-red-700' : 'text-forest-900'}`}>
                        {p.stockQty}
                      </td>
                      <td className="px-4 py-3 text-[11px] text-ink-600">
                        {[
                          p.requiresPrescription ? 'Rx' : 'OTC',
                          p.priceApproved ? 'Public Price' : 'Unapproved',
                          p.isActive ? 'Active' : 'Inactive',
                        ].join(' · ')}
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canManageCatalog && (
                          <button type="button" onClick={() => editProduct(p)} className="text-forest-800 hover:underline font-medium">
                            Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {tab === 'batches' && (
        <div className="space-y-5">
          {batchIntel && (
            <div className="rounded-lg border border-sage-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-sm font-bold text-ink-900">
                    Expiry Intelligence &amp; FEFO Value at Risk
                  </h2>
                  <p className="text-[11px] text-ink-500">
                    Active batches sorted First-Expiry-First-Out as of {batchIntel.asOf}. Cost at risk (≤60d + expired):{' '}
                    <strong className="font-mono text-ink-900">{formatUgx(batchIntel.totalAtRiskCostUgx)}</strong>
                    {' '}· Retail value: <strong className="font-mono text-ink-900">{formatUgx(batchIntel.totalAtRiskRetailUgx)}</strong>
                  </p>
                </div>
              </div>
              <div className="grid gap-2.5 grid-cols-2 lg:grid-cols-5 text-xs">
                {[
                  { label: 'Expired (Blocked)', data: batchIntel.buckets.expired, cls: 'border-red-200 bg-red-50/70 text-red-900' },
                  { label: '≤ 30 Days', data: batchIntel.buckets.d30, cls: 'border-amber-300 bg-amber-50/80 text-amber-950' },
                  { label: '31–60 Days', data: batchIntel.buckets.d60, cls: 'border-gold-300 bg-gold-50/70 text-gold-900' },
                  { label: '61–90 Days', data: batchIntel.buckets.d90, cls: 'border-sage-200 bg-sage-50/70 text-ink-800' },
                  { label: '> 90 Days (Healthy)', data: batchIntel.buckets.healthy, cls: 'border-sage-200 bg-white text-forest-900' },
                ].map((bk) => (
                  <div key={bk.label} className={`rounded-md border p-3 ${bk.cls}`}>
                    <p className="text-[10px] font-semibold uppercase tracking-wide">{bk.label}</p>
                    <p className="mt-1 font-mono text-sm font-bold tabular-nums">{formatUgx(bk.data.costValueUgx)}</p>
                    <p className="text-[10px] opacity-80 tabular-nums">{bk.data.batches} batch(es) · {bk.data.units} units</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {(expiredBatches.length > 0 || nearExpiryBatches.length > 0) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-xs text-red-900">
                <p className="inline-flex items-center gap-1.5 font-semibold">
                  <ShieldAlert className="h-4 w-4" />
                  Expired Batches Blocked: {expiredBatches.length}
                </p>
                <p className="mt-1">Expired medicines and vaccines are automatically prevented from dispensing and POS sale.</p>
              </div>
              <div className="rounded-lg border border-gold-300 bg-gold-50 p-4 text-xs text-gold-900">
                <p className="inline-flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4" />
                  Near-Expiry (≤60 days): {nearExpiryBatches.length}
                </p>
                <p className="mt-1">Prioritise valid near-expiry stock using First-Expiry-First-Out rotation.</p>
              </div>
            </div>
          )}

          {canManageBatches && (
            <form onSubmit={(e) => void recordBatch(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-ink-900 flex items-center gap-2">
                <PackagePlus className="h-4 w-4 text-forest-800" />
                Receive New Batch
              </h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="b-prod">Product</Label>
                  <select
                    id="b-prod"
                    required
                    value={bProductId}
                    onChange={(e) => setBProductId(e.target.value)}
                    className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
                  >
                    <option value="">Select product…</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b-sup">Supplier</Label>
                  <select
                    id="b-sup"
                    value={bSupplierId}
                    onChange={(e) => setBSupplierId(e.target.value)}
                    className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
                  >
                    <option value="">Optional supplier</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b-num">Batch Number</Label>
                  <Input id="b-num" required value={bNumber} onChange={(e) => setBNumber(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b-loc">Storage Location</Label>
                  <Input id="b-loc" value={bLocation} onChange={(e) => setBLocation(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b-mfg">Manufacturing Date</Label>
                  <Input id="b-mfg" type="date" value={bMfgDate} onChange={(e) => setBMfgDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b-exp">Expiry Date</Label>
                  <Input id="b-exp" type="date" required value={bExpDate} onChange={(e) => setBExpDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b-cost">Unit Purchase Price (UGX)</Label>
                  <Input id="b-cost" type="number" min={0} value={bPrice} onChange={(e) => setBPrice(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="b-qty">Quantity Received</Label>
                  <Input id="b-qty" type="number" required min={1} value={bQty} onChange={(e) => setBQty(e.target.value)} className="font-mono" />
                </div>
              </div>
              <Button type="submit">Record Batch Stock</Button>
            </form>
          )}

          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Batch #</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Mfg Date</th>
                  <th className="px-4 py-3">Expiry Date</th>
                  <th className="px-4 py-3 text-right">Received / Left</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {batches.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-ink-500">No batches recorded yet.</td></tr>
                ) : (
                  batches.map((b) => (
                    <tr key={b.id} className={b.isExpired && b.quantityRemaining > 0 ? 'bg-red-50/50' : b.isNearExpiry && b.quantityRemaining > 0 ? 'bg-gold-50/40' : ''}>
                      <td className="px-4 py-3 font-medium text-ink-900">{b.productName || `#${b.productId}`}</td>
                      <td className="px-4 py-3 font-mono">{b.batchNumber}</td>
                      <td className="px-4 py-3 text-ink-600">{b.supplierName || '—'}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">{b.manufacturingDate || '—'}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">{b.expiryDate}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {b.quantityReceived} / <span className="font-semibold">{b.quantityRemaining}</span>
                      </td>
                      <td className="px-4 py-3">{b.location}</td>
                      <td className={`px-4 py-3 font-medium ${b.isExpired ? 'text-red-700' : b.isNearExpiry ? 'text-gold-800' : 'text-forest-800'}`}>
                        {b.quantityRemaining === 0
                          ? 'Depleted'
                          : b.isExpired
                            ? 'Expired — Blocked'
                            : b.isNearExpiry
                              ? `Near expiry (${b.daysToExpiry}d)`
                              : 'Valid'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {tab === 'dispensing' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-4 py-3">Rx # / Patient</th>
                <th className="px-4 py-3">Medication</th>
                <th className="px-4 py-3">Dosage / Duration</th>
                <th className="px-4 py-3">Authorisation</th>
                <th className="px-4 py-3 text-right">Prescribed / Dispensed</th>
                <th className="px-4 py-3">Batch / Expiry</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {rxRows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-8 text-center text-ink-500">No prescriptions queued for dispensing.</td></tr>
              ) : (
                rxRows.map((rx) => {
                  const needsAuth = Boolean(rx.requiresVetAuth || rx.productRequiresPrescription);
                  const isAuthorised = Boolean(rx.authorizedAt);
                  const blockedForAuth = rx.status === 'pending' && needsAuth && !isAuthorised;
                  return (
                    <tr key={rx.id} className={blockedForAuth ? 'bg-gold-50/40' : ''}>
                      <td className="px-4 py-3">
                        <span className="font-mono font-semibold text-ink-900">RX-{rx.id}</span>
                        {(rx.animalName || rx.ownerName) && (
                          <div className="text-[11px] text-ink-500">
                            {rx.animalName || ''}{rx.animalCode ? ` (${rx.animalCode})` : ''}
                            {rx.ownerName ? ` · ${rx.ownerName}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-medium text-ink-900">
                        {rx.medicationName}
                        {rx.prescribedByName && (
                          <div className="text-[11px] font-normal text-ink-500">By {rx.prescribedByName}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-ink-600">
                        {rx.dosage} · {rx.frequency} · {rx.duration}
                      </td>
                      <td className="px-4 py-3">
                        {needsAuth ? (
                          isAuthorised ? (
                            <span className="text-forest-800 font-medium">
                              Authorised
                              {rx.authorizedByName && (
                                <span className="block text-[10px] font-normal text-ink-500">{rx.authorizedByName}</span>
                              )}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-gold-800">
                              <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              Pending Vet Auth
                            </span>
                          )
                        ) : (
                          <span className="text-ink-500">Not required</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {rx.quantity} / {rx.dispensedQty ?? 0}
                      </td>
                      <td className="px-4 py-3 font-mono text-ink-600">
                        {rx.batchNumber ? `${rx.batchNumber} (${rx.expiryDate ?? '—'})` : '—'}
                        {rx.dispensedByName && (
                          <span className="block font-sans text-[10px] text-ink-500">By {rx.dispensedByName}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 capitalize font-medium text-forest-800">{rx.status}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                        {blockedForAuth && canDispense && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => void authorizeRx(rx)}
                          >
                            Authorise
                          </Button>
                        )}
                        {rx.status === 'pending' && canDispense && (
                          <Button
                            type="button"
                            size="sm"
                            disabled={blockedForAuth}
                            title={blockedForAuth ? 'Veterinary authorisation is required before dispensing' : 'Dispense medication'}
                            onClick={() => {
                              setDispenseTarget(rx);
                              setDispenseProdId(rx.productId ? String(rx.productId) : '');
                              setDispenseBatchId('');
                              setDispenseQty(String(rx.quantity));
                            }}
                          >
                            <Pill className="h-3.5 w-3.5" aria-hidden="true" />
                            Dispense
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* Batch-Aware Dispense Modal */}
      {dispenseTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void submitDispense(e)} className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-ink-900">
                Dispense RX-{dispenseTarget.id}
              </h2>
              <button type="button" onClick={() => setDispenseTarget(null)} aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-ink-600">
              {dispenseTarget.medicationName} — Prescribed quantity:{' '}
              <strong className="font-mono">{dispenseTarget.quantity}</strong>
            </p>
            <div className="space-y-1">
              <Label htmlFor="d-prod">Pharmacy Product</Label>
              <select
                id="d-prod"
                value={dispenseProdId}
                onChange={(e) => {
                  setDispenseProdId(e.target.value);
                  setDispenseBatchId('');
                }}
                className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
              >
                <option value="">No stock deduction (external Rx)</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.stockQty} in stock)</option>
                ))}
              </select>
            </div>
            {dispenseProdId && (
              <div className="space-y-1">
                <Label htmlFor="d-batch">Select Valid Batch</Label>
                <select
                  id="d-batch"
                  value={dispenseBatchId}
                  onChange={(e) => setDispenseBatchId(e.target.value)}
                  className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs font-mono"
                >
                  <option value="">Use non-expired general stock</option>
                  {batches
                    .filter((b) => String(b.productId) === dispenseProdId && b.quantityRemaining > 0)
                    .map((b) => (
                      <option key={b.id} value={b.id} disabled={Boolean(b.isExpired)}>
                        {b.batchNumber} · exp {b.expiryDate} ({b.quantityRemaining} left)
                        {b.isExpired ? ' [EXPIRED - BLOCKED]' : ''}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="d-qty">Dispensed Quantity</Label>
              <Input
                id="d-qty"
                type="number"
                required
                min={1}
                value={dispenseQty}
                onChange={(e) => setDispenseQty(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDispenseTarget(null)}>Cancel</Button>
              <Button type="submit">Confirm Dispense</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
