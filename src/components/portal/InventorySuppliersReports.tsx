/**
 * @fileoverview Pharmacy Operations & Reporting modules:
 * - `InventoryLedgerManager`: Immutable stock movement ledger (`stock_transactions`) & adjustments.
 * - `SuppliersPurchasesManager`: Approved suppliers, purchase orders, GRN batch receipts & payments.
 * - `PharmacyReportsView`: Daily/monthly sales, gross margins, stock valuation, expiry & cashier reports.
 */
import { Overlay } from '@/src/components/ui/overlay.tsx';
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Printer, RotateCcw, WifiOff, X, XCircle } from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { exportTables } from '@/src/lib/export-csv.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import type {
  AdminProductRow,
  PharmacyReportsBundle,
  PurchaseOrderDetailRow,
  StockMovementRow,
  SupplierPaymentRow,
  SupplierRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label } from '@/src/components/ui/fields.tsx';

function formatUgx(n: number): string {
  return `UGX ${Math.round(n).toLocaleString()}`;
}

export function InventoryLedgerManager({
  canManage,
  isOnline = true,
  initialSearch = '',
}: {
  canManage: boolean;
  isOnline?: boolean;
  initialSearch?: string;
}) {
  const [search, setSearch] = useState(initialSearch);
  const [products, setProducts] = useState<AdminProductRow[]>([]);
  const [movements, setMovements] = useState<StockMovementRow[]>([]);
  const [valuation, setValuation] = useState<{
    totalSkus: number;
    totalUnits: number;
    costValueUgx: number;
    retailValueUgx: number;
    potentialMarginUgx: number;
    lowStockCount: number;
  } | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [productId, setProductId] = useState('');
  const [txType, setTxType] = useState<'purchase' | 'adjustment' | 'transfer' | 'return' | 'damaged' | 'expired' | 'stocktake'>('adjustment');
  const [qty, setQty] = useState('');
  const [fromLoc, setFromLoc] = useState('Main Store');
  const [toLoc, setToLoc] = useState('Clinic Dispensary');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');

  const loadAll = useCallback(async () => {
    if (!isOnline) {
      const [cachedProds, cachedMovs] = await Promise.all([
        offlineDb.products.toArray(),
        offlineDb.stockTransactions.toArray(),
      ]);
      const mappedProds = cachedProds.map((p) => {
        const d = p.data as Record<string, unknown>;
        return {
          id: p.serverId ?? 0,
          name: String(d['name'] ?? 'Product'),
          sku: String(d['sku'] ?? ''),
          category: String(d['category'] ?? 'General'),
          sellPriceUgx: String(d['sellPriceUgx'] ?? d['priceUgx'] ?? '0'),
          costPriceUgx: String(d['costPriceUgx'] ?? '0'),
          stockQty: Number(d['stockQty'] ?? 0),
          reorderLevel: Number(d['reorderLevel'] ?? 5),
        } as unknown as AdminProductRow;
      }).filter((p) => p.id > 0);
      setProducts(mappedProds);
      const prodNameMap = new Map(mappedProds.map((p) => [p.id, p.name]));
      const mappedMovs = cachedMovs
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((m, idx) => {
          const d = m.data as Record<string, unknown>;
          const pid = Number(d['productId'] ?? 0);
          return {
            id: m.serverId ?? -(idx + 1),
            productId: pid,
            productName: prodNameMap.get(pid) ?? String(d['productName'] ?? `#${pid}`),
            transactionType: String(d['transactionType'] ?? 'adjustment'),
            quantityChange: Number(d['quantityChange'] ?? 0),
            balanceAfter: d['balanceAfter'] !== undefined ? Number(d['balanceAfter']) : null,
            reason: d['reason'] ? String(d['reason']) : null,
            reference: d['reference'] ? String(d['reference']) : null,
            notes: d['notes'] ? String(d['notes']) : (m.syncState !== 'synced' ? 'Pending offline sync' : null),
            recordedByName: m.syncState !== 'synced' ? 'Local Device (Pending)' : String(d['recordedByName'] ?? 'Staff'),
            createdAt: String(d['createdAt'] ?? m.updatedAt),
          } as unknown as StockMovementRow;
        });
      setMovements(mappedMovs);
      const totalUnits = mappedProds.reduce((s, p) => s + Number(p.stockQty ?? 0), 0);
      const costValueUgx = mappedProds.reduce((s, p) => s + Number(p.stockQty ?? 0) * Number(p.costPriceUgx ?? 0), 0);
      const retailValueUgx = mappedProds.reduce((s, p) => s + Number(p.stockQty ?? 0) * Number(p.sellPriceUgx ?? 0), 0);
      const lowStockCount = mappedProds.filter((p) => Number(p.stockQty ?? 0) <= Number(p.reorderLevel ?? 5)).length;
      setValuation({
        totalSkus: mappedProds.length,
        totalUnits,
        costValueUgx,
        retailValueUgx,
        potentialMarginUgx: retailValueUgx - costValueUgx,
        lowStockCount,
      });
      return;
    }
    const [pRes, lRes, vRes] = await Promise.all([
      authFetch('/api/pharmacy/products'),
      authFetch('/api/pharmacy/stock/ledger'),
      authFetch('/api/pharmacy/stock/valuation'),
    ]);
    if (pRes.ok) setProducts(((await pRes.json()) as { products: AdminProductRow[] }).products ?? []);
    if (lRes.ok) setMovements(((await lRes.json()) as { movements: StockMovementRow[] }).movements ?? []);
    if (vRes.ok) {
      const d = (await vRes.json()) as { valuation: typeof valuation };
      setValuation(d.valuation);
    }
  }, [isOnline]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const submitMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericQty = Number(qty);
    const pid = Number(productId);
    const prod = products.find((p) => p.id === pid);
    if (!Number.isFinite(numericQty) || (txType !== 'stocktake' && numericQty === 0)) {
      setNotice({ kind: 'err', text: 'Enter a valid non-zero quantity.' });
      return;
    }
    if (!isOnline) {
      const quantityChange =
        txType === 'damaged' || txType === 'expired'
          ? -Math.abs(numericQty)
          : txType === 'purchase' || txType === 'return'
            ? Math.abs(numericQty)
            : txType === 'stocktake' && prod
              ? numericQty - prod.stockQty
              : numericQty;
      if (quantityChange === 0) {
        setNotice({ kind: 'err', text: 'No stock delta to record.' });
        return;
      }
      await queueOfflineMutation(
        'stock_transactions',
        'create',
        {
          productId: pid,
          transactionType: txType,
          quantity: numericQty,
          quantityChange,
          fromLocation: txType === 'transfer' ? fromLoc : null,
          toLocation: txType === 'transfer' ? toLoc : null,
          reason: reason.trim(),
          reference: reference.trim() || null,
          productName: prod?.name ?? `#${pid}`,
          balanceAfter: prod ? prod.stockQty + quantityChange : null,
          createdAt: new Date().toISOString(),
        },
        createMutationId(),
      );
      setQty('');
      setReason('');
      setReference('');
      setNotice({ kind: 'ok', text: 'Stock movement saved offline and queued for ledger sync.' });
      void loadAll();
      return;
    }
    const res = await authFetch('/api/pharmacy/stock/adjust', {
      method: 'POST',
      body: JSON.stringify({
        productId: pid,
        transactionType: txType,
        quantity: numericQty,
        fromLocation: txType === 'transfer' ? fromLoc : null,
        toLocation: txType === 'transfer' ? toLoc : null,
        reason: reason.trim(),
        reference: reference.trim() || null,
      }),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Could not record stock movement.' });
      return;
    }
    setQty('');
    setReason('');
    setReference('');
    setNotice({ kind: 'ok', text: 'Stock ledger updated.' });
    void loadAll();
  };

  const lowStockItems = products.filter((p) => p.stockQty <= p.reorderLevel);
  const term = search.trim().toLowerCase();
  const visibleProducts = products.filter(
    (p) => !term || p.name.toLowerCase().includes(term) || p.sku.toLowerCase().includes(term),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
          Stock
        </h1>
        <p className="mt-1 text-sm text-ink-600">
          What is in stock and every movement in or out.
        </p>
        {!isOnline && (
          <p className="mt-2 inline-flex items-center gap-1.5 text-xs text-gold-700">
            <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            Offline. These are the last saved balances. New movements will be sent later.
          </p>
        )}
      </div>

      {valuation && (
        <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-sage-200 bg-white p-4">
            <p className="text-xs text-ink-500">Value at cost</p>
            <p className="mt-1 text-xl font-semibold text-ink-900 tabular-nums">{formatUgx(valuation.costValueUgx)}</p>
          </div>
          <div className="rounded-lg border border-sage-200 bg-white p-4">
            <p className="text-xs text-ink-500">Value at selling price</p>
            <p className="mt-1 text-xl font-semibold text-forest-900 tabular-nums">{formatUgx(valuation.retailValueUgx)}</p>
          </div>
          <div className="rounded-lg border border-sage-200 bg-white p-4">
            <p className="text-xs text-ink-500">Units in stock</p>
            <p className="mt-1 text-xl font-semibold text-ink-900 tabular-nums">{valuation.totalUnits.toLocaleString()}</p>
          </div>
          <div className="rounded-lg border border-sage-200 bg-white p-4">
            <p className="text-xs text-ink-500">Low stock</p>
            <p className={`mt-1 text-xl font-semibold tabular-nums ${valuation.lowStockCount > 0 ? 'text-red-700' : 'text-forest-900'}`}>
              {valuation.lowStockCount}
            </p>
          </div>
        </div>
      )}

      {notice && (
        <div className={`rounded-md border px-4 py-3 text-xs ${notice.kind === 'err' ? 'border-red-200 bg-red-50 text-red-800' : 'border-sage-300 bg-sage-100 text-forest-900'}`}>
          {notice.text}
        </div>
      )}

      {canManage && (
        <form onSubmit={(e) => void submitMovement(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
          <h2 className="font-display text-base font-semibold text-ink-900">Record a stock movement</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="st-prod">Product</Label>
              <select
                id="st-prod"
                required
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
              >
                <option value="">Select product…</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} (qty {p.stockQty})</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="st-type">Movement Type</Label>
              <select
                id="st-type"
                value={txType}
                onChange={(e) => setTxType(e.target.value as typeof txType)}
                className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
              >
                <option value="purchase">Stock receiving (+)</option>
                <option value="adjustment">Adjustment (+/-)</option>
                <option value="transfer">Location transfer</option>
                <option value="return">Stock return (+)</option>
                <option value="damaged">Damaged write-off (-)</option>
                <option value="expired">Expired write-off (-)</option>
                <option value="stocktake">Stock-take (counted total)</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="st-qty">{txType === 'stocktake' ? 'Counted Physical Qty' : 'Quantity'}</Label>
              <Input id="st-qty" type="number" required value={qty} onChange={(e) => setQty(e.target.value)} className="font-mono" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="st-ref">Reference</Label>
              <Input id="st-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional doc #" />
            </div>
            {txType === 'transfer' && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="st-from">From Location</Label>
                  <Input id="st-from" value={fromLoc} onChange={(e) => setFromLoc(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="st-to">To Location</Label>
                  <Input id="st-to" value={toLoc} onChange={(e) => setToLoc(e.target.value)} />
                </div>
              </>
            )}
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="st-reason">Reason</Label>
              <Input id="st-reason" required value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain movement for audit trail" />
            </div>
          </div>
          <Button type="submit">Post Ledger Entry</Button>
        </form>
      )}

      {lowStockItems.length > 0 && (
        <section className="rounded-lg border border-gold-300 bg-gold-50/60 p-4 space-y-2">
          <h3 className="text-xs font-semibold text-gold-900">Low-Stock Products ({lowStockItems.length})</h3>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-800">
            {lowStockItems.map((item) => (
              <span key={item.id} className="tabular-nums">
                {item.name}: {item.stockQty}/{item.reorderLevel}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-display text-lg font-semibold text-ink-900">In stock now</h2>
          <Input
            type="search"
            aria-label="Search products"
            placeholder="Search by name or code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-xs"
          />
        </div>
        <div className="max-h-96 overflow-auto rounded-lg border border-sage-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 text-right font-medium">In stock</th>
                <th className="px-4 py-3 text-right font-medium">Reorder at</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {visibleProducts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-ink-600">
                    {term ? 'No product matches that search.' : 'No products yet. Add them under Pharmacy or Shop products.'}
                  </td>
                </tr>
              ) : (
                visibleProducts.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-2.5 font-medium text-ink-900">{p.name}</td>
                    <td className="px-4 py-2.5 text-ink-600">{p.sku}</td>
                    <td className={`px-4 py-2.5 text-right tabular-nums ${p.stockQty <= p.reorderLevel ? 'font-semibold text-red-700' : ''}`}>
                      {p.stockQty} {p.unit}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums text-ink-600">{p.reorderLevel}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <h2 className="font-display text-lg font-semibold text-ink-900">Stock movements</h2>
      <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-4 py-3">Time</th>
              <th className="px-4 py-3">Product</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3 text-right">Change</th>
              <th className="px-4 py-3 text-right">Balance</th>
              <th className="px-4 py-3">Reason / Reference</th>
              <th className="px-4 py-3">Staff</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {movements.length === 0 ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-500">No stock movements recorded yet.</td></tr>
            ) : (
              movements.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-3 text-xs tabular-nums text-ink-500">
                    {new Date(m.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 font-medium text-ink-900">{m.productName || `#${m.productId}`}</td>
                  <td className="px-4 py-3 capitalize">{m.transactionType}</td>
                  <td className={`px-4 py-3 text-right tabular-nums font-semibold ${m.quantityChange >= 0 ? 'text-forest-800' : 'text-red-700'}`}>
                    {m.quantityChange >= 0 ? `+${m.quantityChange}` : m.quantityChange}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{m.balanceAfter ?? '—'}</td>
                  <td className="px-4 py-3 text-ink-600">
                    {m.reason || m.notes || '—'}
                    {m.reference ? <span className="ml-1.5 font-mono text-xs text-ink-400">({m.reference})</span> : null}
                  </td>
                  <td className="px-4 py-3 text-ink-600">{m.recordedByName || 'System'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export function SuppliersPurchasesManager({
  initialTab = 'suppliers',
  isOnline = true,
  canManageSuppliers,
  canManagePurchases,
  canManageFinance = false,
}: {
  initialTab?: 'suppliers' | 'purchases' | 'payments';
  isOnline?: boolean;
  canManageSuppliers: boolean;
  canManagePurchases: boolean;
  canManageFinance?: boolean;
}) {
  const [tab, setTab] = useState<'suppliers' | 'purchases' | 'payments'>(initialTab);
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [purchases, setPurchases] = useState<PurchaseOrderDetailRow[]>([]);
  const [payments, setPayments] = useState<SupplierPaymentRow[]>([]);
  const [products, setProducts] = useState<AdminProductRow[]>([]);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Supplier form
  const [sName, setSName] = useState('');
  const [sContact, setSContact] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sLocation, setSLocation] = useState('');
  const [sTerms, setSTerms] = useState('Cash on delivery');

  // PO form
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poInvRef, setPoInvRef] = useState('');
  const [poProdId, setPoProdId] = useState('');
  const [poQty, setPoQty] = useState('10');
  const [poCost, setPoCost] = useState('');
  const [poDraftLines, setPoDraftLines] = useState<Array<{ productId: number; name: string; quantityOrdered: number; unitCostUgx: number }>>([]);

  // GRN modal
  const [grnTarget, setGrnTarget] = useState<PurchaseOrderDetailRow | null>(null);
  const [grnInvNo, setGrnInvNo] = useState('');
  const [grnEntries, setGrnEntries] = useState<Record<number, { batchNumber: string; expiryDate: string; qty: number }>>({});

  // Payment form
  const [paySupplierId, setPaySupplierId] = useState('');
  const [payPurchaseId, setPayPurchaseId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('bank');
  const [payRef, setPayRef] = useState('');
  const [reverseTarget, setReverseTarget] = useState<SupplierPaymentRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  const loadAll = useCallback(async () => {
    const [sRes, pRes, payRes, prodRes] = await Promise.all([
      authFetch('/api/pharmacy/suppliers'),
      authFetch('/api/pharmacy/purchases'),
      authFetch('/api/pharmacy/supplier-payments'),
      authFetch('/api/pharmacy/products'),
    ]);
    if (sRes.ok) setSuppliers(((await sRes.json()) as { suppliers: SupplierRow[] }).suppliers ?? []);
    if (pRes.ok) setPurchases(((await pRes.json()) as { purchases: PurchaseOrderDetailRow[] }).purchases ?? []);
    if (payRes.ok) setPayments(((await payRes.json()) as { payments: SupplierPaymentRow[] }).payments ?? []);
    if (prodRes.ok) setProducts(((await prodRes.json()) as { products: AdminProductRow[] }).products ?? []);
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/pharmacy/suppliers', {
      method: 'POST',
      body: JSON.stringify({
        name: sName.trim(),
        contactPerson: sContact.trim(),
        phone: sPhone.trim(),
        email: sEmail.trim() || null,
        location: sLocation.trim(),
        creditTerms: sTerms.trim(),
      }),
    });
    if (!res.ok) {
      setNotice({ kind: 'err', text: 'Could not save supplier.' });
      return;
    }
    setSName(''); setSContact(''); setSPhone(''); setSEmail(''); setSLocation('');
    setNotice({ kind: 'ok', text: 'Supplier saved.' });
    void loadAll();
  };

  const addPoLine = () => {
    const prod = products.find((p) => String(p.id) === poProdId);
    if (!prod || !(Number(poQty) > 0)) return;
    setPoDraftLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        name: prod.name,
        quantityOrdered: Number(poQty),
        unitCostUgx: Number(poCost) || Number(prod.costPriceUgx) || 0,
      },
    ]);
    setPoProdId(''); setPoCost(''); setPoQty('10');
  };

  const submitPo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!poSupplierId || poDraftLines.length === 0) return;
    const res = await authFetch('/api/pharmacy/purchases', {
      method: 'POST',
      body: JSON.stringify({
        supplierId: Number(poSupplierId),
        supplierInvoiceNumber: poInvRef.trim() || null,
        items: poDraftLines.map((l) => ({
          productId: l.productId,
          quantityOrdered: l.quantityOrdered,
          unitCostUgx: l.unitCostUgx,
        })),
      }),
    });
    if (!res.ok) {
      setNotice({ kind: 'err', text: 'Could not create purchase order.' });
      return;
    }
    setPoDraftLines([]); setPoInvRef(''); setPoSupplierId('');
    setNotice({ kind: 'ok', text: 'Purchase order created.' });
    void loadAll();
  };

  const submitGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grnTarget) return;
    const items = grnTarget.items.map((item) => {
      const entry = grnEntries[item.id];
      return {
        purchaseItemId: item.id,
        quantityReceived: entry?.qty || item.quantityOrdered,
        batchNumber: entry?.batchNumber || `B-${item.id}`,
        expiryDate: entry?.expiryDate || '',
        location: 'Main Store',
      };
    });
    if (items.some((i) => !i.expiryDate)) {
      setNotice({ kind: 'err', text: 'Enter expiry dates for all received items.' });
      return;
    }
    const res = await authFetch(`/api/pharmacy/purchases/${grnTarget.id}/receive`, {
      method: 'POST',
      body: JSON.stringify({ supplierInvoiceNumber: grnInvNo.trim() || null, items }),
    });
    const d = (await res.json()) as { error?: string; grnNumber?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Could not receive GRN.' });
      return;
    }
    setGrnTarget(null);
    setNotice({ kind: 'ok', text: `Goods received note ${d.grnNumber ?? ''} posted and stock updated.` });
    void loadAll();
  };

  const submitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const isElectronic = ['bank', 'mtn_momo', 'airtel_money', 'card'].includes(payMethod);
    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      supplierId: Number(paySupplierId),
      purchaseId: payPurchaseId ? Number(payPurchaseId) : null,
      amountUgx: Number(payAmount),
      paymentMethod: payMethod,
      reference: payRef.trim() || null,
      isOffline: !isOnline,
    };

    if (!isOnline) {
      await queueOfflineMutation('supplier_payments', 'create', payload, clientMutationId);
      setPayAmount('');
      setPayRef('');
      setPayPurchaseId('');
      setNotice({
        kind: 'ok',
        text: isElectronic
          ? 'Offline supplier payment queued. Because it is electronic, it will remain pending verification once synced.'
          : 'Offline cash supplier payment queued for sync.',
      });
      return;
    }

    setPayBusy(true);
    try {
      const res = await authFetch('/api/pharmacy/supplier-payments', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const d = (await res.json()) as { error?: string; payment?: { verificationStatus?: string } };
      if (!res.ok) {
        setNotice({ kind: 'err', text: d.error || 'Could not record supplier payment.' });
        return;
      }
      setPayAmount('');
      setPayRef('');
      setPayPurchaseId('');
      const status = d.payment?.verificationStatus ?? (isElectronic ? 'unverified' : 'verified');
      setNotice({
        kind: 'ok',
        text: status === 'unverified'
          ? 'Electronic supplier payment recorded as pending verification. Balances update once verified.'
          : 'Supplier payment verified and balance updated.',
      });
      void loadAll();
    } finally {
      setPayBusy(false);
    }
  };

  const verifySupplierPayment = async (id: number, status: 'verified' | 'rejected') => {
    const res = await authFetch(`/api/pharmacy/supplier-payments/${id}/verify`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    const d = (await res.json()) as { error?: string };
    if (!res.ok) {
      setNotice({ kind: 'err', text: d.error || 'Could not update payment verification status.' });
      return;
    }
    setNotice({
      kind: 'ok',
      text: status === 'verified'
        ? 'Supplier payment verified and balances updated.'
        : 'Supplier payment marked rejected and excluded from balances.',
    });
    void loadAll();
  };

  const submitReversePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget || !reverseReason.trim()) return;
    setPayBusy(true);
    try {
      const res = await authFetch(`/api/pharmacy/supplier-payments/${reverseTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason.trim() }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) {
        setNotice({ kind: 'err', text: d.error || 'Could not reverse supplier payment.' });
        return;
      }
      setReverseTarget(null);
      setReverseReason('');
      setNotice({ kind: 'ok', text: 'Reversal entry recorded and supplier balance recalculated.' });
      void loadAll();
    } finally {
      setPayBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
          Suppliers and purchases
        </h1>
        <p className="mt-1 text-sm text-ink-600">
          Who you buy from, what you ordered and what you owe.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 border-b border-sage-200 pb-3">
        {[
          { id: 'suppliers', label: `Suppliers (${suppliers.length})` },
          { id: 'purchases', label: `Purchases (${purchases.length})` },
          { id: 'payments', label: `Payments (${payments.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-md px-3.5 py-2 text-xs font-medium ${tab === t.id ? 'bg-forest-800 text-white' : 'border border-sage-200 bg-white text-ink-700 hover:bg-sage-50'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {notice && (
        <div className={`rounded-md border px-4 py-3 text-xs ${notice.kind === 'err' ? 'border-red-200 bg-red-50 text-red-800' : 'border-sage-300 bg-sage-100 text-forest-900'}`}>
          {notice.text}
        </div>
      )}

      {tab === 'suppliers' && (
        <div className="space-y-5">
          {canManageSuppliers && (
            <form onSubmit={(e) => void saveSupplier(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h2 className="font-display text-base font-semibold text-ink-900">Add Supplier</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <Input required placeholder="Supplier Name" value={sName} onChange={(e) => setSName(e.target.value)} />
                <Input placeholder="Contact Person" value={sContact} onChange={(e) => setSContact(e.target.value)} />
                <Input required placeholder="Phone Number" value={sPhone} onChange={(e) => setSPhone(e.target.value)} />
                <Input type="email" placeholder="Email (optional)" value={sEmail} onChange={(e) => setSEmail(e.target.value)} />
                <Input placeholder="Location" value={sLocation} onChange={(e) => setSLocation(e.target.value)} />
                <Input placeholder="Credit Terms" value={sTerms} onChange={(e) => setSTerms(e.target.value)} />
              </div>
              <Button type="submit">Save Supplier</Button>
            </form>
          )}
          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Terms</th>
                  <th className="px-4 py-3 text-right">Balance Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {suppliers.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-500">No suppliers added yet.</td></tr>
                ) : (
                  suppliers.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-medium text-ink-900">{s.name}</td>
                      <td className="px-4 py-3 text-ink-600">{s.contactPerson} · {s.phone}</td>
                      <td className="px-4 py-3 text-ink-600">{s.location || '—'}</td>
                      <td className="px-4 py-3 text-ink-600">{s.creditTerms || 'Cash on delivery'}</td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold text-forest-900">
                        {formatUgx(Number(s.balanceUgx ?? 0))}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {tab === 'purchases' && (
        <div className="space-y-5">
          {canManagePurchases && (
            <form onSubmit={(e) => void submitPo(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-4">
              <h2 className="font-display text-base font-semibold text-ink-900">Create Purchase Order</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <select required value={poSupplierId} onChange={(e) => setPoSupplierId(e.target.value)} className="h-10 rounded-md border border-sage-300 bg-white px-2.5 text-xs">
                  <option value="">Select supplier…</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <Input placeholder="Supplier Invoice # (optional)" value={poInvRef} onChange={(e) => setPoInvRef(e.target.value)} />
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_100px_130px_auto]">
                <select value={poProdId} onChange={(e) => setPoProdId(e.target.value)} className="h-10 rounded-md border border-sage-300 bg-white px-2.5 text-xs">
                  <option value="">Select product to add…</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                <Input type="number" min={1} value={poQty} onChange={(e) => setPoQty(e.target.value)} placeholder="Qty" className="font-mono" />
                <Input type="number" min={0} value={poCost} onChange={(e) => setPoCost(e.target.value)} placeholder="Unit cost" className="font-mono" />
                <Button type="button" variant="outline" onClick={addPoLine}>Add Line</Button>
              </div>
              {poDraftLines.length > 0 && (
                <div className="rounded border border-sage-200 bg-sage-50/50 p-3 text-xs space-y-1">
                  {poDraftLines.map((l, idx) => (
                    <div key={idx} className="flex justify-between tabular-nums">
                      <span>{l.name} × {l.quantityOrdered}</span>
                      <span>{formatUgx(l.quantityOrdered * l.unitCostUgx)}</span>
                    </div>
                  ))}
                </div>
              )}
              <Button type="submit" disabled={poDraftLines.length === 0}>Save Purchase Order</Button>
            </form>
          )}
          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">PO / GRN</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {purchases.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-500">No purchase orders yet.</td></tr>
                ) : (
                  purchases.map((po) => (
                    <tr key={po.id}>
                      <td className="px-4 py-3 font-mono">
                        {po.referenceNumber}
                        {po.grnNumber ? <span className="block text-xs text-forest-800">{po.grnNumber}</span> : null}
                      </td>
                      <td className="px-4 py-3">{po.supplierName || '—'}</td>
                      <td className="px-4 py-3 tabular-nums">{po.purchaseDate}</td>
                      <td className="px-4 py-3 text-right tabular-nums font-semibold">{formatUgx(Number(po.totalUgx))}</td>
                      <td className="px-4 py-3 text-right tabular-nums">{formatUgx(Number(po.amountPaidUgx ?? 0))}</td>
                      <td className="px-4 py-3 capitalize">{po.status} · {po.paymentStatus || 'unpaid'}</td>
                      <td className="px-4 py-3 text-right">
                        {canManagePurchases && po.status !== 'received' && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const map: Record<number, { batchNumber: string; expiryDate: string; qty: number }> = {};
                              po.items.forEach((i) => {
                                map[i.id] = { batchNumber: '', expiryDate: '', qty: i.quantityOrdered };
                              });
                              setGrnEntries(map);
                              setGrnInvNo(po.supplierInvoiceNumber || '');
                              setGrnTarget(po);
                            }}
                          >
                            Receive (GRN)
                          </Button>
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

      {tab === 'payments' && (
        <div className="space-y-5">
          {canManageSuppliers && (
            <form onSubmit={(e) => void submitPayment(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h2 className="font-display text-base font-semibold text-ink-900">Record Supplier Payment</h2>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <select required value={paySupplierId} onChange={(e) => setPaySupplierId(e.target.value)} className="h-10 rounded-md border border-sage-300 bg-white px-2.5 text-xs">
                  <option value="">Select supplier…</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name} (due {formatUgx(Number(s.balanceUgx ?? 0))})</option>)}
                </select>
                <select value={payPurchaseId} onChange={(e) => setPayPurchaseId(e.target.value)} className="h-10 rounded-md border border-sage-300 bg-white px-2.5 text-xs">
                  <option value="">Link PO (optional)</option>
                  {purchases.map((po) => <option key={po.id} value={po.id}>{po.referenceNumber}</option>)}
                </select>
                <Input required type="number" min={1} placeholder="Amount UGX" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} className="font-mono" />
                <select value={payMethod} onChange={(e) => setPayMethod(e.target.value)} className="h-10 rounded-md border border-sage-300 bg-white px-2.5 text-xs">
                  <option value="bank">Bank Transfer</option>
                  <option value="mtn_momo">MTN MoMo</option>
                  <option value="airtel_money">Airtel Money</option>
                  <option value="cash">Cash</option>
                </select>
                <Input placeholder="Reference #" value={payRef} onChange={(e) => setPayRef(e.target.value)} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button type="submit" disabled={payBusy}>
                  {!isOnline ? 'Queue Offline Payment' : 'Record Payment'}
                </Button>
                {['bank', 'mtn_momo', 'airtel_money', 'card'].includes(payMethod) && (
                  <span className="text-xs text-gold-800">
                    Electronic payments start pending verification before reducing balances due.
                  </span>
                )}
              </div>
            </form>
          )}
          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">PO Ref</th>
                  <th className="px-4 py-3">Method</th>
                  <th className="px-4 py-3">Reference</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {payments.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-8 text-center text-ink-500">No supplier payments recorded yet.</td></tr>
                ) : (
                  payments.map((p) => {
                    const status = p.verificationStatus || 'verified';
                    const alreadyReversed = payments.some((row) => row.reversedSupplierPaymentId === p.id);
                    return (
                      <tr key={p.id}>
                        <td className="px-4 py-3 tabular-nums">
                          {p.paymentDate}
                          {p.isOffline ? <span className="block text-xs text-ink-500">Offline</span> : null}
                        </td>
                        <td className="px-4 py-3 font-medium">{p.supplierName || '—'}</td>
                        <td className="px-4 py-3 font-mono text-ink-600">{p.purchaseRef || '—'}</td>
                        <td className="px-4 py-3 capitalize">{p.paymentMethod.replace('_', ' ')}</td>
                        <td className="px-4 py-3 font-mono text-ink-600">
                          {p.reference || '—'}
                          {p.reversalReason ? <span className="block text-xs font-sans text-red-700">{p.reversalReason}</span> : null}
                        </td>
                        <td className="px-4 py-3">
                          {p.isReversal ? (
                            <span className="text-red-700 font-medium">Reversal</span>
                          ) : status === 'verified' ? (
                            <span className="inline-flex items-center gap-1 text-forest-800 font-medium">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Verified
                            </span>
                          ) : status === 'rejected' ? (
                            <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              Rejected
                            </span>
                          ) : (
                            <span className="text-gold-800 font-medium">Pending Verification</span>
                          )}
                        </td>
                        <td className={`px-4 py-3 text-right tabular-nums font-semibold ${Number(p.amountUgx) < 0 ? 'text-red-700' : 'text-ink-900'}`}>
                          {formatUgx(Number(p.amountUgx))}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {canManageFinance && !p.isReversal && (
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              {status === 'unverified' && (
                                <>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs text-forest-800"
                                    onClick={() => void verifySupplierPayment(p.id, 'verified')}
                                  >
                                    Verify
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs text-red-700"
                                    onClick={() => void verifySupplierPayment(p.id, 'rejected')}
                                  >
                                    Reject
                                  </Button>
                                </>
                              )}
                              {status === 'verified' && !alreadyReversed && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 px-2 text-xs text-red-700"
                                  onClick={() => {
                                    setReverseTarget(p);
                                    setReverseReason('');
                                  }}
                                >
                                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                  Reverse
                                </Button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {grnTarget && (
        <Overlay className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void submitGrn(e)} className="w-full max-w-2xl rounded-lg border border-sage-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-ink-900">
                Receive Goods Note — {grnTarget.referenceNumber}
              </h2>
              <button type="button" onClick={() => setGrnTarget(null)} aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            <Input placeholder="Supplier Invoice #" value={grnInvNo} onChange={(e) => setGrnInvNo(e.target.value)} />
            <div className="space-y-2 max-h-64 overflow-y-auto">
              {grnTarget.items.map((item) => (
                <div key={item.id} className="grid gap-2 sm:grid-cols-[1fr_80px_130px_140px] items-center rounded border border-sage-200 p-2.5 text-xs">
                  <span className="font-medium truncate">{item.productName}</span>
                  <Input
                    type="number"
                    min={1}
                    value={grnEntries[item.id]?.qty ?? item.quantityOrdered}
                    onChange={(e) => setGrnEntries((p) => ({ ...p, [item.id]: { ...p[item.id], qty: Number(e.target.value) } }))}
                    className="h-8 font-mono text-xs"
                  />
                  <Input
                    required
                    placeholder="Batch #"
                    value={grnEntries[item.id]?.batchNumber ?? ''}
                    onChange={(e) => setGrnEntries((p) => ({ ...p, [item.id]: { ...p[item.id], batchNumber: e.target.value } }))}
                    className="h-8 font-mono text-xs"
                  />
                  <Input
                    required
                    type="date"
                    value={grnEntries[item.id]?.expiryDate ?? ''}
                    onChange={(e) => setGrnEntries((p) => ({ ...p, [item.id]: { ...p[item.id], expiryDate: e.target.value } }))}
                    className="h-8 text-xs"
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setGrnTarget(null)}>Cancel</Button>
              <Button type="submit">Post GRN & Create Batches</Button>
            </div>
          </form>
        </Overlay>
      )}

      {reverseTarget && (
        <Overlay className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void submitReversePayment(e)} className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-ink-900">Reverse Supplier Payment</h2>
              <button type="button" onClick={() => setReverseTarget(null)} aria-label="Close"><X className="h-4 w-4" /></button>
            </div>
            <p className="text-xs text-ink-600">
              Creates an immutable reversal entry of{' '}
              <span className="font-mono font-semibold text-red-700">-{formatUgx(Math.abs(Number(reverseTarget.amountUgx)))}</span>{' '}
              for <span className="font-medium text-ink-900">{reverseTarget.supplierName || `Supplier #${reverseTarget.supplierId}`}</span>. The original record is preserved for audit.
            </p>
            <div className="space-y-1">
              <Label htmlFor="rev-reason">Reason for Reversal</Label>
              <Input
                id="rev-reason"
                required
                minLength={3}
                placeholder="e.g. Duplicate transfer or bank recall"
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReverseTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={payBusy || reverseReason.trim().length < 3}>Post Reversal</Button>
            </div>
          </form>
        </Overlay>
      )}
    </div>
  );
}

export function PharmacyReportsView() {
  const today = clinicToday();
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [reportTab, setReportTab] = useState<'daily' | 'monthly' | 'products' | 'margins' | 'valuation' | 'expiry' | 'purchases' | 'cashiers'>('daily');
  const [data, setData] = useState<PharmacyReportsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const tables = useRef<HTMLElement>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await authFetch(`/api/pharmacy/reports?from=${from}&to=${to}`);
      if (res.ok) {
        const d = (await res.json()) as { reports: PharmacyReportsBundle };
        setData(d.reports);
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="rep-from">From</Label>
            <Input id="rep-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 text-xs" />
          </div>
          <div>
            <Label htmlFor="rep-to">To</Label>
            <Input id="rep-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 text-xs" />
          </div>
          <Button variant="outline" disabled={!data} onClick={() => exportTables(tables.current, `stock-${reportTab}-${from}-to-${to}`)}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Export
          </Button>
          <Button type="button" variant="outline" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print
          </Button>
        </div>
      </div>

      <div className="hidden print:block text-center border-b border-sage-300 pb-3">
        <h2 className="font-display text-lg font-bold">{BUSINESS.name} — Management Report</h2>
        <p className="text-xs font-mono">{from} to {to}</p>
      </div>

      <div className="flex flex-wrap gap-1.5 print:hidden">
        {[
          { id: 'daily', label: 'Daily Sales' },
          { id: 'monthly', label: 'Monthly Sales' },
          { id: 'products', label: 'Product Performance' },
          { id: 'margins', label: 'Gross Margins' },
          { id: 'valuation', label: 'Stock Valuation' },
          { id: 'expiry', label: 'Expiry Report' },
          { id: 'purchases', label: 'Purchase Report' },
          { id: 'cashiers', label: 'Cashier Report' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setReportTab(t.id as typeof reportTab)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${reportTab === t.id ? 'bg-forest-800 text-white' : 'border border-sage-200 bg-white text-ink-700 hover:bg-sage-50'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading || failed || !data ? (
        <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
          {loading ? 'Loading…' : 'The report could not be loaded. Check your connection and change a date to try again.'}
        </div>
      ) : (
        <section ref={tables} className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
          {reportTab === 'daily' && (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr><th className="px-4 py-3">Date</th><th className="px-4 py-3 text-right">Invoices</th><th className="px-4 py-3 text-right">Discounts</th><th className="px-4 py-3 text-right">Revenue</th></tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {data.dailySales.length === 0 ? <tr><td colSpan={4} className="px-4 py-8 text-center text-ink-500">No sales in selected range.</td></tr> : data.dailySales.map((d) => (
                  <tr key={d.date}><td className="px-4 py-3 tabular-nums">{d.date}</td><td className="px-4 py-3 text-right tabular-nums">{d.invoices}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(d.discountsUgx)}</td><td className="px-4 py-3 text-right tabular-nums font-semibold">{formatUgx(d.revenueUgx)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {reportTab === 'monthly' && (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr><th className="px-4 py-3">Month</th><th className="px-4 py-3 text-right">Invoices</th><th className="px-4 py-3 text-right">Revenue</th></tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {data.monthlySales.length === 0 ? <tr><td colSpan={3} className="px-4 py-8 text-center text-ink-500">No sales in selected range.</td></tr> : data.monthlySales.map((m) => (
                  <tr key={m.month}><td className="px-4 py-3 tabular-nums">{m.month}</td><td className="px-4 py-3 text-right tabular-nums">{m.invoices}</td><td className="px-4 py-3 text-right tabular-nums font-semibold">{formatUgx(m.revenueUgx)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {reportTab === 'products' && (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr><th className="px-4 py-3">Product</th><th className="px-4 py-3 text-right">Qty Sold</th><th className="px-4 py-3 text-right">Revenue</th><th className="px-4 py-3 text-right">Gross Margin</th><th className="px-4 py-3 text-right">Margin %</th></tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {data.productPerformance.length === 0 ? <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-500">No product sales in selected range.</td></tr> : data.productPerformance.map((p, idx) => (
                  <tr key={idx}><td className="px-4 py-3 font-medium">{p.name}</td><td className="px-4 py-3 text-right tabular-nums">{p.qtySold}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(p.revenueUgx)}</td><td className="px-4 py-3 text-right tabular-nums font-semibold">{formatUgx(p.grossMarginUgx)}</td><td className="px-4 py-3 text-right tabular-nums">{p.marginPct}%</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {reportTab === 'margins' && (
            <div className="grid gap-4 p-6 sm:grid-cols-4">
              <div><p className="text-xs text-ink-500">Sales Revenue</p><p className="mt-1 text-xl font-bold tabular-nums">{formatUgx(data.grossMarginSummary.revenueUgx)}</p></div>
              <div><p className="text-xs text-ink-500">Cost of Goods</p><p className="mt-1 text-xl font-bold tabular-nums">{formatUgx(data.grossMarginSummary.costUgx)}</p></div>
              <div><p className="text-xs text-ink-500">Gross Profit</p><p className="mt-1 text-xl font-bold text-forest-900 tabular-nums">{formatUgx(data.grossMarginSummary.grossProfitUgx)}</p></div>
              <div><p className="text-xs text-ink-500">Gross Margin %</p><p className="mt-1 text-xl font-bold text-forest-900 tabular-nums">{data.grossMarginSummary.marginPct}%</p></div>
            </div>
          )}
          {reportTab === 'valuation' && (
            <div>
              <div className="grid gap-4 border-b border-sage-200 p-4 sm:grid-cols-3 text-xs">
                <div><span className="text-ink-500">Cost Value</span><p className="text-base font-bold tabular-nums">{formatUgx(data.stockValuation.costValueUgx)}</p></div>
                <div><span className="text-ink-500">Retail Value</span><p className="text-base font-bold text-forest-900 tabular-nums">{formatUgx(data.stockValuation.retailValueUgx)}</p></div>
                <div><span className="text-ink-500">Potential Margin</span><p className="text-base font-bold tabular-nums">{formatUgx(data.stockValuation.potentialMarginUgx)}</p></div>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                  <tr><th className="px-4 py-3">SKU</th><th className="px-4 py-3">Product</th><th className="px-4 py-3 text-right">Qty</th><th className="px-4 py-3 text-right">Cost Value</th><th className="px-4 py-3 text-right">Retail Value</th></tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {data.stockValuation.items.map((item) => (
                    <tr key={item.id}><td className="px-4 py-3 ">{item.sku}</td><td className="px-4 py-3 font-medium">{item.name}</td><td className="px-4 py-3 text-right tabular-nums">{item.stockQty}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(item.costValueUgx)}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(item.retailValueUgx)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {reportTab === 'expiry' && (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr><th className="px-4 py-3">Product</th><th className="px-4 py-3">Batch #</th><th className="px-4 py-3">Expiry</th><th className="px-4 py-3 text-right">Qty Remaining</th><th className="px-4 py-3">Status</th></tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {data.expiryReport.batches.length === 0 ? <tr><td colSpan={5} className="px-4 py-8 text-center text-ink-500">No expired or near-expiry batches.</td></tr> : data.expiryReport.batches.map((b) => (
                  <tr key={b.id}><td className="px-4 py-3 font-medium">{b.productName}</td><td className="px-4 py-3 ">{b.batchNumber}</td><td className="px-4 py-3 tabular-nums">{b.expiryDate}</td><td className="px-4 py-3 text-right tabular-nums">{b.quantityRemaining}</td><td className={`px-4 py-3 font-semibold ${b.isExpired ? 'text-red-700' : 'text-gold-800'}`}>{b.isExpired ? 'Expired' : `Near expiry (${b.daysToExpiry}d)`}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          {reportTab === 'purchases' && (
            <div>
              <div className="grid gap-4 border-b border-sage-200 p-4 sm:grid-cols-3 text-xs">
                <div><span className="text-ink-500">Total Purchased</span><p className="text-base font-bold tabular-nums">{formatUgx(data.purchaseReport.totalSpentUgx)}</p></div>
                <div><span className="text-ink-500">Total Paid</span><p className="text-base font-bold text-forest-900 tabular-nums">{formatUgx(data.purchaseReport.totalPaidUgx)}</p></div>
                <div><span className="text-ink-500">Balance Due</span><p className="text-base font-bold text-red-700 tabular-nums">{formatUgx(data.purchaseReport.totalBalanceUgx)}</p></div>
              </div>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                  <tr><th className="px-4 py-3">PO #</th><th className="px-4 py-3">Supplier</th><th className="px-4 py-3">Date</th><th className="px-4 py-3 text-right">Total</th><th className="px-4 py-3 text-right">Paid</th><th className="px-4 py-3">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {data.purchaseReport.orders.map((po) => (
                    <tr key={po.id}><td className="px-4 py-3 ">{po.referenceNumber}</td><td className="px-4 py-3">{po.supplierName || '—'}</td><td className="px-4 py-3 tabular-nums">{po.purchaseDate}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(Number(po.totalUgx))}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(Number(po.amountPaidUgx ?? 0))}</td><td className="px-4 py-3 capitalize">{po.status}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {reportTab === 'cashiers' && (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr><th className="px-4 py-3">Cashier</th><th className="px-4 py-3 text-right">Invoices</th><th className="px-4 py-3 text-right">Cash</th><th className="px-4 py-3 text-right">Mobile Money</th><th className="px-4 py-3 text-right">Card / Bank</th><th className="px-4 py-3 text-right">Credit</th><th className="px-4 py-3 text-right">Total</th></tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {data.cashierReport.length === 0 ? <tr><td colSpan={7} className="px-4 py-8 text-center text-ink-500">No cashier transactions in selected range.</td></tr> : data.cashierReport.map((c) => (
                  <tr key={c.cashierName}><td className="px-4 py-3 font-medium">{c.cashierName}</td><td className="px-4 py-3 text-right tabular-nums">{c.invoices}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(c.cashUgx)}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(c.mobileMoneyUgx)}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(c.cardBankUgx)}</td><td className="px-4 py-3 text-right tabular-nums">{formatUgx(c.creditUgx)}</td><td className="px-4 py-3 text-right tabular-nums font-bold">{formatUgx(c.totalUgx)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </div>
  );
}
