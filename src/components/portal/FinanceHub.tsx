/**
 * @fileoverview Financial Management Hub (`FinanceHub`).
 * Manages invoices across all 12 revenue streams, reversal-only credit/void corrections,
 * customer payments, electronic payment verification (`mtn_momo`, `airtel_money`, `bank`,
 * `card`), printable receipts, and offline payment queueing.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  FilePlus2,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId, formatUgx } from '@/src/lib/utils.ts';
import {
  REVENUE_STREAMS,
  type CustomerOptionRow,
  type FinancialInvoiceRow,
  type FinancialPaymentRow,
  type RevenueStreamKey,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';
import { CashRegistersManager } from './ExpensesCashReports.tsx';

type FinanceTab = 'invoices' | 'payments' | 'registers';

type PaymentMethodKey = 'cash' | 'mtn_momo' | 'airtel_money' | 'bank' | 'card' | 'credit';

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  mtn_momo: 'MTN Mobile Money',
  airtel_money: 'Airtel Money',
  bank: 'Bank Transfer',
  card: 'Card',
  credit: 'Credit',
};

const ELECTRONIC_METHODS = new Set(['mtn_momo', 'airtel_money', 'bank', 'card']);

const REVENUE_LABEL_MAP = new Map<string, string>(REVENUE_STREAMS.map((r) => [r.key, r.label]));

function todayIso(): string {
  return clinicToday();
}

interface DraftLineItem {
  id: string;
  revenueStream: RevenueStreamKey;
  description: string;
  quantity: number;
  unitPriceUgx: number;
  discountUgx: number;
}

function newLineItem(): DraftLineItem {
  return {
    id: createMutationId(),
    revenueStream: 'consultations',
    description: '',
    quantity: 1,
    unitPriceUgx: 0,
    discountUgx: 0,
  };
}

export function FinanceHub({
  isOnline,
  canManage,
  canTransact = false,
}: {
  isOnline: boolean;
  canManage: boolean;
  canTransact?: boolean;
}) {
  const [tab, setTab] = useState<FinanceTab>('invoices');
  const [invoices, setInvoices] = useState<FinancialInvoiceRow[]>([]);
  const [payments, setPayments] = useState<FinancialPaymentRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOptionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Invoice Builder State
  const [showInvoiceForm, setShowInvoiceForm] = useState(false);
  const [invCustomerId, setInvCustomerId] = useState('');
  const [invIssueDate, setInvIssueDate] = useState(todayIso());
  const [invDueDate, setInvDueDate] = useState('');
  const [invDiscount, setInvDiscount] = useState('0');
  const [invTaxPct, setInvTaxPct] = useState('0');
  const [invPayMethod, setInvPayMethod] = useState<PaymentMethodKey>('cash');
  const [invInitialPaid, setInvInitialPaid] = useState('');
  const [invPayRef, setInvPayRef] = useState('');
  const [invNotes, setInvNotes] = useState('');
  const [invItems, setInvItems] = useState<DraftLineItem[]>([newLineItem()]);
  const [invBusy, setInvBusy] = useState(false);

  // Payment Form State
  const [showPayForm, setShowPayForm] = useState(false);
  const [payInvoiceId, setPayInvoiceId] = useState('');
  const [payCustomerId, setPayCustomerId] = useState('');
  const [payDate, setPayDate] = useState(todayIso());
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethodKey>('cash');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payBusy, setPayBusy] = useState(false);

  // Print Modals
  const [printInvoice, setPrintInvoice] = useState<FinancialInvoiceRow | null>(null);
  const [printPayment, setPrintPayment] = useState<FinancialPaymentRow | null>(null);

  // Reversal Modal
  const [reversalTarget, setReversalTarget] = useState<{
    kind: 'invoice' | 'payment';
    id: number;
    label: string;
  } | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [revBusy, setRevBusy] = useState(false);

  // Payment filter
  const [payStatusFilter, setPayStatusFilter] = useState<'all' | 'unverified' | 'verified' | 'rejected'>('all');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      try {
        const [cachedInv, cachedPay, cachedCust] = await Promise.all([
          offlineDb.invoices.toArray(),
          offlineDb.payments.toArray(),
          offlineDb.customers.toArray(),
        ]);
        setInvoices(
          cachedInv
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map((r, idx) => {
              const d = r.data as Record<string, unknown>;
              return {
                ...(d as Record<string, unknown>),
                id: r.serverId ?? -(idx + 1),
                invoiceNumber: String(d['invoiceNumber'] ?? (r.syncState !== 'synced' ? `PENDING-${r.clientMutationId.slice(0, 6).toUpperCase()}` : `INV-${r.serverId ?? idx}`)),
                issueDate: String(d['issueDate'] ?? r.updatedAt.slice(0, 10)),
                totalUgx: String(d['totalUgx'] ?? '0'),
                amountPaidUgx: String(d['amountPaidUgx'] ?? '0'),
                outstandingUgx: String(d['outstandingUgx'] ?? d['totalUgx'] ?? '0'),
                status: String(d['status'] ?? (r.syncState !== 'synced' ? 'pending_sync' : 'unpaid')),
                customerName: String(d['customerName'] ?? 'Cached Client'),
                items: Array.isArray(d['items']) ? d['items'] : [],
              } as unknown as FinancialInvoiceRow;
            }),
        );
        setPayments(
          cachedPay
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map((r, idx) => {
              const d = r.data as Record<string, unknown>;
              return {
                ...(d as Record<string, unknown>),
                id: r.serverId ?? -(idx + 1),
                paymentNumber: String(d['paymentNumber'] ?? (r.syncState !== 'synced' ? `PENDING-${r.clientMutationId.slice(0, 6).toUpperCase()}` : `PAY-${r.serverId ?? idx}`)),
                paymentDate: String(d['paymentDate'] ?? r.updatedAt.slice(0, 10)),
                paymentMethod: String(d['paymentMethod'] ?? 'cash'),
                amountUgx: String(d['amountUgx'] ?? '0'),
                verificationStatus: String(d['verificationStatus'] ?? (r.syncState !== 'synced' ? 'unverified' : 'verified')),
              } as unknown as FinancialPaymentRow;
            }),
        );
        setCustomers(
          cachedCust
            .filter((c) => Boolean(c.serverId))
            .map((c) => ({
              id: c.serverId as number,
              fullName: String((c.data as Record<string, unknown>)['fullName'] ?? ''),
              phone: String((c.data as Record<string, unknown>)['phone'] ?? ''),
            })) as CustomerOptionRow[],
        );
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const [invRes, payRes, custRes] = await Promise.all([
        authFetch('/api/finance/invoices'),
        authFetch('/api/finance/payments'),
        authFetch('/api/portal/customers'),
      ]);
      if (invRes.ok) {
        const d = (await invRes.json()) as { invoices: FinancialInvoiceRow[] };
        setInvoices(d.invoices ?? []);
      }
      if (payRes.ok) {
        const d = (await payRes.json()) as { payments: FinancialPaymentRow[] };
        setPayments(d.payments ?? []);
      }
      if (custRes.ok) {
        const d = (await custRes.json()) as { items?: CustomerOptionRow[]; customers?: CustomerOptionRow[] };
        setCustomers(d.items ?? d.customers ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load financial records.');
    } finally {
      setLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const draftTotals = useMemo(() => {
    const subtotal = invItems.reduce((sum, item) => {
      const raw = (Number(item.quantity) || 0) * (Number(item.unitPriceUgx) || 0);
      const disc = Math.min(raw, Math.max(0, Number(item.discountUgx) || 0));
      return sum + Math.max(0, raw - disc);
    }, 0);
    const orderDisc = Math.min(subtotal, Math.max(0, Number(invDiscount) || 0));
    const taxable = Math.max(0, subtotal - orderDisc);
    const taxRate = Math.min(50, Math.max(0, Number(invTaxPct) || 0));
    const taxUgx = Math.round((taxable * taxRate) / 100);
    const totalUgx = taxable + taxUgx;
    return { subtotal, orderDisc, taxRate, taxUgx, totalUgx };
  }, [invItems, invDiscount, invTaxPct]);

  const kpis = useMemo(() => {
    const active = invoices.filter((i) => !i.isReversed && i.status !== 'void');
    const totalInvoiced = active.reduce((s, i) => s + (Number(i.totalUgx) || 0), 0);
    const outstanding = active.reduce((s, i) => s + (Number(i.outstandingUgx) || 0), 0);
    const unverifiedCount = payments.filter((p) => !p.isReversal && p.verificationStatus === 'unverified').length;
    const unverifiedTotal = payments
      .filter((p) => !p.isReversal && p.verificationStatus === 'unverified')
      .reduce((s, p) => s + (Number(p.amountUgx) || 0), 0);
    const verifiedCollected = payments
      .filter((p) => p.verificationStatus === 'verified')
      .reduce((s, p) => s + (Number(p.amountUgx) || 0), 0);
    return { totalInvoiced, outstanding, unverifiedCount, unverifiedTotal, verifiedCollected };
  }, [invoices, payments]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter(
      (i) =>
        i.invoiceNumber.toLowerCase().includes(q) ||
        (i.customerName ?? '').toLowerCase().includes(q) ||
        i.status.toLowerCase().includes(q),
    );
  }, [invoices, search]);

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payments.filter((p) => {
      if (payStatusFilter !== 'all' && p.verificationStatus !== payStatusFilter) return false;
      if (!q) return true;
      return (
        p.paymentNumber.toLowerCase().includes(q) ||
        (p.invoiceNumber ?? '').toLowerCase().includes(q) ||
        (p.customerName ?? '').toLowerCase().includes(q) ||
        (p.reference ?? '').toLowerCase().includes(q)
      );
    });
  }, [payments, payStatusFilter, search]);

  const unpaidInvoices = useMemo(
    () => invoices.filter((i) => !i.isReversed && i.status !== 'void' && Number(i.outstandingUgx) > 0),
    [invoices],
  );

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const validItems = invItems.filter((i) => i.description.trim().length >= 2 && i.quantity > 0);
    if (validItems.length === 0) {
      setError('Add at least one line item with a description and quantity.');
      return;
    }
    setInvBusy(true);
    const clientMutationId = createMutationId();
    const initialPaidNum =
      invPayMethod === 'credit'
        ? 0
        : invInitialPaid.trim() === ''
          ? draftTotals.totalUgx
          : Number(invInitialPaid) || 0;
    const invoicePayload = {
      clientMutationId,
      invoiceKind: 'service',
      customerId: invCustomerId ? Number(invCustomerId) : null,
      issueDate: invIssueDate || todayIso(),
      dueDate: invDueDate || null,
      discountUgx: Number(invDiscount) || 0,
      taxRatePct: Number(invTaxPct) || 0,
      paymentMethod: invPayMethod,
      initialPaymentUgx: initialPaidNum,
      paymentReference: invPayRef.trim() || null,
      isOffline: !isOnline,
      notes: invNotes.trim() || null,
      items: validItems.map((l) => ({
        revenueStream: l.revenueStream,
        description: l.description.trim(),
        quantity: Number(l.quantity),
        unitPriceUgx: Number(l.unitPriceUgx) || 0,
        discountUgx: Number(l.discountUgx) || 0,
      })),
    };
    try {
      if (!isOnline) {
        await queueOfflineMutation('invoices', 'create', invoicePayload, clientMutationId);
        setNotice(
          `Invoice queued offline (${clientMutationId.slice(0, 8)}).${
            initialPaidNum > 0 && ELECTRONIC_METHODS.has(invPayMethod)
              ? ' Electronic payment will sync as unverified pending confirmation.'
              : ''
          }`,
        );
      } else {
        const res = await authFetch('/api/finance/invoices', {
          method: 'POST',
          body: JSON.stringify(invoicePayload),
        });
        const data = (await res.json()) as { invoice?: FinancialInvoiceRow; error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Failed to issue invoice.');
        setNotice(
          `Invoice ${data.invoice?.invoiceNumber ?? ''} issued.${
            initialPaidNum > 0 && ELECTRONIC_METHODS.has(invPayMethod)
              ? ' Electronic payment recorded as unverified pending confirmation.'
              : ''
          }`,
        );
        await loadAll();
      }
      setShowInvoiceForm(false);
      setInvCustomerId('');
      setInvDueDate('');
      setInvDiscount('0');
      setInvTaxPct('0');
      setInvInitialPaid('');
      setInvPayRef('');
      setInvNotes('');
      setInvItems([newLineItem()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create invoice.');
    } finally {
      setInvBusy(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const amt = Number(payAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a payment amount greater than zero.');
      return;
    }
    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      invoiceId: payInvoiceId ? Number(payInvoiceId) : null,
      customerId: payCustomerId ? Number(payCustomerId) : null,
      paymentDate: payDate || todayIso(),
      amountUgx: amt,
      paymentMethod: payMethod,
      reference: payRef.trim() || null,
      isOffline: !isOnline,
      notes: payNotes.trim() || null,
    };

    setPayBusy(true);
    try {
      if (!isOnline) {
        await queueOfflineMutation('payments', 'create', payload, clientMutationId);
        setNotice(
          ELECTRONIC_METHODS.has(payMethod)
            ? 'Payment queued offline. It will sync as UNVERIFIED until confirmed by finance staff.'
            : 'Cash payment queued offline and will sync when connectivity returns.',
        );
      } else {
        const res = await authFetch('/api/finance/payments', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as { payment?: FinancialPaymentRow; error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Unable to record payment.');
        setNotice(
          `Payment ${data.payment?.paymentNumber ?? ''} recorded (${data.payment?.verificationStatus ?? 'unverified'}).`,
        );
        await loadAll();
      }
      setShowPayForm(false);
      setPayInvoiceId('');
      setPayCustomerId('');
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save payment.');
    } finally {
      setPayBusy(false);
    }
  };

  const handleVerifyPayment = async (id: number, status: 'verified' | 'rejected') => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/finance/payments/${id}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to update verification status.');
      setNotice(`Payment marked as ${status}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    }
  };

  const handleSubmitReversal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reversalTarget) return;
    if (reversalReason.trim().length < 4) {
      setError('Please provide a reversal reason (at least 4 characters).');
      return;
    }
    setRevBusy(true);
    setError(null);
    setNotice(null);
    try {
      const url =
        reversalTarget.kind === 'invoice'
          ? `/api/finance/invoices/${reversalTarget.id}/reverse`
          : `/api/finance/payments/${reversalTarget.id}/reverse`;
      const res = await authFetch(url, {
        method: 'POST',
        body: JSON.stringify({ reason: reversalReason.trim() }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Reversal failed.');
      setNotice(`Auditable reversal posted for ${reversalTarget.label}.`);
      setReversalTarget(null);
      setReversalReason('');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reverse entry.');
    } finally {
      setRevBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Financial Management
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Branded invoicing, 12 revenue streams, payment verification, reversals, and cash registers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading || !isOnline}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
          {(canManage || canTransact) && tab === 'payments' && (
            <Button type="button" size="sm" onClick={() => setShowPayForm((v) => !v)}>
              <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
              Record Payment
            </Button>
          )}
          {canManage && tab === 'invoices' && (
            <Button type="button" size="sm" onClick={() => setShowInvoiceForm((v) => !v)}>
              <FilePlus2 className="h-3.5 w-3.5" aria-hidden="true" />
              New Branded Invoice
            </Button>
          )}
        </div>
      </div>

      {!isOnline && (
        <div className="flex items-center gap-2.5 rounded-md border border-gold-300 bg-gold-50 px-4 py-3 text-xs text-ink-800 print:hidden">
          <WifiOff className="h-4 w-4 text-gold-700 shrink-0" aria-hidden="true" />
          Offline mode active. New invoices, payments, and cash movements are queued locally with unique mutation IDs; electronic payments stay unverified until confirmed.
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 print:hidden" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900 print:hidden" role="status">
          {notice}
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 print:hidden">
        <div className="rounded-lg border border-sage-200 bg-white p-5">
          <p className="text-xs text-ink-500">Active Invoiced</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-ink-900 tabular-nums">
            {formatUgx(kpis.totalInvoiced)}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-5">
          <p className="text-xs text-ink-500">Outstanding Receivables</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-gold-700 tabular-nums">
            {formatUgx(kpis.outstanding)}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-5">
          <p className="text-xs text-ink-500">Verified Collections</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-forest-800 tabular-nums">
            {formatUgx(kpis.verifiedCollected)}
          </p>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-5">
          <p className="text-xs text-ink-500">Unverified Electronic</p>
          <p className="mt-1.5 font-mono text-xl font-semibold text-ink-900 tabular-nums">
            {formatUgx(kpis.unverifiedTotal)}
          </p>
          <p className="mt-0.5 text-[11px] text-ink-500">
            {kpis.unverifiedCount} pending review
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sage-200 print:hidden">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'invoices', label: `Invoices (${invoices.length})` },
              { id: 'payments', label: `Payments (${payments.length})` },
              { id: 'registers', label: 'Cash Registers' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`border-b-2 px-4 py-2.5 text-xs font-semibold transition-colors ${
                tab === t.id
                  ? 'border-forest-800 text-forest-900'
                  : 'border-transparent text-ink-500 hover:text-ink-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {tab !== 'registers' && (
          <div className="flex items-center gap-2 pb-2">
            {tab === 'payments' && (
              <Select
                value={payStatusFilter}
                onChange={(e) => setPayStatusFilter(e.target.value as typeof payStatusFilter)}
                className="h-8 w-36 text-xs"
              >
                <option value="all">All statuses</option>
                <option value="unverified">Unverified</option>
                <option value="verified">Verified</option>
                <option value="rejected">Rejected</option>
              </Select>
            )}
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tab === 'invoices' ? 'Search invoice # or client…' : 'Search ref, invoice, client…'}
              className="h-8 w-52 text-xs"
            />
          </div>
        )}
      </div>

      {/* INVOICES TAB */}
      {tab === 'invoices' && (
        <div className="space-y-6 print:hidden">
          {showInvoiceForm && canManage && (
            <form
              onSubmit={(e) => void handleCreateInvoice(e)}
              className="rounded-lg border border-sage-200 bg-white p-6 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-ink-900">
                  Issue Branded Invoice
                </h2>
                <button
                  type="button"
                  onClick={() => setShowInvoiceForm(false)}
                  className="text-ink-500 hover:text-ink-900"
                  aria-label="Close invoice builder"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="inv-cust">Customer</Label>
                  <Select id="inv-cust" value={invCustomerId} onChange={(e) => setInvCustomerId(e.target.value)}>
                    <option value="">Walk-in client</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} · {c.phone}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inv-date">Issue Date</Label>
                  <Input id="inv-date" type="date" value={invIssueDate} onChange={(e) => setInvIssueDate(e.target.value)} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inv-due">Due Date (optional)</Label>
                  <Input id="inv-due" type="date" value={invDueDate} onChange={(e) => setInvDueDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inv-tax">Tax Rate (%)</Label>
                  <Input id="inv-tax" type="number" min="0" max="50" step="0.5" value={invTaxPct} onChange={(e) => setInvTaxPct(e.target.value)} />
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wider text-ink-500">
                    Invoice Line Items (12 Revenue Streams)
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setInvItems((prev) => [...prev, newLineItem()])}
                  >
                    Add Line
                  </Button>
                </div>

                {invItems.map((line, idx) => (
                  <div key={line.id} className="grid gap-2 rounded-md border border-sage-200 bg-sage-50/40 p-3 md:grid-cols-12 md:items-end">
                    <div className="md:col-span-3 space-y-1">
                      <Label>Revenue Stream</Label>
                      <Select
                        value={line.revenueStream}
                        onChange={(e) =>
                          setInvItems((prev) =>
                            prev.map((l) =>
                              l.id === line.id ? { ...l, revenueStream: e.target.value as RevenueStreamKey } : l,
                            ),
                          )
                        }
                      >
                        {REVENUE_STREAMS.map((s) => (
                          <option key={s.key} value={s.key}>
                            {s.label}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="md:col-span-4 space-y-1">
                      <Label>Description</Label>
                      <Input
                        value={line.description}
                        required
                        placeholder={idx === 0 ? 'e.g. Herd clinical consultation' : 'Service or product description'}
                        onChange={(e) =>
                          setInvItems((prev) =>
                            prev.map((l) => (l.id === line.id ? { ...l, description: e.target.value } : l)),
                          )
                        }
                      />
                    </div>
                    <div className="md:col-span-1 space-y-1">
                      <Label>Qty</Label>
                      <Input
                        type="number"
                        min="1"
                        value={line.quantity}
                        onChange={(e) =>
                          setInvItems((prev) =>
                            prev.map((l) =>
                              l.id === line.id ? { ...l, quantity: Math.max(1, Number(e.target.value) || 1) } : l,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="md:col-span-2 space-y-1">
                      <Label>Unit (UGX)</Label>
                      <Input
                        type="number"
                        min="0"
                        value={line.unitPriceUgx}
                        onChange={(e) =>
                          setInvItems((prev) =>
                            prev.map((l) =>
                              l.id === line.id ? { ...l, unitPriceUgx: Math.max(0, Number(e.target.value) || 0) } : l,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="md:col-span-1 space-y-1">
                      <Label>Disc.</Label>
                      <Input
                        type="number"
                        min="0"
                        value={line.discountUgx}
                        onChange={(e) =>
                          setInvItems((prev) =>
                            prev.map((l) =>
                              l.id === line.id ? { ...l, discountUgx: Math.max(0, Number(e.target.value) || 0) } : l,
                            ),
                          )
                        }
                      />
                    </div>
                    <div className="md:col-span-1 flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        disabled={invItems.length <= 1}
                        aria-label="Remove line item"
                        onClick={() => setInvItems((prev) => prev.filter((l) => l.id !== line.id))}
                      >
                        <Trash2 className="h-4 w-4 text-ink-500" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid gap-4 border-t border-sage-200 pt-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="inv-disc">Order Discount (UGX)</Label>
                  <Input id="inv-disc" type="number" min="0" value={invDiscount} onChange={(e) => setInvDiscount(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="inv-method">Payment Method</Label>
                  <Select id="inv-method" value={invPayMethod} onChange={(e) => setInvPayMethod(e.target.value as PaymentMethodKey)}>
                    <option value="cash">Cash</option>
                    <option value="mtn_momo">MTN Mobile Money</option>
                    <option value="airtel_money">Airtel Money</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="card">Card</option>
                    <option value="credit">Credit (Unpaid)</option>
                  </Select>
                </div>
                {invPayMethod !== 'credit' && (
                  <>
                    <div className="space-y-1">
                      <Label htmlFor="inv-paid">Initial Payment (UGX)</Label>
                      <Input
                        id="inv-paid"
                        type="number"
                        min="0"
                        max={draftTotals.totalUgx}
                        placeholder={String(draftTotals.totalUgx)}
                        value={invInitialPaid}
                        onChange={(e) => setInvInitialPaid(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="inv-ref">Payment Reference</Label>
                      <Input
                        id="inv-ref"
                        placeholder={ELECTRONIC_METHODS.has(invPayMethod) ? 'Transaction / receipt ID' : 'Optional'}
                        value={invPayRef}
                        onChange={(e) => setInvPayRef(e.target.value)}
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2 items-end">
                <div className="space-y-1">
                  <Label htmlFor="inv-notes">Invoice Notes</Label>
                  <Textarea
                    id="inv-notes"
                    className="min-h-[68px]"
                    value={invNotes}
                    onChange={(e) => setInvNotes(e.target.value)}
                    placeholder="Payment terms, animal IDs, or farm visit notes…"
                  />
                </div>
                <div className="rounded-md bg-sage-50 p-4 text-xs space-y-1.5">
                  <div className="flex justify-between text-ink-600">
                    <span>Subtotal</span>
                    <span className="font-mono tabular-nums">{formatUgx(draftTotals.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-ink-600">
                    <span>Discount</span>
                    <span className="font-mono tabular-nums">-{formatUgx(draftTotals.orderDisc)}</span>
                  </div>
                  <div className="flex justify-between text-ink-600">
                    <span>Tax ({draftTotals.taxRate}%)</span>
                    <span className="font-mono tabular-nums">{formatUgx(draftTotals.taxUgx)}</span>
                  </div>
                  <div className="flex justify-between border-t border-sage-200 pt-1.5 text-sm font-bold text-ink-900">
                    <span>Total Due</span>
                    <span className="font-mono tabular-nums">{formatUgx(draftTotals.totalUgx)}</span>
                  </div>
                </div>
              </div>

              {invPayMethod !== 'credit' && ELECTRONIC_METHODS.has(invPayMethod) && (
                <div className="flex items-center gap-2 rounded-md border border-gold-300 bg-gold-50 px-3 py-2 text-xs text-ink-800">
                  <ShieldAlert className="h-4 w-4 text-gold-700 shrink-0" />
                  Electronic payments are recorded as <strong>unverified</strong> until manually confirmed in the Payments tab.
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowInvoiceForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={invBusy}>
                  {invBusy ? 'Issuing…' : 'Issue Invoice'}
                </Button>
              </div>
            </form>
          )}

          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Invoice</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Date · Due</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3 text-right">Outstanding</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-10 text-center text-ink-500">
                      {loading ? 'Loading invoices…' : 'No invoices found.'}
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => {
                    const isRev = inv.isReversed || inv.status === 'void';
                    return (
                      <tr key={inv.id} className={isRev ? 'bg-sage-50/60 text-ink-500' : 'hover:bg-sage-50/40'}>
                        <td className="px-4 py-3 font-mono font-medium text-ink-900">
                          {inv.invoiceNumber}
                          <div className="font-sans text-[11px] font-normal text-ink-500">
                            {PAYMENT_METHOD_LABELS[inv.paymentMethod] ?? inv.paymentMethod}
                            {inv.consultationId ? ` · Visit #${inv.consultationId}` : ''}
                            {inv.isOfflineSale ? ' · Offline' : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-ink-900">{inv.customerName || 'Walk-in client'}</div>
                          {inv.customerPhone && <div className="text-[11px] text-ink-500">{inv.customerPhone}</div>}
                        </td>
                        <td className="px-4 py-3 font-mono tabular-nums text-ink-600">
                          {inv.issueDate}
                          {inv.dueDate && <div className="text-[11px] text-ink-400">Due {inv.dueDate}</div>}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-medium tabular-nums text-ink-900">
                          {formatUgx(inv.totalUgx)}
                          {Number(inv.taxUgx) > 0 && (
                            <div className="text-[10px] font-normal text-ink-500">
                              Incl. {formatUgx(inv.taxUgx)} tax
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-forest-800">
                          {formatUgx(inv.amountPaidUgx)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-gold-700">
                          {formatUgx(inv.outstandingUgx)}
                        </td>
                        <td className="px-4 py-3 capitalize font-medium">
                          {inv.isReversed ? 'Reversed / Void' : inv.status}
                          {inv.reversalReason && (
                            <div className="text-[10px] font-normal text-ink-500 max-w-[160px] truncate">
                              {inv.reversalReason}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => setPrintInvoice(inv)}
                            >
                              <Printer className="h-3 w-3" aria-hidden="true" />
                              Print
                            </Button>
                            {canManage && !inv.isReversed && inv.status !== 'void' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[11px] text-red-700 hover:bg-red-50 hover:text-red-800"
                                onClick={() => {
                                  setReversalTarget({ kind: 'invoice', id: inv.id, label: inv.invoiceNumber });
                                  setReversalReason('');
                                }}
                              >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                Reverse
                              </Button>
                            )}
                          </div>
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

      {/* PAYMENTS TAB */}
      {tab === 'payments' && (
        <div className="space-y-6 print:hidden">
          {showPayForm && (canManage || canTransact) && (
            <form
              onSubmit={(e) => void handleRecordPayment(e)}
              className="rounded-lg border border-sage-200 bg-white p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-display text-lg font-semibold text-ink-900">Record Payment</h2>
                <button type="button" onClick={() => setShowPayForm(false)} aria-label="Close payment form">
                  <X className="h-4 w-4 text-ink-500" />
                </button>
              </div>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="pay-inv">Apply to Invoice (optional)</Label>
                  <Select
                    id="pay-inv"
                    value={payInvoiceId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setPayInvoiceId(id);
                      const inv = unpaidInvoices.find((i) => String(i.id) === id);
                      if (inv) {
                        setPayCustomerId(inv.customerId ? String(inv.customerId) : '');
                        setPayAmount(String(inv.outstandingUgx));
                      }
                    }}
                  >
                    <option value="">General / Unallocated</option>
                    {unpaidInvoices.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.invoiceNumber} · Bal {formatUgx(inv.outstandingUgx)}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pay-cust">Customer</Label>
                  <Select id="pay-cust" value={payCustomerId} onChange={(e) => setPayCustomerId(e.target.value)}>
                    <option value="">Walk-in / None</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pay-date">Payment Date</Label>
                  <Input id="pay-date" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} required />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pay-amt">Amount (UGX)</Label>
                  <Input id="pay-amt" type="number" min="1" required value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pay-method">Method</Label>
                  <Select id="pay-method" value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethodKey)}>
                    <option value="cash">Cash</option>
                    <option value="mtn_momo">MTN Mobile Money</option>
                    <option value="airtel_money">Airtel Money</option>
                    <option value="bank">Bank Transfer</option>
                    <option value="card">Card</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="pay-ref">Reference / Transaction ID</Label>
                  <Input id="pay-ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="e.g. MM-839204" />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="pay-notes">Notes</Label>
                <Input id="pay-notes" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Optional payment notes" />
              </div>

              {ELECTRONIC_METHODS.has(payMethod) && (
                <div className="flex items-center gap-2 rounded-md border border-gold-300 bg-gold-50 px-3 py-2 text-xs text-ink-800">
                  <ShieldAlert className="h-4 w-4 text-gold-700 shrink-0" />
                  Electronic payments ({PAYMENT_METHOD_LABELS[payMethod]}) always start as <strong>unverified</strong> and must be verified against statements by authorized staff.
                </div>
              )}

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setShowPayForm(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={payBusy}>
                  {payBusy ? 'Saving…' : !isOnline ? 'Queue Offline Payment' : 'Save Payment'}
                </Button>
              </div>
            </form>
          )}

          <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Payment #</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Invoice · Client</th>
                  <th className="px-4 py-3">Method · Ref</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3">Verification</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {filteredPayments.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-ink-500">
                      {loading ? 'Loading payments…' : 'No payments recorded yet.'}
                    </td>
                  </tr>
                ) : (
                  filteredPayments.map((p) => (
                    <tr key={p.id} className={p.isReversal ? 'bg-sage-50/60 text-ink-500' : 'hover:bg-sage-50/40'}>
                      <td className="px-4 py-3 font-mono font-medium text-ink-900">
                        {p.paymentNumber}
                        {p.isOffline && <div className="font-sans text-[10px] text-gold-700">Synced from offline</div>}
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-ink-600">{p.paymentDate}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink-900">{p.invoiceNumber || 'Unallocated'}</div>
                        <div className="text-[11px] text-ink-500">{p.customerName || 'Walk-in'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{PAYMENT_METHOD_LABELS[p.paymentMethod] ?? p.paymentMethod}</div>
                        <div className="font-mono text-[11px] text-ink-500">{p.reference || 'No ref'}</div>
                      </td>
                      <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${p.isReversal ? 'text-red-700' : 'text-ink-900'}`}>
                        {formatUgx(p.amountUgx)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold capitalize ${
                            p.verificationStatus === 'verified'
                              ? 'text-forest-800'
                              : p.verificationStatus === 'rejected'
                                ? 'text-red-700'
                                : 'text-gold-700'
                          }`}
                        >
                          {p.isReversal ? 'Reversal' : p.verificationStatus}
                        </span>
                        {p.verifiedByName && (
                          <div className="text-[10px] text-ink-500">{p.verifiedByName}</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            onClick={() => setPrintPayment(p)}
                          >
                            <Printer className="h-3 w-3" aria-hidden="true" />
                            Receipt
                          </Button>
                          {canManage && !p.isReversal && (
                            <>
                              {p.verificationStatus === 'unverified' && (
                                <>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-7 px-2 text-[11px] text-forest-800"
                                    onClick={() => void handleVerifyPayment(p.id, 'verified')}
                                  >
                                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                    Verify
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    className="h-7 px-2 text-[11px] text-red-700"
                                    onClick={() => void handleVerifyPayment(p.id, 'rejected')}
                                  >
                                    <XCircle className="h-3 w-3" aria-hidden="true" />
                                    Reject
                                  </Button>
                                </>
                              )}
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[11px] text-red-700 hover:bg-red-50"
                                onClick={() => {
                                  setReversalTarget({ kind: 'payment', id: p.id, label: p.paymentNumber });
                                  setReversalReason('');
                                }}
                              >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                Reverse
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* CASH REGISTERS TAB */}
      {tab === 'registers' && (
        <CashRegistersManager isOnline={isOnline} canManage={canManage} canTransact={canTransact} />
      )}

      {/* Reversal Modal */}
      {reversalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 print:hidden">
          <form
            onSubmit={(e) => void handleSubmitReversal(e)}
            className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-lg font-bold text-ink-900">
                  Reverse {reversalTarget.kind === 'invoice' ? 'Invoice' : 'Payment'}
                </h2>
                <p className="mt-1 text-xs text-ink-600">
                  Creates an auditable reversal entry for <strong>{reversalTarget.label}</strong>. Financial records are never silently deleted.
                </p>
              </div>
              <button type="button" onClick={() => setReversalTarget(null)} aria-label="Close">
                <X className="h-4 w-4 text-ink-500" />
              </button>
            </div>
            <div className="space-y-1">
              <Label htmlFor="rev-reason">Reason for Reversal</Label>
              <Textarea
                id="rev-reason"
                required
                minLength={4}
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                placeholder="Explain why this entry is being reversed (required for audit trail)…"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReversalTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={revBusy}>
                {revBusy ? 'Posting Reversal…' : 'Post Reversal'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Branded Printable Invoice / Receipt Modal */}
      {printInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 overflow-y-auto print:static print:bg-white print:p-0">
          <div className="w-full max-w-2xl rounded-lg border border-sage-200 bg-white p-8 shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
            <div className="flex items-center justify-between border-b border-sage-200 pb-4 mb-6 print:hidden">
              <span className="text-xs font-semibold text-ink-600">Branded Invoice Preview</span>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Print / Save PDF
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setPrintInvoice(null)}>
                  Close
                </Button>
              </div>
            </div>

            {/* Branded Clinic Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-sage-200 pb-5">
              <div className="flex items-start gap-3">
                <img
                  src="/icon.svg"
                  alt={BUSINESS.name}
                  className="h-12 w-12 rounded-md border border-sage-200 object-contain p-1"
                />
                <div>
                  <h2 className="font-display text-xl font-bold text-forest-900">{BUSINESS.name}</h2>
                  <p className="text-xs text-ink-600">{BUSINESS.location}</p>
                  <p className="text-xs text-ink-600 font-mono">
                    {BUSINESS.phones[0].display} · {BUSINESS.phones[1].display}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-500">
                  {printInvoice.isReversed ? 'Credit Note / Void' : 'Official Invoice'}
                </p>
                <p className="font-mono text-lg font-bold text-ink-900">{printInvoice.invoiceNumber}</p>
                <p className="text-xs text-ink-600 font-mono">Issued: {printInvoice.issueDate}</p>
                {printInvoice.dueDate && (
                  <p className="text-xs text-ink-600 font-mono">Due: {printInvoice.dueDate}</p>
                )}
              </div>
            </div>

            {/* Customer Block */}
            <div className="grid gap-4 py-5 sm:grid-cols-2 border-b border-sage-100 text-xs">
              <div>
                <p className="font-semibold uppercase tracking-wider text-[10px] text-ink-400">Bill To</p>
                <p className="mt-1 text-sm font-semibold text-ink-900">
                  {printInvoice.customerName || 'Walk-in Customer'}
                </p>
                {printInvoice.customerPhone && <p className="text-ink-600 font-mono">{printInvoice.customerPhone}</p>}
              </div>
              <div className="sm:text-right">
                <p className="font-semibold uppercase tracking-wider text-[10px] text-ink-400">Payment Status</p>
                <p className="mt-1 text-sm font-bold uppercase text-forest-900">
                  {printInvoice.isReversed ? 'REVERSED / VOID' : printInvoice.status}
                </p>
                <p className="text-ink-600">
                  Method: {PAYMENT_METHOD_LABELS[printInvoice.paymentMethod] ?? printInvoice.paymentMethod}
                </p>
              </div>
            </div>

            {/* Line Items Table */}
            <table className="mt-5 w-full text-left text-xs">
              <thead className="border-b border-sage-200 text-ink-600">
                <tr>
                  <th className="py-2 pr-2">Description</th>
                  <th className="py-2 px-2">Category</th>
                  <th className="py-2 px-2 text-right">Qty</th>
                  <th className="py-2 px-2 text-right">Unit Price</th>
                  <th className="py-2 px-2 text-right">Discount</th>
                  <th className="py-2 pl-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {(printInvoice.items ?? []).map((item) => {
                  const streamKey = (item as unknown as { revenueStream?: string }).revenueStream ?? 'shop_sales';
                  return (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-2 font-medium text-ink-900">{item.description}</td>
                      <td className="py-2.5 px-2 text-ink-600">{REVENUE_LABEL_MAP.get(streamKey) ?? streamKey}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{item.quantity}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{formatUgx(item.unitPriceUgx)}</td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums">{formatUgx(item.discountUgx)}</td>
                      <td className="py-2.5 pl-2 text-right font-mono font-medium tabular-nums">
                        {formatUgx(item.lineTotalUgx)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Totals */}
            <div className="mt-6 flex justify-end">
              <div className="w-full max-w-xs space-y-1.5 text-xs border-t border-sage-200 pt-3">
                <div className="flex justify-between text-ink-600">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">{formatUgx(printInvoice.subtotalUgx)}</span>
                </div>
                <div className="flex justify-between text-ink-600">
                  <span>Discounts</span>
                  <span className="font-mono tabular-nums">-{formatUgx(printInvoice.discountUgx)}</span>
                </div>
                <div className="flex justify-between text-ink-600">
                  <span>Tax ({printInvoice.taxRatePct ?? 0}%)</span>
                  <span className="font-mono tabular-nums">{formatUgx(printInvoice.taxUgx ?? 0)}</span>
                </div>
                <div className="flex justify-between border-t border-sage-200 pt-2 text-sm font-bold text-ink-900">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">{formatUgx(printInvoice.totalUgx)}</span>
                </div>
                <div className="flex justify-between text-forest-800 font-medium">
                  <span>Paid Amount</span>
                  <span className="font-mono tabular-nums">{formatUgx(printInvoice.amountPaidUgx)}</span>
                </div>
                <div className="flex justify-between text-gold-700 font-semibold">
                  <span>Outstanding Balance</span>
                  <span className="font-mono tabular-nums">{formatUgx(printInvoice.outstandingUgx)}</span>
                </div>
              </div>
            </div>

            {printInvoice.notes && (
              <p className="mt-6 border-t border-sage-100 pt-4 text-xs text-ink-600">
                <strong>Notes:</strong> {printInvoice.notes}
              </p>
            )}
            <p className="mt-6 text-center text-[11px] text-ink-500">
              Thank you for trusting {BUSINESS.name} — Compassionate Veterinary Care, {BUSINESS.cityRegion}.
            </p>
          </div>
        </div>
      )}

      {/* Printable Payment Receipt Modal */}
      {printPayment && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 overflow-y-auto print:static print:bg-white print:p-0">
          <div className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl print:max-w-none print:rounded-none print:border-0 print:shadow-none">
            <div className="flex items-center justify-between border-b border-sage-200 pb-3 print:hidden">
              <span className="text-xs font-semibold text-ink-600">Payment Receipt Preview</span>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Print
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setPrintPayment(null)}>
                  Close
                </Button>
              </div>
            </div>
            <div className="text-center border-b border-sage-200 pb-3">
              <h2 className="font-display text-lg font-bold text-forest-900">{BUSINESS.name}</h2>
              <p className="text-[11px] text-ink-600">{BUSINESS.location}</p>
              <p className="text-[11px] font-mono text-ink-600">
                {BUSINESS.phones[0].display} · {BUSINESS.phones[1].display}
              </p>
              <p
                className={`mt-2 text-xs font-bold uppercase tracking-wider ${
                  printPayment.isReversal
                    ? 'text-red-700'
                    : printPayment.verificationStatus === 'verified'
                      ? 'text-forest-900'
                      : 'text-gold-800'
                }`}
              >
                {printPayment.isReversal
                  ? 'Payment Reversal Note'
                  : printPayment.verificationStatus === 'verified'
                    ? 'Official Payment Receipt'
                    : printPayment.verificationStatus === 'rejected'
                      ? 'Rejected Payment Record'
                      : 'Pending Verification — Not Yet Official Receipt'}
              </p>
            </div>
            <div className="space-y-1.5 text-xs text-ink-700">
              <div className="flex justify-between"><span>Receipt #</span><span className="font-mono font-semibold">{printPayment.paymentNumber}</span></div>
              <div className="flex justify-between"><span>Date</span><span className="font-mono">{printPayment.paymentDate}</span></div>
              <div className="flex justify-between"><span>Invoice</span><span className="font-mono">{printPayment.invoiceNumber || 'Unallocated'}</span></div>
              <div className="flex justify-between"><span>Customer</span><span className="font-medium text-ink-900">{printPayment.customerName || 'Walk-in'}</span></div>
              <div className="flex justify-between"><span>Method</span><span>{PAYMENT_METHOD_LABELS[printPayment.paymentMethod] ?? printPayment.paymentMethod}</span></div>
              {printPayment.reference && (
                <div className="flex justify-between"><span>Reference</span><span className="font-mono">{printPayment.reference}</span></div>
              )}
              <div className="flex justify-between"><span>Recorded By</span><span>{printPayment.recordedByName || 'Staff'}</span></div>
              {printPayment.verifiedByName && (
                <div className="flex justify-between"><span>Verified By</span><span>{printPayment.verifiedByName}</span></div>
              )}
              <div className="flex justify-between border-t border-sage-200 pt-2.5 text-sm font-bold text-forest-900">
                <span>Amount</span>
                <span className="font-mono tabular-nums">{formatUgx(printPayment.amountUgx)}</span>
              </div>
            </div>
            {printPayment.notes && (
              <p className="border-t border-sage-100 pt-2 text-[11px] text-ink-600">{printPayment.notes}</p>
            )}
            <p className="text-center text-[11px] text-ink-500">
              Thank you for trusting {BUSINESS.name}.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
