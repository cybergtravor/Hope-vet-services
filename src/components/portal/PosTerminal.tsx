/**
 * @fileoverview Point of Sale (POS) terminal (`PosTerminal`).
 * Supports retail/wholesale pricing tiers, barcode/SKU search, batch selection, cash/MoMo/bank/credit
 * checkout, printable receipts (`BUSINESS` branding), customer returns, reconciliation flags,
 * and offline-first sale queueing backed by IndexedDB (`sales`, `saleItems`, `syncQueue`).
 */
import { Overlay } from '@/src/components/ui/overlay.tsx';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { BUSINESS } from '@/src/config/business.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import type {
  CustomerOptionRow,
  InvoiceDetailRow,
  PosProductRow,
  ProductCategoryRow,
  SaleReturnRow,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label } from '@/src/components/ui/fields.tsx';

interface CartLine {
  key: string;
  product: PosProductRow;
  batchId: number | null;
  batchNumber: string | null;
  pricingTier: 'retail' | 'wholesale';
  quantity: number;
  discountUgx: number;
}

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'mtn_momo', label: 'MTN MoMo' },
  { value: 'airtel_money', label: 'Airtel Money' },
  { value: 'card', label: 'Card' },
  { value: 'bank', label: 'Bank Transfer' },
  { value: 'credit', label: 'Credit Sale' },
] as const;

function formatUgx(n: number): string {
  return `UGX ${Math.round(n).toLocaleString()}`;
}

export function PosTerminal({
  isOnline,
  canTransact,
  canManageReconciliation,
}: {
  isOnline: boolean;
  canTransact: boolean;
  canManageReconciliation: boolean;
}) {
  const { profile, hasPermission } = useAuth();
  const cashier = profile?.fullName || profile?.email || 'Staff';
  const canApproveCredit =
    hasPermission('finance.manage') || ['veterinarian', 'accountant'].includes(profile?.roleSlug ?? '');
  const [subTab, setSubTab] = useState<'terminal' | 'invoices' | 'returns' | 'reconciliation'>('terminal');
  const [catalog, setCatalog] = useState<PosProductRow[]>([]);
  const [categories, setCategories] = useState<ProductCategoryRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOptionRow[]>([]);
  const [invoices, setInvoices] = useState<InvoiceDetailRow[]>([]);
  const [returnsList, setReturnsList] = useState<SaleReturnRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err' | 'warn'; text: string } | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');

  // Cart & Checkout
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<string>('cash');
  const [orderDiscount, setOrderDiscount] = useState('0');
  const [amountTendered, setAmountTendered] = useState('');
  const returnMutationId = useRef('');
  const [rxRef, setRxRef] = useState('');
  const [rxOverrideReason, setRxOverrideReason] = useState('');
  const [saleNotes, setSaleNotes] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [checkingOut, setCheckingOut] = useState(false);

  // Receipt modal
  const [receiptDoc, setReceiptDoc] = useState<{
    mode: 'receipt' | 'invoice' | 'pending';
    invoiceNumber: string;
    date: string;
    customerName: string;
    paymentMethod: string;
    paymentReference?: string | null;
    subtotalUgx: number;
    discountUgx: number;
    totalUgx: number;
    tenderedUgx: number;
    changeUgx: number;
    cashierName: string;
    isOffline: boolean;
    items: Array<{ description: string; qty: number; unitPrice: number; discount: number; total: number; batch?: string | null }>;
  } | null>(null);

  // Return modal
  const [returnTarget, setReturnTarget] = useState<InvoiceDetailRow | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnMethod, setReturnMethod] = useState('cash');
  const [returnRestock, setReturnRestock] = useState(true);
  const [returnQtys, setReturnQtys] = useState<Record<number, number>>({});
  const [savingReturn, setSavingReturn] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      if (isOnline) {
        const [catRes, cRes, custRes, invRes, retRes] = await Promise.all([
          authFetch('/api/pos/catalog'),
          authFetch('/api/pharmacy/categories'),
          authFetch('/api/clinic/options'),
          authFetch('/api/pos/invoices'),
          authFetch('/api/pos/returns'),
        ]);
        if (catRes.ok) {
          const data = (await catRes.json()) as { products: PosProductRow[] };
          setCatalog(data.products ?? []);
          // Cache locally for offline POS checkout
          try {
            await offlineDb.products.clear();
            await offlineDb.products.bulkPut(
              (data.products ?? []).map((p) => ({
                clientMutationId: `pos-prod-${p.id}`,
                serverId: p.id,
                entityType: 'products' as const,
                data: p as unknown as Record<string, unknown>,
                syncState: 'synced' as const,
                version: 1,
                updatedAt: new Date().toISOString(),
              })),
            );
          } catch {
            // Non-blocking offline cache write
          }
        }
        if (cRes.ok) {
          const d = (await cRes.json()) as { categories: ProductCategoryRow[] };
          setCategories(d.categories ?? []);
        }
        if (custRes.ok) {
          const d = (await custRes.json()) as { customers: CustomerOptionRow[] };
          setCustomers(d.customers ?? []);
        }
        if (invRes.ok) {
          const d = (await invRes.json()) as { invoices: InvoiceDetailRow[] };
          setInvoices(d.invoices ?? []);
        }
        if (retRes.ok) {
          const d = (await retRes.json()) as { returns: SaleReturnRow[] };
          setReturnsList(d.returns ?? []);
        }
      } else {
        const cached = await offlineDb.products.toArray();
        setCatalog(cached.map((c) => c.data as unknown as PosProductRow));
        const cachedCustomers = await offlineDb.customers.toArray();
        setCustomers(
          cachedCustomers.map((c) => ({
            id: c.serverId ?? 0,
            fullName: String(c.data['fullName'] ?? ''),
            phone: String(c.data['phone'] ?? ''),
            location: String(c.data['location'] ?? ''),
          })),
        );
      }
    } catch {
      setNotice({ kind: 'err', text: 'Unable to load POS data. Working with cached records if available.' });
    } finally {
      setLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((p) => {
      if (activeCategory !== 'all' && p.category !== activeCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode ?? '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [catalog, activeCategory, search]);

  const addProductToCart = (prod: PosProductRow) => {
    if (prod.hasExpiredOnly) {
      setNotice({
        kind: 'err',
        text: `${prod.name} only has expired stock and is blocked from sale.`,
      });
      return;
    }
    if (!(Number(prod.sellPriceUgx) > 0)) {
      setNotice({ kind: 'err', text: `${prod.name} has no price yet. Set one under Shop products first.` });
      return;
    }
    const usableBatch = prod.availableBatches.find((b) => !b.isExpired && b.quantityRemaining > 0) ?? null;
    if (prod.stockQty <= 0 && isOnline) {
      setNotice({ kind: 'warn', text: `${prod.name} is currently out of stock.` });
      return;
    }

    setCart((prev) => {
      const existing = prev.find((l) => l.product.id === prod.id && l.batchId === (usableBatch?.id ?? null));
      if (existing) {
        return prev.map((l) => (l.key === existing.key ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...prev,
        {
          key: `${prod.id}-${usableBatch?.id ?? 'default'}-${Date.now()}`,
          product: prod,
          batchId: usableBatch?.id ?? null,
          batchNumber: usableBatch?.batchNumber ?? prod.batchNumber ?? null,
          pricingTier: 'retail',
          quantity: 1,
          discountUgx: 0,
        },
      ];
    });
    setNotice(null);
  };

  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const code = barcodeInput.trim().toLowerCase();
    if (!code) return;
    const match = catalog.find(
      (p) => (p.barcode ?? '').toLowerCase() === code || p.sku.toLowerCase() === code,
    );
    if (!match) {
      setNotice({ kind: 'warn', text: `No product matched barcode or SKU "${barcodeInput.trim()}".` });
    } else {
      addProductToCart(match);
      setBarcodeInput('');
    }
  };

  const cartHasRx = cart.some((l) => l.product.requiresPrescription);
  const subtotal = useMemo(() => {
    return cart.reduce((sum, l) => {
      const unit =
        l.pricingTier === 'wholesale' && Number(l.product.wholesalePriceUgx) > 0
          ? Number(l.product.wholesalePriceUgx)
          : Number(l.product.sellPriceUgx ?? 0);
      return sum + Math.max(0, unit * l.quantity - l.discountUgx);
    }, 0);
  }, [cart]);

  const discountVal = Math.min(subtotal, Math.max(0, Number(orderDiscount) || 0));
  const totalDue = Math.max(0, subtotal - discountVal);
  const tenderedVal = paymentMethod === 'credit' ? 0 : Number(amountTendered) || totalDue;
  const changeDue = paymentMethod === 'credit' ? 0 : Math.max(0, tenderedVal - totalDue);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cart.length === 0) return;
    if (paymentMethod === 'credit' && !customerId) {
      setNotice({ kind: 'err', text: 'Select a customer for credit sales.' });
      return;
    }

    setCheckingOut(true);
    setNotice(null);
    const mutationId = createMutationId();
    const isElectronic = ['mtn_momo', 'airtel_money', 'bank', 'card'].includes(paymentMethod);
    const payload = {
      clientMutationId: mutationId,
      customerId: customerId ? Number(customerId) : null,
      paymentMethod,
      paymentReference: isElectronic ? paymentReference.trim() || undefined : undefined,
      discountUgx: discountVal,
      amountTenderedUgx: paymentMethod === 'credit' ? 0 : tenderedVal,
      prescriptionId: rxRef.trim() ? Number(rxRef.trim()) || undefined : undefined,
      rxOverrideReason: rxOverrideReason.trim() || undefined,
      notes: saleNotes.trim() || undefined,
      isOfflineSale: !isOnline,
      saleDate: clinicToday(),
      items: cart.map((l) => ({
        productId: l.product.id,
        batchId: l.batchId,
        pricingTier: l.pricingTier,
        quantity: l.quantity,
        discountUgx: l.discountUgx,
        // If the sale is sent later, the server keeps the price the client was charged.
        chargedUnitPriceUgx:
          l.pricingTier === 'wholesale' && Number(l.product.wholesalePriceUgx) > 0
            ? Number(l.product.wholesalePriceUgx)
            : Number(l.product.sellPriceUgx ?? 0),
      })),
    };

    const customerName =
      customers.find((c) => String(c.id) === customerId)?.fullName || 'Walk-in Customer';
    const receiptItems = cart.map((l) => {
      const unitPrice =
        l.pricingTier === 'wholesale' && Number(l.product.wholesalePriceUgx) > 0
          ? Number(l.product.wholesalePriceUgx)
          : Number(l.product.sellPriceUgx ?? 0);
      return {
        description: l.product.name,
        qty: l.quantity,
        unitPrice,
        discount: l.discountUgx,
        total: Math.max(0, unitPrice * l.quantity - l.discountUgx),
        batch: l.batchNumber,
      };
    });

    const saveOnDevice = async () => {
      await queueOfflineMutation('invoices', 'create', { ...payload, isOfflineSale: true }, mutationId);
      const provisionalRef = `OFF-${mutationId.slice(0, 8).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      await offlineDb.sales.put({
        clientMutationId: mutationId,
        invoiceNumber: provisionalRef,
        customerId: customerId ? Number(customerId) : null,
        customerName,
        paymentMethod,
        totalUgx: totalDue,
        amountPaidUgx: paymentMethod === 'credit' ? 0 : totalDue,
        changeUgx: changeDue,
        cashierName: cashier,
        isOffline: true,
        syncState: 'pending',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      await offlineDb.saleItems.bulkPut(
        cart.map((l, idx) => {
          const unitPrice =
            l.pricingTier === 'wholesale' && Number(l.product.wholesalePriceUgx) > 0
              ? Number(l.product.wholesalePriceUgx)
              : Number(l.product.sellPriceUgx ?? 0);
          return {
            clientMutationId: `${mutationId}-item-${idx}`,
            saleMutationId: mutationId,
            productId: l.product.id,
            productName: l.product.name,
            batchId: l.batchId ?? null,
            quantity: l.quantity,
            unitPriceUgx: unitPrice,
            discountUgx: l.discountUgx,
            lineTotalUgx: Math.max(0, unitPrice * l.quantity - l.discountUgx),
            pricingTier: l.pricingTier,
            updatedAt: nowIso,
          };
        }),
      );
      setReceiptDoc({
        mode: paymentMethod === 'credit' ? 'invoice' : isElectronic ? 'pending' : 'receipt',
        invoiceNumber: provisionalRef,
        date: new Date().toLocaleString(),
        customerName,
        paymentMethod,
        paymentReference: paymentReference.trim() || null,
        subtotalUgx: subtotal,
        discountUgx: discountVal,
        totalUgx: totalDue,
        tenderedUgx: tenderedVal,
        changeUgx: changeDue,
        cashierName: cashier,
        isOffline: true,
        items: receiptItems,
      });
      setCart([]);
      setOrderDiscount('0');
      setAmountTendered('');
      setRxRef('');
      setRxOverrideReason('');
      setSaleNotes('');
      setPaymentReference('');
      setNotice({
        kind: 'warn',
        text: `Saved on this device as ${provisionalRef}. The clinic’s server has not received it yet.${isElectronic ? ' The payment still has to be checked.' : ''}`,
      });
    };

    try {
      if (!isOnline) {
        await saveOnDevice();
        return;
      }

      const res = await authFetch('/api/pos/checkout', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        pendingVerification?: boolean;
        invoice?: InvoiceDetailRow;
      };
      if (!res.ok || !data.invoice) {
        setNotice({ kind: 'err', text: data.error || 'Checkout failed.' });
        return;
      }

      const isPendingElectronic = Boolean(data.pendingVerification) || (isElectronic && data.invoice.status !== 'paid');
      setReceiptDoc({
        mode: paymentMethod === 'credit' ? 'invoice' : isPendingElectronic ? 'pending' : 'receipt',
        invoiceNumber: data.invoice.invoiceNumber,
        date: new Date().toLocaleString(),
        customerName,
        paymentMethod,
        paymentReference: paymentReference.trim() || null,
        subtotalUgx: subtotal,
        discountUgx: discountVal,
        totalUgx: Number(data.invoice.totalUgx),
        tenderedUgx: Number(data.invoice.amountTenderedUgx),
        changeUgx: Number(data.invoice.changeUgx),
        cashierName: data.invoice.cashierName || 'Staff',
        isOffline: false,
        items: receiptItems,
      });
      setCart([]);
      setOrderDiscount('0');
      setAmountTendered('');
      setRxRef('');
      setRxOverrideReason('');
      setSaleNotes('');
      setPaymentReference('');
      setNotice({
        kind: isPendingElectronic ? 'warn' : 'ok',
        text: isPendingElectronic
          ? `Sale ${data.invoice.invoiceNumber} recorded. Check that the money arrived, then confirm it under Invoices and payments.`
          : `Sale ${data.invoice.invoiceNumber} completed.`,
      });
      void loadData();
    } catch {
      // No answer: the sale may or may not have arrived. Saving it under the same ID lets the
      // server recognise it later, so it is never recorded twice.
      try {
        await saveOnDevice();
      } catch {
        setNotice({
          kind: 'err',
          text: 'The sale was not saved. Check the connection, then look under Sales before you try again.',
        });
      }
    } finally {
      setCheckingOut(false);
    }
  };

  const openReturnModal = (inv: InvoiceDetailRow) => {
    const initial: Record<number, number> = {};
    for (const item of inv.items) {
      initial[item.id] = 0;
    }
    setReturnQtys(initial);
    setReturnReason('');
    setReturnMethod('cash');
    setReturnRestock(true);
    returnMutationId.current = createMutationId();
    setReturnTarget(inv);
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnTarget) return;
    const selected = returnTarget.items
      .filter((i) => (returnQtys[i.id] ?? 0) > 0)
      .map((i) => ({ invoiceItemId: i.id, quantity: Math.min(i.quantity, returnQtys[i.id] ?? 0) }));
    if (selected.length === 0) {
      setNotice({ kind: 'warn', text: 'Enter a return quantity for at least one line item.' });
      return;
    }
    setSavingReturn(true);
    try {
      const res = await authFetch(`/api/pos/invoices/${returnTarget.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          clientMutationId: returnMutationId.current,
          reason: returnReason.trim(),
          refundMethod: returnMethod,
          restock: returnRestock,
          items: selected,
        }),
      });
      const data = (await res.json()) as { error?: string; saleReturn?: SaleReturnRow };
      if (!res.ok) {
        setNotice({ kind: 'err', text: data.error || 'Could not process return.' });
        return;
      }
      setNotice({
        kind: 'ok',
        text: `Processed return ${data.saleReturn?.returnNumber ?? ''} successfully.`,
      });
      setReturnTarget(null);
      void loadData();
    } catch {
      setNotice({ kind: 'err', text: 'The server did not answer. Press the button again; the return will not be recorded twice.' });
    } finally {
      setSavingReturn(false);
    }
  };

  const resolveReconciliation = async (invId: number) => {
    const res = await authFetch(`/api/pos/invoices/${invId}/resolve-reconciliation`, {
      method: 'PATCH',
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Reconciliation warning marked resolved.' });
      void loadData();
    }
  };

  const flaggedInvoices = invoices.filter((i) => i.reconciliationFlag);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Point of sale
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Sell, print receipts and take returns.
          </p>
        </div>
        {!isOnline && (
          <div className="inline-flex items-center gap-2 rounded-md border border-gold-400 bg-gold-50 px-3 py-1.5 text-xs font-medium text-gold-900">
            <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
            Offline. Sales are saved on this device.
          </div>
        )}
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 border-b border-sage-200 pb-3 print:hidden">
        {[
          { id: 'terminal', label: 'Sell' },
          { id: 'invoices', label: `Sales (${invoices.length})` },
          { id: 'returns', label: `Returns (${returnsList.length})` },
          { id: 'reconciliation', label: `To check (${flaggedInvoices.length})` },
        ].map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id as typeof subTab)}
            className={`rounded-md px-3.5 py-2 text-xs font-medium transition-colors ${
              subTab === tab.id
                ? 'bg-forest-800 text-white'
                : 'border border-sage-200 bg-white text-ink-700 hover:bg-sage-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {notice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-xs print:hidden ${
            notice.kind === 'err'
              ? 'border-red-200 bg-red-50 text-red-800'
              : notice.kind === 'warn'
                ? 'border-gold-300 bg-gold-50 text-gold-900'
                : 'border-sage-300 bg-sage-100 text-forest-900'
          }`}
          role="status"
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss message">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {subTab === 'terminal' && (
        <div className="grid gap-6 xl:grid-cols-[1fr_390px] print:hidden">
          {/* Left: Search, Barcode, Product Grid */}
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2 rounded-lg border border-sage-200 bg-white p-4">
              <form onSubmit={handleBarcodeSubmit} className="space-y-1">
                <Label htmlFor="pos-barcode">Barcode / SKU scan</Label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Barcode className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-400" aria-hidden="true" />
                    <Input
                      id="pos-barcode"
                      value={barcodeInput}
                      onChange={(e) => setBarcodeInput(e.target.value)}
                      placeholder="Scan barcode and press Enter"
                      className="pl-8 font-mono text-xs"
                    />
                  </div>
                  <Button type="submit" size="sm" variant="outline">
                    Add
                  </Button>
                </div>
              </form>
              <div className="space-y-1">
                <Label htmlFor="pos-search">Search products</Label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-ink-400" aria-hidden="true" />
                  <Input
                    id="pos-search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Product name, category, or SKU…"
                    className="pl-8 text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setActiveCategory('all')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                  activeCategory === 'all'
                    ? 'bg-forest-800 text-white'
                    : 'border border-sage-200 bg-white text-ink-700 hover:bg-sage-50'
                }`}
              >
                All
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setActiveCategory(cat.name)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                    activeCategory === cat.name
                      ? 'bg-forest-800 text-white'
                      : 'border border-sage-200 bg-white text-ink-700 hover:bg-sage-50'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
                Loading products…
              </div>
            ) : filteredProducts.length === 0 ? (
              <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
                No product matches. Add products under Pharmacy or Shop products.
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredProducts.map((prod) => {
                  const expired = prod.hasExpiredOnly;
                  const nearExpiry = prod.availableBatches.some((b) => b.isNearExpiry && !b.isExpired);
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      disabled={expired || !canTransact}
                      onClick={() => addProductToCart(prod)}
                      className={`flex flex-col justify-between rounded-lg border bg-white p-4 text-left transition-colors ${
                        expired
                          ? 'border-red-200 bg-red-50/40 opacity-75 cursor-not-allowed'
                          : 'border-sage-200 hover:border-forest-700 hover:bg-sage-50/50'
                      }`}
                    >
                      <div>
                        <p className="text-xs text-ink-500">
                          {prod.category} · <span className="font-mono">{prod.sku}</span>
                        </p>
                        <h3 className="mt-1 font-display text-sm font-semibold text-ink-900 line-clamp-2">
                          {prod.name}
                        </h3>
                      </div>
                      <div className="mt-3 space-y-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-bold text-forest-900 tabular-nums">
                            {Number(prod.sellPriceUgx) > 0 ? formatUgx(Number(prod.sellPriceUgx)) : 'No price yet'}
                          </span>
                          <span className="text-xs text-ink-600 tabular-nums">
                            {prod.stockQty} in stock
                          </span>
                        </div>
                        <p className="text-xs text-ink-500">
                          {expired
                            ? 'Expired, cannot be sold'
                            : [
                                prod.requiresPrescription ? 'Prescription only' : null,
                                nearExpiry ? 'Near expiry' : null,
                                Number(prod.wholesalePriceUgx) > 0
                                  ? `Wholesale ${formatUgx(Number(prod.wholesalePriceUgx))}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right: Cart & Payment */}
          <form
            onSubmit={(e) => void handleCheckout(e)}
            className="flex flex-col rounded-lg border border-sage-200 bg-white p-5 space-y-4 h-fit xl:sticky xl:top-20"
          >
            <div className="flex items-center justify-between border-b border-sage-100 pb-3">
              <div className="flex items-center gap-2">
                <ShoppingCart className="h-4 w-4 text-forest-800" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-ink-900">
                  Cart ({cart.reduce((s, l) => s + l.quantity, 0)})
                </h2>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs text-red-700 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <p className="py-6 text-center text-xs text-ink-500">
                Scan a barcode or choose a product.
              </p>
            ) : (
              <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
                {cart.map((line) => {
                  const unitPrice =
                    line.pricingTier === 'wholesale' && Number(line.product.wholesalePriceUgx) > 0
                      ? Number(line.product.wholesalePriceUgx)
                      : Number(line.product.sellPriceUgx ?? 0);
                  const lineTotal = Math.max(0, unitPrice * line.quantity - line.discountUgx);
                  return (
                    <div key={line.key} className="rounded-md border border-sage-200 bg-sage-50/50 p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink-900 truncate">{line.product.name}</p>
                          <p className="text-xs text-ink-500 tabular-nums">
                            {formatUgx(unitPrice)} / {line.product.unit}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setCart((prev) => prev.filter((x) => x.key !== line.key))}
                          className="text-ink-400 hover:text-red-700"
                          aria-label={`Remove ${line.product.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center rounded border border-sage-300 bg-white">
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((x) =>
                                  x.key === line.key ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x,
                                ),
                              )
                            }
                            className="p-1 text-ink-600 hover:bg-sage-100"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="px-2 text-xs tabular-nums">{line.quantity}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setCart((prev) =>
                                prev.map((x) =>
                                  x.key === line.key ? { ...x, quantity: x.quantity + 1 } : x,
                                ),
                              )
                            }
                            className="p-1 text-ink-600 hover:bg-sage-100"
                            aria-label="Increase quantity"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>

                        <select
                          value={line.pricingTier}
                          onChange={(e) =>
                            setCart((prev) =>
                              prev.map((x) =>
                                x.key === line.key
                                  ? { ...x, pricingTier: e.target.value as 'retail' | 'wholesale' }
                                  : x,
                              ),
                            )
                          }
                          aria-label="Pricing tier"
                          className="rounded border border-sage-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value="retail">Retail</option>
                          <option value="wholesale" disabled={!(Number(line.product.wholesalePriceUgx) > 0)}>
                            Wholesale
                          </option>
                        </select>

                        <span className="text-xs font-semibold text-forest-900 tabular-nums">
                          {formatUgx(lineTotal)}
                        </span>
                      </div>

                      {line.product.availableBatches.length > 0 && (
                        <select
                          value={line.batchId ?? ''}
                          onChange={(e) => {
                            const bId = e.target.value ? Number(e.target.value) : null;
                            const chosen = line.product.availableBatches.find((b) => b.id === bId);
                            setCart((prev) =>
                              prev.map((x) =>
                                x.key === line.key
                                  ? { ...x, batchId: bId, batchNumber: chosen?.batchNumber ?? null }
                                  : x,
                              ),
                            );
                          }}
                          aria-label="Batch selection"
                          className="w-full rounded border border-sage-200 bg-white px-2 py-1 text-xs font-mono"
                        >
                          <option value="">Auto batch</option>
                          {line.product.availableBatches.map((b) => (
                            <option key={b.id} value={b.id} disabled={b.isExpired}>
                              {b.batchNumber} · exp {b.expiryDate} ({b.quantityRemaining} left)
                              {b.isExpired ? ' [EXPIRED]' : ''}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-3 border-t border-sage-200 pt-3">
              <div className="space-y-1">
                <Label htmlFor="pos-customer">Customer (optional for cash)</Label>
                <select
                  id="pos-customer"
                  value={customerId}
                  onChange={(e) => setCustomerId(e.target.value)}
                  className="h-9 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>

              {cartHasRx && (
                <div className="rounded-md border border-gold-300 bg-gold-50 p-3 space-y-2">
                  <p className="text-xs font-semibold text-gold-900">
                    This sale includes a prescription-only medicine
                  </p>
                  <Input
                    value={rxRef}
                    onChange={(e) => setRxRef(e.target.value)}
                    placeholder="Prescription number"
                    className="h-8 text-xs bg-white"
                  />
                  <Input
                    value={rxOverrideReason}
                    onChange={(e) => setRxOverrideReason(e.target.value)}
                    placeholder="Clinical reason (vet only, if no prescription)"
                    className="h-8 text-xs bg-white"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="pos-payment">Payment method</Label>
                  <select
                    id="pos-payment"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="h-9 w-full rounded-md border border-sage-300 bg-white px-2 text-xs"
                  >
                    {PAYMENT_METHODS.map((m) => (
                      <option key={m.value} value={m.value} disabled={m.value === 'credit' && !canApproveCredit}>
                        {m.label}
                        {m.value === 'credit' && !canApproveCredit ? ' (vet or accountant only)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pos-discount">Order discount (UGX)</Label>
                  <Input
                    id="pos-discount"
                    type="number"
                    min={0}
                    value={orderDiscount}
                    onChange={(e) => setOrderDiscount(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>

              {paymentMethod === 'credit' ? (
                <p className="rounded-md bg-sage-100 p-3 text-sm text-ink-800">
                  The client owes the full amount. This sale is recorded as approved by {cashier}.
                </p>
              ) : (
                <div className="space-y-1">
                  <Label htmlFor="pos-tendered">Amount tendered (UGX)</Label>
                  <Input
                    id="pos-tendered"
                    type="number"
                    min={0}
                    value={amountTendered}
                    onChange={(e) => setAmountTendered(e.target.value)}
                    placeholder={String(totalDue)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              )}

              {['mtn_momo', 'airtel_money', 'bank', 'card'].includes(paymentMethod) && (
                <div className="space-y-1.5 rounded-md border border-gold-300 bg-gold-50 p-2.5">
                  <Label htmlFor="pos-pay-ref" className="text-xs text-gold-900">
                    Transaction / Reference ID
                  </Label>
                  <Input
                    id="pos-pay-ref"
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="e.g. MM-83920412"
                    className="h-8 bg-white font-mono text-xs"
                  />
                  <p className="text-xs text-gold-900">
                    The payment is recorded, not confirmed. Someone must check that the money arrived, under Invoices and payments.
                  </p>
                </div>
              )}

              <div className="space-y-1">
                <Label htmlFor="pos-notes">Sale note</Label>
                <Input
                  id="pos-notes"
                  value={saleNotes}
                  onChange={(e) => setSaleNotes(e.target.value)}
                  placeholder="Optional customer or delivery note"
                  className="h-9 text-xs"
                />
              </div>

              <div className="rounded-md bg-sage-50 p-3 space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-ink-600">Subtotal</span>
                  <span className="tabular-nums">{formatUgx(subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-600">Discount</span>
                  <span className="tabular-nums">-{formatUgx(discountVal)}</span>
                </div>
                <div className="flex justify-between border-t border-sage-200 pt-1.5 font-semibold text-sm text-forest-900">
                  <span>Total due</span>
                  <span className="tabular-nums">{formatUgx(totalDue)}</span>
                </div>
                {paymentMethod !== 'credit' && (
                  <div className="flex justify-between text-ink-700">
                    <span>Change</span>
                    <span className="tabular-nums font-semibold">{formatUgx(changeDue)}</span>
                  </div>
                )}
              </div>

              <Button
                type="submit"
                className="w-full"
                disabled={cart.length === 0 || checkingOut || !canTransact}
              >
                {checkingOut
                  ? 'Processing…'
                  : !isOnline
                    ? 'Save sale on this device'
                    : paymentMethod === 'credit'
                      ? 'Record credit sale'
                      : 'Complete sale'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {subTab === 'invoices' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto print:hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-4 py-3">Invoice #</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Method</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {invoices.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-500">
                    No sales yet.
                  </td>
                </tr>
              ) : (
                invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-4 py-3 font-mono font-medium text-ink-900">
                      {inv.invoiceNumber}
                      {inv.isOfflineSale ? ' (Offline)' : ''}
                    </td>
                    <td className="px-4 py-3 tabular-nums text-ink-600">{inv.issueDate}</td>
                    <td className="px-4 py-3 text-ink-900">{inv.customerName || 'Walk-in'}</td>
                    <td className="px-4 py-3 capitalize text-ink-600">{inv.paymentMethod.replace('_', ' ')}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold">
                      {formatUgx(Number(inv.totalUgx))}
                    </td>
                    <td className="px-4 py-3 capitalize text-forest-800">{inv.status}</td>
                    <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setReceiptDoc({
                            mode:
                              inv.invoiceType === 'credit_sale'
                                ? 'invoice'
                                : inv.status === 'paid'
                                  ? 'receipt'
                                  : 'pending',
                            invoiceNumber: inv.invoiceNumber,
                            date: inv.issueDate,
                            customerName: inv.customerName || 'Walk-in Customer',
                            paymentMethod: inv.paymentMethod,
                            subtotalUgx: Number(inv.subtotalUgx),
                            discountUgx: Number(inv.discountUgx),
                            totalUgx: Number(inv.totalUgx),
                            tenderedUgx: Number(inv.amountTenderedUgx),
                            changeUgx: Number(inv.changeUgx),
                            cashierName: inv.cashierName || 'Staff',
                            isOffline: inv.isOfflineSale,
                            items: inv.items.map((i) => ({
                              description: i.description,
                              qty: i.quantity,
                              unitPrice: Number(i.unitPriceUgx),
                              discount: Number(i.discountUgx),
                              total: Number(i.lineTotalUgx),
                              batch: i.batchNumber,
                            })),
                          })
                        }
                        className="inline-flex items-center gap-1 text-forest-800 hover:underline"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Print
                      </button>
                      {canTransact && inv.status !== 'void' && (
                        <button
                          type="button"
                          onClick={() => openReturnModal(inv)}
                          className="inline-flex items-center gap-1 text-ink-700 hover:underline"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Return
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {subTab === 'returns' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto print:hidden">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
              <tr>
                <th className="px-4 py-3">Return #</th>
                <th className="px-4 py-3">Invoice</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Reason</th>
                <th className="px-4 py-3">Refund Method</th>
                <th className="px-4 py-3 text-right">Amount</th>
                <th className="px-4 py-3">Restocked</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sage-100">
              {returnsList.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-ink-500">
                    No returns yet.
                  </td>
                </tr>
              ) : (
                returnsList.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-mono font-medium">{r.returnNumber}</td>
                    <td className="px-4 py-3 font-mono text-ink-600">{r.invoiceNumber || `#${r.invoiceId}`}</td>
                    <td className="px-4 py-3 tabular-nums">{r.returnDate}</td>
                    <td className="px-4 py-3">{r.reason}</td>
                    <td className="px-4 py-3 capitalize">{r.refundMethod.replace('_', ' ')}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold">
                      {formatUgx(Number(r.refundAmountUgx))}
                    </td>
                    <td className="px-4 py-3">{r.restocked ? 'Yes' : 'No'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {subTab === 'reconciliation' && (
        <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto print:hidden">
          {flaggedInvoices.length === 0 ? (
            <div className="flex flex-col items-center gap-2 px-6 py-12 text-center text-sm text-ink-600">
              <CheckCircle2 className="h-6 w-6 text-forest-700" aria-hidden="true" />
              <p>Nothing to check. Every sale matched the stock.</p>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">What to check</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {flaggedInvoices.map((inv) => (
                  <tr key={inv.id} className="bg-gold-50/40">
                    <td className="px-4 py-3 font-mono font-semibold text-ink-900">{inv.invoiceNumber}</td>
                    <td className="px-4 py-3 tabular-nums">{inv.issueDate}</td>
                    <td className="px-4 py-3 text-gold-900">
                      <span className="inline-flex items-start gap-1.5">
                        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>{inv.reconciliationNote}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canManageReconciliation && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void resolveReconciliation(inv.id)}
                        >
                          Mark as checked
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {/* Printable Receipt / Invoice Modal */}
      {receiptDoc && (
        <Overlay className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 print:static print:bg-white print:p-0">
          <div className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 print:border-0 print:max-w-full print:shadow-none">
            <div className="text-center border-b border-sage-200 pb-3">
              <h2 className="font-display text-lg font-bold text-forest-900">{BUSINESS.name}</h2>
              <p className="text-xs text-ink-600">{BUSINESS.location}</p>
              <p className="text-xs font-mono text-ink-600">
                {BUSINESS.phones[0].display} · {BUSINESS.phones[1].display}
              </p>
              <p className={`mt-2 text-xs font-semibold uppercase tracking-wider ${receiptDoc.mode === 'pending' ? 'text-gold-800' : 'text-ink-900'}`}>
                {receiptDoc.mode === 'invoice'
                  ? 'Invoice'
                  : receiptDoc.mode === 'pending'
                    ? 'Payment not yet confirmed'
                    : 'Sales receipt'}
                {receiptDoc.isOffline ? ' (saved offline)' : ''}
              </p>
            </div>
            <div className="text-xs space-y-1 text-ink-700">
              <p className="font-mono">Ref: {receiptDoc.invoiceNumber}</p>
              <p>Date: {receiptDoc.date}</p>
              <p>Customer: {receiptDoc.customerName}</p>
              <p>Cashier: {receiptDoc.cashierName}</p>
              <p className="capitalize">Payment: {receiptDoc.paymentMethod.replace('_', ' ')}</p>
              {receiptDoc.paymentReference && (
                <p className="font-mono">Tx Ref: {receiptDoc.paymentReference}</p>
              )}
            </div>
            <table className="w-full text-xs border-y border-sage-200">
              <thead>
                <tr className="text-ink-500 border-b border-sage-100">
                  <th className="py-1.5 text-left">Item</th>
                  <th className="py-1.5 text-right">Qty</th>
                  <th className="py-1.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {receiptDoc.items.map((item, idx) => (
                  <tr key={idx}>
                    <td className="py-1.5">
                      {item.description}
                      {item.batch ? (
                        <span className="block text-xs font-mono text-ink-500">Batch: {item.batch}</span>
                      ) : null}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{item.qty}</td>
                    <td className="py-1.5 text-right tabular-nums">{formatUgx(item.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-xs space-y-1">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatUgx(receiptDoc.subtotalUgx)}</span>
              </div>
              <div className="flex justify-between">
                <span>Discount</span>
                <span className="tabular-nums">-{formatUgx(receiptDoc.discountUgx)}</span>
              </div>
              <div className="flex justify-between font-bold text-sm text-forest-900 pt-1 border-t border-sage-200">
                <span>Total</span>
                <span className="tabular-nums">{formatUgx(receiptDoc.totalUgx)}</span>
              </div>
              {receiptDoc.mode === 'receipt' && (
                <>
                  <div className="flex justify-between text-ink-600">
                    <span>Tendered</span>
                    <span className="tabular-nums">{formatUgx(receiptDoc.tenderedUgx)}</span>
                  </div>
                  <div className="flex justify-between text-ink-600">
                    <span>Change</span>
                    <span className="tabular-nums">{formatUgx(receiptDoc.changeUgx)}</span>
                  </div>
                </>
              )}
            </div>
            <p className="text-center text-xs text-ink-500 pt-2">
              Thank you for trusting {BUSINESS.name}. Follow the vet’s advice when you use medicines.
            </p>
            <div className="flex gap-2 print:hidden">
              <Button type="button" className="flex-1" onClick={() => window.print()}>
                <Printer className="h-4 w-4" aria-hidden="true" />
                Print
              </Button>
              <Button type="button" variant="outline" onClick={() => setReceiptDoc(null)}>
                Close
              </Button>
            </div>
          </div>
        </Overlay>
      )}

      {/* Return / Refund Modal */}
      {returnTarget && (
        <Overlay className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 print:hidden">
          <form
            onSubmit={(e) => void submitReturn(e)}
            className="w-full max-w-lg rounded-lg border border-sage-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-ink-900">
                Return from {returnTarget.invoiceNumber}
              </h2>
              <button type="button" onClick={() => setReturnTarget(null)} aria-label="Close return dialog">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {returnTarget.items.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 rounded border border-sage-200 p-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900 truncate">{item.description}</p>
                    <p className="text-ink-500 font-mono">Sold: {item.quantity} · {formatUgx(Number(item.lineTotalUgx))}</p>
                  </div>
                  <Input
                    type="number"
                    min={0}
                    max={item.quantity}
                    value={returnQtys[item.id] ?? 0}
                    onChange={(e) =>
                      setReturnQtys((prev) => ({
                        ...prev,
                        [item.id]: Math.max(0, Math.min(item.quantity, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-20 h-8 font-mono text-xs"
                  />
                </div>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="ret-reason">Reason</Label>
                <Input
                  id="ret-reason"
                  required
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Damaged, wrong item, cancelled…"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ret-method">Refund method</Label>
                <select
                  id="ret-method"
                  value={returnMethod}
                  onChange={(e) => setReturnMethod(e.target.value)}
                  className="h-10 w-full rounded-md border border-sage-300 bg-white px-2.5 text-xs"
                >
                  <option value="cash">Cash</option>
                  <option value="mtn_momo">MTN MoMo</option>
                  <option value="airtel_money">Airtel Money</option>
                  <option value="bank">Bank Transfer</option>
                  <option value="store_credit">Store Credit</option>
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-ink-700">
              <input
                type="checkbox"
                checked={returnRestock}
                onChange={(e) => setReturnRestock(e.target.checked)}
              />
              Put the items back in stock
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReturnTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingReturn}>
                {savingReturn ? 'Processing…' : 'Record return'}
              </Button>
            </div>
          </form>
        </Overlay>
      )}
    </div>
  );
}
