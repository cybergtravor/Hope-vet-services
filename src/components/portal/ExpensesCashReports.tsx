/**
 * @fileoverview Financial Expenses, Cash Registers & Reports views:
 * - `FinanceExpensesManager`: Operating expenses with reversal-only corrections and offline queueing.
 * - `CashRegistersManager`: Cashier shift opening, cash in/out movements, closing variance & reconciliation.
 * - `FinancialReportsView`: P&L, cash flow, revenue streams, customer receivables & supplier payables.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  FolderPlus,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  WifiOff,
  X,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId, formatUgx } from '@/src/lib/utils.ts';
import type {
  CashRegisterRow,
  ExpenseCategoryRow,
  FinanceExpenseRow,
  FinancialReportsBundle,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';

function todayIso(): string {
  return clinicToday();
}

function monthStartIso(): string {
  return `${todayIso().slice(0, 7)}-01`;
}

const ELECTRONIC_METHODS = new Set(['mtn_momo', 'airtel_money', 'bank', 'card']);

const METHOD_LABELS: Record<string, string> = {
  cash: 'Cash',
  mtn_momo: 'MTN Mobile Money',
  airtel_money: 'Airtel Money',
  bank: 'Bank Transfer',
  card: 'Card',
  credit: 'Credit',
};

// ============================================================
// 1. EXPENSE MANAGEMENT (9 Built-in + Custom, Reversal-Only)
// ============================================================
export function FinanceExpensesManager({
  isOnline,
  canManage,
}: {
  isOnline: boolean;
  canManage: boolean;
}) {
  const [expenses, setExpenses] = useState<FinanceExpenseRow[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [catFilter, setCatFilter] = useState('all');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [showCatForm, setShowCatForm] = useState(false);

  // Record Expense Form
  const [showForm, setShowForm] = useState(false);
  const [expDate, setExpDate] = useState(todayIso());
  const [expCategory, setExpCategory] = useState('General expenses');
  const [expPayee, setExpPayee] = useState('');
  const [expDesc, setExpDesc] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expMethod, setExpMethod] = useState<'cash' | 'mtn_momo' | 'airtel_money' | 'bank' | 'card' | 'credit'>('cash');
  const [expRef, setExpRef] = useState('');
  const [busy, setBusy] = useState(false);

  // Reversal Modal
  const [revTarget, setRevTarget] = useState<FinanceExpenseRow | null>(null);
  const [revReason, setRevReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      try {
        const cached = await offlineDb.expenses.toArray();
        setExpenses(
          cached
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map((r, idx) => {
              const d = r.data as Record<string, unknown>;
              return {
                ...(d as Record<string, unknown>),
                id: r.serverId ?? -(idx + 1),
                expenseDate: String(d['expenseDate'] ?? r.updatedAt.slice(0, 10)),
                category: String(d['category'] ?? 'Supplies'),
                description: String(d['description'] ?? ''),
                amountUgx: String(d['amountUgx'] ?? '0'),
                paymentMethod: String(d['paymentMethod'] ?? 'cash'),
                verificationStatus: String(d['verificationStatus'] ?? 'verified'),
                recordedByName: r.syncState !== 'synced' ? 'Queued offline' : String(d['recordedByName'] ?? 'Staff'),
              } as unknown as FinanceExpenseRow;
            }),
        );
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const [expRes, catRes] = await Promise.all([
        authFetch('/api/finance/expenses'),
        authFetch('/api/finance/expense-categories'),
      ]);
      if (expRes.ok) {
        const d = (await expRes.json()) as { expenses: FinanceExpenseRow[] };
        setExpenses(d.expenses ?? []);
      }
      if (catRes.ok) {
        const d = (await catRes.json()) as { categories: ExpenseCategoryRow[] };
        setCategories(d.categories ?? []);
        if ((d.categories ?? []).length > 0 && !d.categories.some((c) => c.name === expCategory)) {
          setExpCategory(d.categories[0].name);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load expenses.');
    } finally {
      setLoading(false);
    }
  }, [isOnline, expCategory]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const filtered = useMemo(
    () => (catFilter === 'all' ? expenses : expenses.filter((e) => e.category === catFilter)),
    [expenses, catFilter],
  );

  const totalNetUgx = useMemo(
    () => filtered.reduce((s, e) => s + (Number(e.amountUgx) || 0), 0),
    [filtered],
  );

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/finance/expense-categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCategoryName.trim() }),
      });
      const data = (await res.json()) as { category?: ExpenseCategoryRow; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to add category.');
      setNotice(`Added expense category "${data.category?.name}".`);
      setNewCategoryName('');
      setShowCatForm(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    }
  };

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const amt = Number(expAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid amount greater than zero.');
      return;
    }
    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      expenseDate: expDate || todayIso(),
      category: expCategory,
      payee: expPayee.trim() || null,
      description: expDesc.trim(),
      amountUgx: amt,
      paymentMethod: expMethod,
      paymentReference: expRef.trim() || null,
      isOffline: !isOnline,
    };

    setBusy(true);
    try {
      if (!isOnline) {
        await queueOfflineMutation('expenses', 'create', payload, clientMutationId);
        setNotice(
          ELECTRONIC_METHODS.has(expMethod)
            ? 'Expense queued offline. Electronic payment will sync as UNVERIFIED.'
            : 'Expense saved locally and queued for sync.',
        );
      } else {
        const res = await authFetch('/api/finance/expenses', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as { expense?: FinanceExpenseRow; error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Unable to record expense.');
        setNotice(`Expense ${data.expense?.referenceNumber ?? ''} recorded.`);
        await load();
      }
      setShowForm(false);
      setExpPayee('');
      setExpDesc('');
      setExpAmount('');
      setExpRef('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save expense.');
    } finally {
      setBusy(false);
    }
  };

  const handleReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revTarget || revReason.trim().length < 4) {
      setError('Provide a reversal reason of at least 4 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/finance/expenses/${revTarget.id}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: revReason.trim() }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to reverse expense.');
      setNotice(`Auditable reversal posted for ${revTarget.referenceNumber ?? `#${revTarget.id}`}.`);
      setRevTarget(null);
      setRevReason('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reversal failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyExpense = async (id: number, status: 'verified' | 'rejected') => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/finance/expenses/${id}/verify`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to update expense verification.');
      setNotice(`Expense marked as ${status}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Expense verification failed.');
    }
  };

  const fallbackCategories = [
    'Rent',
    'Salaries',
    'Transport',
    'Fuel',
    'Utilities',
    'Medicine purchases',
    'Veterinary equipment',
    'Maintenance',
    'General expenses',
  ];
  const categoryOptions = categories.length > 0 ? categories.map((c) => c.name) : fallbackCategories;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Expense Management
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Track operating costs across 9 standard and custom categories with reversal-only auditing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={!isOnline || loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
          {canManage && isOnline && (
            <Button type="button" variant="outline" size="sm" onClick={() => setShowCatForm((v) => !v)}>
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Custom Category
            </Button>
          )}
          {canManage && (
            <Button type="button" size="sm" onClick={() => setShowForm((v) => !v)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Record Expense
            </Button>
          )}
        </div>
      </div>

      {!isOnline && (
        <div className="flex items-center gap-2 rounded-md border border-gold-300 bg-gold-50 px-4 py-3 text-xs text-ink-800">
          <WifiOff className="h-4 w-4 text-gold-700 shrink-0" />
          Offline mode: new expenses are queued locally with unique mutation IDs. Electronic expenses remain unverified until confirmed.
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900" role="status">
          {notice}
        </div>
      )}

      {showCatForm && canManage && (
        <form onSubmit={(e) => void handleAddCategory(e)} className="flex flex-wrap items-end gap-3 rounded-lg border border-sage-200 bg-white p-4">
          <div className="space-y-1 flex-1 min-w-[200px]">
            <Label htmlFor="new-exp-cat">New Custom Expense Category</Label>
            <Input
              id="new-exp-cat"
              required
              minLength={2}
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="e.g. Cold-chain ice packs"
            />
          </div>
          <Button type="submit" size="sm">Create Category</Button>
          <Button type="button" variant="outline" size="sm" onClick={() => setShowCatForm(false)}>Cancel</Button>
        </form>
      )}

      {showForm && canManage && (
        <form onSubmit={(e) => void handleCreateExpense(e)} className="rounded-lg border border-sage-200 bg-white p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-ink-900">Record Operating Expense</h2>
            <button type="button" onClick={() => setShowForm(false)} aria-label="Close"><X className="h-4 w-4 text-ink-500" /></button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="exp-date">Date</Label>
              <Input id="exp-date" type="date" required value={expDate} onChange={(e) => setExpDate(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="exp-cat">Category</Label>
              <Select id="exp-cat" value={expCategory} onChange={(e) => setExpCategory(e.target.value)}>
                {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="exp-payee">Payee / Vendor</Label>
              <Input id="exp-payee" value={expPayee} onChange={(e) => setExpPayee(e.target.value)} placeholder="Optional" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="exp-amt">Amount (UGX)</Label>
              <Input id="exp-amt" type="number" min="1" required value={expAmount} onChange={(e) => setExpAmount(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="exp-method">Payment Method</Label>
              <Select id="exp-method" value={expMethod} onChange={(e) => setExpMethod(e.target.value as typeof expMethod)}>
                <option value="cash">Cash</option>
                <option value="mtn_momo">MTN Mobile Money</option>
                <option value="airtel_money">Airtel Money</option>
                <option value="bank">Bank Transfer</option>
                <option value="card">Card</option>
                <option value="credit">Credit</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="exp-ref">Payment Reference</Label>
              <Input id="exp-ref" value={expRef} onChange={(e) => setExpRef(e.target.value)} placeholder="Receipt or Tx ID" />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="exp-desc">Description</Label>
            <Input id="exp-desc" required minLength={2} value={expDesc} onChange={(e) => setExpDesc(e.target.value)} placeholder="What was this expense for?" />
          </div>
          {!isOnline && ELECTRONIC_METHODS.has(expMethod) && (
            <div className="flex items-center gap-2 rounded-md border border-gold-300 bg-gold-50 px-3 py-2 text-xs text-ink-800">
              <ShieldAlert className="h-4 w-4 text-gold-700 shrink-0" />
              This offline electronic expense will sync as unverified.
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy ? 'Saving…' : !isOnline ? 'Queue Offline Expense' : 'Save Expense'}</Button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sage-200 bg-white px-5 py-3.5">
        <div className="flex items-center gap-3">
          <Label htmlFor="exp-filter" className="text-xs text-ink-500">Filter category</Label>
          <Select id="exp-filter" value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className="h-8 w-52 text-xs">
            <option value="all">All categories</option>
            {categoryOptions.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        </div>
        <div className="text-xs text-ink-600">
          Net Total:{' '}
          <span className="font-mono text-sm font-bold text-ink-900 tabular-nums">{formatUgx(totalNetUgx)}</span>
        </div>
      </div>

      <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-4 py-3">Ref · Date</th>
              <th className="px-4 py-3">Category</th>
              <th className="px-4 py-3">Description · Payee</th>
              <th className="px-4 py-3">Method · Status</th>
              <th className="px-4 py-3 text-right">Amount</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-ink-500">
                  {loading ? 'Loading expenses…' : 'No expenses recorded for this view.'}
                </td>
              </tr>
            ) : (
              filtered.map((exp) => (
                <tr key={exp.id} className={exp.isReversal ? 'bg-sage-50/60 text-ink-500' : 'hover:bg-sage-50/40'}>
                  <td className="px-4 py-3 font-mono text-ink-900">
                    {exp.referenceNumber || `EXP-${exp.id}`}
                    <div className="text-[11px] text-ink-500">{exp.expenseDate}</div>
                  </td>
                  <td className="px-4 py-3 font-medium text-ink-900">{exp.category}</td>
                  <td className="px-4 py-3">
                    <div className="text-ink-900">{exp.description}</div>
                    <div className="text-[11px] text-ink-500">
                      {exp.payee || '—'} · {exp.recordedByName || 'Staff'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div>{METHOD_LABELS[exp.paymentMethod] ?? exp.paymentMethod}</div>
                    <div className={`text-[11px] capitalize ${exp.verificationStatus === 'unverified' ? 'text-gold-700 font-semibold' : 'text-forest-800'}`}>
                      {exp.isReversal ? 'Reversal' : exp.verificationStatus}
                    </div>
                  </td>
                  <td className={`px-4 py-3 text-right font-mono font-semibold tabular-nums ${exp.isReversal ? 'text-red-700' : 'text-ink-900'}`}>
                    {formatUgx(exp.amountUgx)}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1">
                    {canManage && !exp.isReversal && isOnline && exp.verificationStatus === 'unverified' && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-[11px] text-forest-800"
                          onClick={() => void handleVerifyExpense(exp.id, 'verified')}
                        >
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          Verify
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-[11px] text-red-700"
                          onClick={() => void handleVerifyExpense(exp.id, 'rejected')}
                        >
                          Reject
                        </Button>
                      </>
                    )}
                    {canManage && !exp.isReversal && isOnline && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-[11px] text-red-700 hover:bg-red-50"
                        onClick={() => {
                          setRevTarget(exp);
                          setRevReason('');
                        }}
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        Reverse
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {revTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void handleReverse(e)} className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-ink-900">Reverse Expense</h2>
            <p className="text-xs text-ink-600">
              Post a negative reversal entry for <strong>{revTarget.referenceNumber || `#${revTarget.id}`}</strong> ({formatUgx(revTarget.amountUgx)}). No entries are ever deleted.
            </p>
            <div className="space-y-1">
              <Label htmlFor="exp-rev-reason">Reversal Reason</Label>
              <Textarea id="exp-rev-reason" required minLength={4} value={revReason} onChange={(e) => setRevReason(e.target.value)} placeholder="State the reason for audit history…" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setRevTarget(null)}>Cancel</Button>
              <Button type="submit" variant="destructive" disabled={busy}>{busy ? 'Posting…' : 'Post Reversal'}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 2. CASH REGISTERS, MOVEMENTS & RECONCILIATION
// ============================================================
export function CashRegistersManager({
  isOnline,
  canManage,
  canTransact,
}: {
  isOnline: boolean;
  canManage: boolean;
  canTransact: boolean;
}) {
  const [registers, setRegisters] = useState<CashRegisterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Open Register
  const [openName, setOpenName] = useState('Main Front Desk Register');
  const [openBalance, setOpenBalance] = useState('0');
  const [showOpen, setShowOpen] = useState(false);

  // Movement
  const [moveRegId, setMoveRegId] = useState<number | null>(null);
  const [moveType, setMoveType] = useState<'cash_in' | 'cash_out' | 'float_in' | 'bank_drop' | 'expense' | 'refund' | 'adjustment'>('cash_in');
  const [moveDir, setMoveDir] = useState<'in' | 'out'>('in');
  const [moveAmt, setMoveAmt] = useState('');
  const [moveRef, setMoveRef] = useState('');
  const [moveReason, setMoveReason] = useState('');

  // Close Register
  const [closeReg, setCloseReg] = useState<CashRegisterRow | null>(null);
  const [actualClosing, setActualClosing] = useState('');
  const [varianceNote, setVarianceNote] = useState('');

  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      try {
        const cached = await offlineDb.cashMovements.toArray();
        if (cached.length > 0) {
          const totalIn = cached
            .filter((m) => String((m.data as Record<string, unknown>)['movementType']) === 'cash_in')
            .reduce((s, m) => s + Number((m.data as Record<string, unknown>)['amountUgx'] ?? 0), 0);
          const totalOut = cached
            .filter((m) => String((m.data as Record<string, unknown>)['movementType']) === 'cash_out')
            .reduce((s, m) => s + Number((m.data as Record<string, unknown>)['amountUgx'] ?? 0), 0);
          setRegisters([
            {
              id: -1,
              registerDate: clinicToday(),
              openedByName: 'Local Offline View',
              status: 'open',
              openingFloatUgx: '0',
              expectedClosingUgx: String(totalIn - totalOut),
              actualClosingUgx: null,
              varianceUgx: null,
              cashSalesUgx: '0',
              cashExpensesUgx: String(totalOut),
              cashInUgx: String(totalIn),
              cashOutUgx: String(totalOut),
              movements: cached.map((m, i) => {
                const d = m.data as Record<string, unknown>;
                return {
                  id: m.serverId ?? -(i + 1),
                  movementType: String(d['movementType'] ?? 'cash_in'),
                  amountUgx: String(d['amountUgx'] ?? '0'),
                  reason: String(d['reason'] ?? 'Offline movement'),
                  recordedByName: m.syncState !== 'synced' ? 'Queued offline' : 'Staff',
                  createdAt: m.updatedAt,
                };
              }),
            } as unknown as CashRegisterRow,
          ]);
          setExpandedId(-1);
        } else {
          setRegisters([]);
        }
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const res = await authFetch('/api/finance/cash-registers');
      if (res.ok) {
        const d = (await res.json()) as { registers: CashRegisterRow[] };
        setRegisters(d.registers ?? []);
        const openReg = (d.registers ?? []).find((r) => r.status === 'open');
        if (openReg && expandedId === null) setExpandedId(openReg.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load cash registers.');
    } finally {
      setLoading(false);
    }
  }, [isOnline, expandedId]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const handleOpen = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/finance/cash-registers/open', {
        method: 'POST',
        body: JSON.stringify({
          registerName: openName.trim() || 'Main Front Desk Register',
          openingBalanceUgx: Math.max(0, Number(openBalance) || 0),
        }),
      });
      const data = (await res.json()) as { register?: CashRegisterRow; error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to open register.');
      setNotice(`Opened register session ${data.register?.sessionCode}.`);
      setShowOpen(false);
      setOpenBalance('0');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open register.');
    } finally {
      setBusy(false);
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!moveRegId) return;
    const amt = Number(moveAmt);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Amount must be greater than zero.');
      return;
    }
    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      registerId: moveRegId,
      movementType: moveType,
      direction: moveDir,
      amountUgx: amt,
      reference: moveRef.trim() || null,
      reason: moveReason.trim(),
    };
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (!isOnline) {
        await queueOfflineMutation('cash_movements', 'create', payload, clientMutationId);
        setNotice('Cash movement queued offline and will sync when connectivity returns.');
      } else {
        const res = await authFetch(`/api/finance/cash-registers/${moveRegId}/movement`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error ?? 'Unable to post movement.');
        setNotice('Cash movement posted.');
        await load();
      }
      setMoveRegId(null);
      setMoveAmt('');
      setMoveRef('');
      setMoveReason('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to post movement.');
    } finally {
      setBusy(false);
    }
  };

  const closeVariance = closeReg
    ? (Number(actualClosing) || 0) - (Number(closeReg.expectedClosingUgx) || 0)
    : 0;

  const handleClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closeReg) return;
    if (closeVariance !== 0 && varianceNote.trim().length < 3) {
      setError('Variance detected. Enter an explanation note before closing.');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/finance/cash-registers/${closeReg.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          actualClosingUgx: Math.max(0, Number(actualClosing) || 0),
          varianceNote: varianceNote.trim() || null,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to close register.');
      setNotice(`Closed register ${closeReg.sessionCode}.`);
      setCloseReg(null);
      setActualClosing('');
      setVarianceNote('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close register.');
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async (id: number) => {
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/finance/cash-registers/${id}/reconcile`, { method: 'PATCH' });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to reconcile register.');
      setNotice('Cash register session reconciled.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reconciliation failed.');
    }
  };

  const canOperate = canManage || canTransact;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-600">
          Open cashier sessions, record cash in/out movements, close with variance tracking, and reconcile.
        </p>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={!isOnline || loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
          {canOperate && isOnline && (
            <Button type="button" size="sm" onClick={() => setShowOpen((v) => !v)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Open Register
            </Button>
          )}
        </div>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && <div className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{notice}</div>}

      {showOpen && canOperate && (
        <form onSubmit={(e) => void handleOpen(e)} className="grid gap-4 rounded-lg border border-sage-200 bg-white p-5 sm:grid-cols-3 items-end">
          <div className="space-y-1">
            <Label htmlFor="reg-name">Register Name</Label>
            <Input id="reg-name" required value={openName} onChange={(e) => setOpenName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="reg-open-bal">Opening Balance (UGX)</Label>
            <Input id="reg-open-bal" type="number" min="0" required value={openBalance} onChange={(e) => setOpenBalance(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>Open Session</Button>
            <Button type="button" variant="outline" onClick={() => setShowOpen(false)}>Cancel</Button>
          </div>
        </form>
      )}

      {registers.length === 0 ? (
        <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-xs text-ink-500">
          {loading ? 'Loading cash registers…' : 'No cash register sessions opened yet.'}
        </div>
      ) : (
        <div className="space-y-4">
          {registers.map((reg) => {
            const isExpanded = expandedId === reg.id;
            const variance = reg.varianceUgx !== null ? Number(reg.varianceUgx) : null;
            return (
              <div key={reg.id} className="rounded-lg border border-sage-200 bg-white overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-4 p-5">
                  <div>
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : reg.id)}
                      className="text-left"
                    >
                      <p className="font-display text-sm font-bold text-ink-900">
                        {reg.registerName}{' '}
                        <span className="font-mono text-xs font-normal text-ink-500">· {reg.sessionCode}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-ink-500">
                        {reg.cashierName} · Opened {new Date(reg.openedAt).toLocaleString()} ·{' '}
                        <span className={`font-semibold capitalize ${reg.status === 'open' ? 'text-forest-800' : reg.status === 'reconciled' ? 'text-ink-900' : 'text-gold-700'}`}>
                          {reg.status}
                        </span>
                      </p>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-xs">
                    <div>
                      <span className="block text-[10px] uppercase text-ink-400">Opening</span>
                      <span className="font-mono font-medium tabular-nums">{formatUgx(reg.openingBalanceUgx)}</span>
                    </div>
                    <div>
                      <span className="block text-[10px] uppercase text-ink-400">Expected Close</span>
                      <span className="font-mono font-semibold tabular-nums text-forest-800">{formatUgx(reg.expectedClosingUgx)}</span>
                    </div>
                    {reg.actualClosingUgx !== null && (
                      <div>
                        <span className="block text-[10px] uppercase text-ink-400">Actual / Variance</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {formatUgx(reg.actualClosingUgx)}{' '}
                          <span className={variance === 0 ? 'text-forest-800' : 'text-red-700'}>
                            ({variance && variance > 0 ? '+' : ''}{formatUgx(variance ?? 0)})
                          </span>
                        </span>
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      {canOperate && reg.status === 'open' && (
                        <>
                          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => setMoveRegId(reg.id)}>
                            Cash Movement
                          </Button>
                          {isOnline && (
                            <Button
                              type="button"
                              size="sm"
                              className="h-8 text-xs"
                              onClick={() => {
                                setCloseReg(reg);
                                setActualClosing(String(reg.expectedClosingUgx));
                                setVarianceNote('');
                              }}
                            >
                              <Lock className="h-3 w-3" aria-hidden="true" />
                              Close
                            </Button>
                          )}
                        </>
                      )}
                      {canManage && reg.status === 'closed' && isOnline && (
                        <Button type="button" size="sm" className="h-8 text-xs" onClick={() => void handleReconcile(reg.id)}>
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          Reconcile
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {reg.varianceNote && (
                  <div className="border-t border-sage-100 bg-gold-50/60 px-5 py-2 text-xs text-ink-700">
                    <strong>Variance Note:</strong> {reg.varianceNote}
                  </div>
                )}

                {isExpanded && (
                  <div className="border-t border-sage-200 bg-sage-50/30 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-sage-200 text-ink-500">
                        <tr>
                          <th className="px-5 py-2.5">Type</th>
                          <th className="px-4 py-2.5">Reason · Ref</th>
                          <th className="px-4 py-2.5">Recorded By</th>
                          <th className="px-5 py-2.5 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-sage-100">
                        {(reg.movements ?? []).map((m) => (
                          <tr key={m.id}>
                            <td className="px-5 py-2.5 capitalize font-medium text-ink-800">
                              <span className="inline-flex items-center gap-1">
                                {m.direction === 'in' ? (
                                  <ArrowDownLeft className="h-3 w-3 text-forest-700" />
                                ) : (
                                  <ArrowUpRight className="h-3 w-3 text-red-700" />
                                )}
                                {m.movementType.replace(/_/g, ' ')}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-ink-700">
                              {m.reason} {m.reference && <span className="font-mono text-ink-400">· {m.reference}</span>}
                            </td>
                            <td className="px-4 py-2.5 text-ink-500">{m.recordedByName ?? 'Staff'}</td>
                            <td className={`px-5 py-2.5 text-right font-mono font-medium tabular-nums ${m.direction === 'in' ? 'text-forest-800' : 'text-red-700'}`}>
                              {m.direction === 'in' ? '+' : '-'}{formatUgx(m.amountUgx)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Movement Modal */}
      {moveRegId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void handleMovement(e)} className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-ink-900">Post Cash Movement</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="mv-type">Movement Type</Label>
                <Select
                  id="mv-type"
                  value={moveType}
                  onChange={(e) => {
                    const t = e.target.value as typeof moveType;
                    setMoveType(t);
                    setMoveDir(['cash_in', 'float_in'].includes(t) ? 'in' : 'out');
                  }}
                >
                  <option value="cash_in">Cash In</option>
                  <option value="float_in">Float In</option>
                  <option value="cash_out">Cash Out</option>
                  <option value="bank_drop">Bank Drop</option>
                  <option value="expense">Petty Expense</option>
                  <option value="refund">Customer Refund</option>
                  <option value="adjustment">Adjustment</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="mv-dir">Direction</Label>
                <Select id="mv-dir" value={moveDir} onChange={(e) => setMoveDir(e.target.value as 'in' | 'out')}>
                  <option value="in">In (+)</option>
                  <option value="out">Out (-)</option>
                </Select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="mv-amt">Amount (UGX)</Label>
                <Input id="mv-amt" type="number" min="1" required value={moveAmt} onChange={(e) => setMoveAmt(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="mv-ref">Reference</Label>
                <Input id="mv-ref" value={moveRef} onChange={(e) => setMoveRef(e.target.value)} placeholder="Optional" />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="mv-reason">Reason</Label>
              <Input id="mv-reason" required minLength={2} value={moveReason} onChange={(e) => setMoveReason(e.target.value)} placeholder="e.g. Afternoon bank drop" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setMoveRegId(null)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Posting…' : !isOnline ? 'Queue Offline' : 'Post Movement'}</Button>
            </div>
          </form>
        </div>
      )}

      {/* Close Register Modal */}
      {closeReg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void handleClose(e)} className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl">
            <h2 className="font-display text-lg font-bold text-ink-900">Close Register · {closeReg.sessionCode}</h2>
            <div className="rounded-md bg-sage-50 p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-ink-600">Expected Closing Balance</span>
                <span className="font-mono font-semibold tabular-nums">{formatUgx(closeReg.expectedClosingUgx)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-600">Computed Variance</span>
                <span className={`font-mono font-bold tabular-nums ${closeVariance === 0 ? 'text-forest-800' : 'text-red-700'}`}>
                  {closeVariance > 0 ? '+' : ''}{formatUgx(closeVariance)}
                </span>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="cl-act">Actual Cash Counted (UGX)</Label>
              <Input id="cl-act" type="number" min="0" required value={actualClosing} onChange={(e) => setActualClosing(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cl-note">
                Variance Note {closeVariance !== 0 ? '(required)' : '(optional)'}
              </Label>
              <Textarea
                id="cl-note"
                required={closeVariance !== 0}
                value={varianceNote}
                onChange={(e) => setVarianceNote(e.target.value)}
                placeholder="Explain any shortage or overage…"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCloseReg(null)}>Cancel</Button>
              <Button type="submit" disabled={busy}>{busy ? 'Closing…' : 'Close Register'}</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// ============================================================
// 3. ALL 12 FINANCIAL REPORTS
// ============================================================
type ReportTabId =
  | 'summary'
  | 'daily'
  | 'weekly'
  | 'monthly'
  | 'annual'
  | 'expenses'
  | 'pnl'
  | 'cashflow'
  | 'customers'
  | 'suppliers'
  | 'payments'
  | 'sales';

const REPORT_TABS: Array<{ id: ReportTabId; label: string }> = [
  { id: 'summary', label: 'Summary' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'annual', label: 'Annual' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'pnl', label: 'Profit & Loss' },
  { id: 'cashflow', label: 'Cash Flow' },
  { id: 'customers', label: 'Customer Balances' },
  { id: 'suppliers', label: 'Supplier Balances' },
  { id: 'payments', label: 'Payments' },
  { id: 'sales', label: 'Sales' },
];

export function FinancialReportsView() {
  const [from, setFrom] = useState(monthStartIso());
  const [to, setTo] = useState(todayIso());
  const [activeTab, setActiveTab] = useState<ReportTabId>('summary');
  const [data, setData] = useState<FinancialReportsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/finance/reports?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      const body = (await res.json()) as { reports?: FinancialReportsBundle; error?: string };
      if (!res.ok || !body.reports) throw new Error(body.error ?? 'Unable to generate financial reports.');
      setData(body.reports);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Report generation failed.');
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      {/* Printable Clinic Report Header */}
      <div className="hidden print:flex items-center gap-3 border-b border-sage-300 pb-4">
        <img src="/icon.svg" alt={BUSINESS.name} className="h-10 w-10" />
        <div>
          <h1 className="font-display text-lg font-bold text-forest-900">{BUSINESS.name} — Financial Report</h1>
          <p className="text-xs text-ink-600">{BUSINESS.location} · Period: {from} to {to}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="rep-from" className="text-xs">From</Label>
            <Input id="rep-from" type="date" className="h-9 text-xs" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="rep-to" className="text-xs">To</Label>
            <Input id="rep-to" type="date" className="h-9 text-xs" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Generate
          </Button>
        </div>
        <Button type="button" size="sm" onClick={() => window.print()}>
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Print Report
        </Button>
      </div>

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}

      {/* 12-Report Sub-navigation */}
      <div className="flex flex-wrap gap-1 border-b border-sage-200 print:hidden">
        {REPORT_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id)}
            className={`border-b-2 px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeTab === t.id
                ? 'border-forest-800 text-forest-900 font-semibold'
                : 'border-transparent text-ink-500 hover:text-ink-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {!data ? (
        <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-xs text-ink-500">
          {loading ? 'Generating 12 financial reports…' : 'Select a date range and click Generate.'}
        </div>
      ) : (
        <div className="space-y-6">
          {activeTab === 'summary' && (
            <>
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-sage-200 bg-white p-5">
                  <p className="text-xs text-ink-500">Total Revenue</p>
                  <p className="mt-1.5 font-mono text-xl font-bold text-ink-900 tabular-nums">{formatUgx(data.summary.totalRevenueUgx)}</p>
                  <p className="mt-0.5 text-[11px] text-ink-500">{data.summary.invoiceCount} invoices</p>
                </div>
                <div className="rounded-lg border border-sage-200 bg-white p-5">
                  <p className="text-xs text-ink-500">Cost of Goods Sold (COGS)</p>
                  <p className="mt-1.5 font-mono text-xl font-bold text-ink-900 tabular-nums">{formatUgx(data.summary.cogsUgx ?? 0)}</p>
                  <p className="mt-0.5 text-[11px] text-forest-800">Gross Profit: {formatUgx(data.summary.grossProfitUgx ?? data.summary.totalRevenueUgx)}</p>
                </div>
                <div className="rounded-lg border border-sage-200 bg-white p-5">
                  <p className="text-xs text-ink-500">Operating Expenses</p>
                  <p className="mt-1.5 font-mono text-xl font-bold text-red-700 tabular-nums">{formatUgx(data.summary.totalExpensesUgx)}</p>
                </div>
                <div className="rounded-lg border border-sage-200 bg-white p-5">
                  <p className="text-xs text-ink-500">Net Profit</p>
                  <p className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${data.summary.netProfitUgx >= 0 ? 'text-forest-800' : 'text-red-700'}`}>
                    {formatUgx(data.summary.netProfitUgx)}
                  </p>
                </div>
                <div className="rounded-lg border border-sage-200 bg-white p-5">
                  <p className="text-xs text-ink-500">Collected Payments (Verified)</p>
                  <p className="mt-1.5 font-mono text-xl font-bold text-ink-900 tabular-nums">{formatUgx(data.summary.totalCollectedUgx)}</p>
                  <p className="mt-0.5 text-[11px] text-gold-700">
                    Unverified: {formatUgx(data.summary.unverifiedPaymentsUgx)}
                    {(data.summary.rejectedPaymentsUgx ?? 0) > 0 ? ` · Rejected: ${formatUgx(data.summary.rejectedPaymentsUgx ?? 0)}` : ''}
                  </p>
                </div>
                <div className="rounded-lg border border-sage-200 bg-white p-5">
                  <p className="text-xs text-ink-500">Customer Receivables</p>
                  <p className="mt-1.5 font-mono text-lg font-semibold text-gold-700 tabular-nums">{formatUgx(data.summary.customerReceivablesUgx)}</p>
                </div>
                <div className="rounded-lg border border-sage-200 bg-white p-5">
                  <p className="text-xs text-ink-500">Supplier Payables</p>
                  <p className="mt-1.5 font-mono text-lg font-semibold text-ink-900 tabular-nums">{formatUgx(data.summary.supplierPayablesUgx)}</p>
                </div>
              </div>
              <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
                <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-ink-900">Revenue Breakdown (12 Streams)</div>
                <table className="w-full text-left text-xs">
                  <tbody className="divide-y divide-sage-100">
                    {data.revenueByStream.map((s) => (
                      <tr key={s.stream}>
                        <td className="px-5 py-2.5 text-ink-800">{s.label}</td>
                        <td className="px-5 py-2.5 text-right font-mono font-medium tabular-nums">{formatUgx(s.revenueUgx)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </>
          )}

          {activeTab === 'daily' && (
            <PeriodTable title="Daily Revenue Report" keyHeader="Date" rows={data.dailyRevenue.map((r) => ({ key: r.date, invoices: r.invoices, amount: r.revenueUgx }))} />
          )}
          {activeTab === 'weekly' && (
            <PeriodTable title="Weekly Revenue Report" keyHeader="Week" rows={data.weeklyRevenue.map((r) => ({ key: r.week, invoices: r.invoices, amount: r.revenueUgx }))} />
          )}
          {activeTab === 'monthly' && (
            <PeriodTable title="Monthly Revenue Report" keyHeader="Month" rows={data.monthlyRevenue.map((r) => ({ key: r.month, invoices: r.invoices, amount: r.revenueUgx }))} />
          )}
          {activeTab === 'annual' && (
            <PeriodTable title="Annual Revenue Report" keyHeader="Year" rows={data.annualRevenue.map((r) => ({ key: r.year, invoices: r.invoices, amount: r.revenueUgx }))} />
          )}

          {activeTab === 'expenses' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
                <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-ink-900">Expenses by Category</div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-sage-50 text-ink-600"><tr><th className="px-5 py-2.5">Category</th><th className="px-4 py-2.5 text-right">Entries</th><th className="px-5 py-2.5 text-right">Total</th></tr></thead>
                  <tbody className="divide-y divide-sage-100">
                    {data.expensesByCategory.map((e) => (
                      <tr key={e.category}><td className="px-5 py-2.5">{e.category}</td><td className="px-4 py-2.5 text-right font-mono">{e.count}</td><td className="px-5 py-2.5 text-right font-mono font-medium tabular-nums">{formatUgx(e.amountUgx)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
                <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-ink-900">Expense Entries</div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-sage-50 text-ink-600"><tr><th className="px-4 py-2.5">Date</th><th className="px-4 py-2.5">Description</th><th className="px-4 py-2.5 text-right">Amount</th></tr></thead>
                  <tbody className="divide-y divide-sage-100">
                    {data.expensesList.map((e) => (
                      <tr key={e.id}><td className="px-4 py-2.5 font-mono">{e.expenseDate}</td><td className="px-4 py-2.5">{e.description}</td><td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatUgx(e.amountUgx)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </section>
            </div>
          )}

          {activeTab === 'pnl' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
                <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-forest-900">Revenue Streams</div>
                <table className="w-full text-left text-xs">
                  <tbody className="divide-y divide-sage-100">
                    {data.profitAndLoss.streams.map((s) => (
                      <tr key={s.stream}><td className="px-5 py-2.5">{s.label}</td><td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatUgx(s.revenueUgx)}</td></tr>
                    ))}
                    <tr className="bg-sage-50 font-bold"><td className="px-5 py-3">Total Revenue</td><td className="px-5 py-3 text-right font-mono tabular-nums">{formatUgx(data.profitAndLoss.revenueTotalUgx)}</td></tr>
                    <tr><td className="px-5 py-2.5 text-ink-700">Less: Cost of Goods Sold (COGS)</td><td className="px-5 py-2.5 text-right font-mono tabular-nums text-red-700">-{formatUgx(data.profitAndLoss.cogsUgx ?? 0)}</td></tr>
                    <tr className="bg-sage-100 font-bold text-forest-900"><td className="px-5 py-3">Gross Profit</td><td className="px-5 py-3 text-right font-mono tabular-nums">{formatUgx(data.profitAndLoss.grossProfitUgx ?? data.profitAndLoss.revenueTotalUgx)}</td></tr>
                  </tbody>
                </table>
              </section>
              <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto flex flex-col justify-between">
                <div>
                  <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-red-800">Operating Expenses</div>
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-sage-100">
                      {data.profitAndLoss.expenseCategories.map((e) => (
                        <tr key={e.category}><td className="px-5 py-2.5">{e.category}</td><td className="px-5 py-2.5 text-right font-mono tabular-nums">{formatUgx(e.amountUgx)}</td></tr>
                      ))}
                      <tr className="bg-sage-50 font-bold"><td className="px-5 py-3">Total Expenses</td><td className="px-5 py-3 text-right font-mono tabular-nums">{formatUgx(data.profitAndLoss.expenseTotalUgx)}</td></tr>
                    </tbody>
                  </table>
                </div>
                <div className="border-t-2 border-forest-800 bg-sage-100 px-5 py-4 flex justify-between items-center text-sm font-bold">
                  <span>Net Profit / (Loss)</span>
                  <span className={`font-mono tabular-nums ${data.profitAndLoss.netProfitUgx >= 0 ? 'text-forest-900' : 'text-red-700'}`}>
                    {formatUgx(data.profitAndLoss.netProfitUgx)}
                  </span>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'cashflow' && (
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
                <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-forest-900">Cash Inflows by Method</div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-sage-50 text-ink-600"><tr><th className="px-4 py-2.5">Method</th><th className="px-4 py-2.5 text-right">Verified</th><th className="px-4 py-2.5 text-right">Unverified</th><th className="px-4 py-2.5 text-right">Total</th></tr></thead>
                  <tbody className="divide-y divide-sage-100">
                    {data.cashFlow.inflowsByMethod.map((r) => (
                      <tr key={r.method}>
                        <td className="px-4 py-2.5">{METHOD_LABELS[r.method] ?? r.method}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-forest-800">{formatUgx(r.verifiedUgx)}</td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums text-gold-700">{formatUgx(r.unverifiedUgx)}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatUgx(r.totalUgx)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
                <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-red-800">Cash Outflows & Net Position</div>
                <div className="p-5 space-y-2.5 text-xs">
                  <div className="flex justify-between"><span>Operating Expenses</span><span className="font-mono tabular-nums">{formatUgx(data.cashFlow.outflows.expensesUgx)}</span></div>
                  <div className="flex justify-between"><span>Supplier Payments</span><span className="font-mono tabular-nums">{formatUgx(data.cashFlow.outflows.supplierPaymentsUgx)}</span></div>
                  <div className="flex justify-between"><span>Sales Refunds</span><span className="font-mono tabular-nums">{formatUgx(data.cashFlow.outflows.refundsUgx)}</span></div>
                  <div className="flex justify-between border-t border-sage-200 pt-2 font-semibold"><span>Total Outflows</span><span className="font-mono tabular-nums">{formatUgx(data.cashFlow.outflows.totalOutUgx)}</span></div>
                  <div className="flex justify-between border-t-2 border-forest-800 pt-3 text-sm font-bold">
                    <span>Net Cash Flow</span>
                    <span className={`font-mono tabular-nums ${data.cashFlow.netCashFlowUgx >= 0 ? 'text-forest-800' : 'text-red-700'}`}>{formatUgx(data.cashFlow.netCashFlowUgx)}</span>
                  </div>
                </div>
              </section>
            </div>
          )}

          {activeTab === 'customers' && (
            <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                  <tr><th className="px-5 py-3">Customer</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3 text-right">Invoiced</th><th className="px-4 py-3 text-right">Paid</th><th className="px-5 py-3 text-right">Outstanding</th></tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {data.customerBalances.map((c) => (
                    <tr key={c.customerId}>
                      <td className="px-5 py-2.5 font-medium text-ink-900">{c.customerName}</td>
                      <td className="px-4 py-2.5 font-mono text-ink-600">{c.phone}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatUgx(c.invoicedUgx)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-forest-800">{formatUgx(c.paidUgx)}</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums text-gold-700">{formatUgx(c.outstandingUgx)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {activeTab === 'suppliers' && (
            <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                  <tr><th className="px-5 py-3">Supplier</th><th className="px-4 py-3">Phone</th><th className="px-4 py-3">Credit Terms</th><th className="px-5 py-3 text-right">Balance Owed</th></tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {data.supplierBalances.map((s) => (
                    <tr key={s.supplierId}>
                      <td className="px-5 py-2.5 font-medium text-ink-900">{s.supplierName}</td>
                      <td className="px-4 py-2.5 font-mono text-ink-600">{s.phone}</td>
                      <td className="px-4 py-2.5 text-ink-600">{s.creditTerms || '—'}</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">{formatUgx(s.balanceUgx)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {activeTab === 'payments' && (
            <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                  <tr><th className="px-5 py-3">Method</th><th className="px-4 py-3 text-right">Count</th><th className="px-4 py-3 text-right">Verified</th><th className="px-4 py-3 text-right">Unverified</th><th className="px-5 py-3 text-right">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {data.paymentReport.map((p) => (
                    <tr key={p.method}>
                      <td className="px-5 py-2.5 font-medium">{METHOD_LABELS[p.method] ?? p.method}</td>
                      <td className="px-4 py-2.5 text-right font-mono">{p.count}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-forest-800">{formatUgx(p.verifiedUgx)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-gold-700">{formatUgx(p.unverifiedUgx)}</td>
                      <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">{formatUgx(p.totalUgx)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {activeTab === 'sales' && (
            <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                  <tr>
                    <th className="px-4 py-3">Invoice</th>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3 text-right">Subtotal</th>
                    <th className="px-4 py-3 text-right">Disc.</th>
                    <th className="px-4 py-3 text-right">Tax</th>
                    <th className="px-4 py-3 text-right">Total</th>
                    <th className="px-4 py-3 text-right">Paid</th>
                    <th className="px-4 py-3 text-right">Bal.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {data.salesReport.map((s) => (
                    <tr key={s.invoiceNumber}>
                      <td className="px-4 py-2.5 font-mono font-medium">{s.invoiceNumber}</td>
                      <td className="px-4 py-2.5 font-mono text-ink-600">{s.date}</td>
                      <td className="px-4 py-2.5">{s.customerName}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatUgx(s.subtotalUgx)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatUgx(s.discountUgx)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatUgx(s.taxUgx)}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">{formatUgx(s.totalUgx)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-forest-800">{formatUgx(s.paidUgx)}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums text-gold-700">{formatUgx(s.outstandingUgx)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}
    </div>
  );
}

function PeriodTable({
  title,
  keyHeader,
  rows,
}: {
  title: string;
  keyHeader: string;
  rows: Array<{ key: string; invoices: number; amount: number }>;
}) {
  return (
    <section className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
      <div className="border-b border-sage-200 px-5 py-3 text-xs font-semibold text-ink-900">{title}</div>
      <table className="w-full text-left text-xs">
        <thead className="bg-sage-50 text-ink-600">
          <tr>
            <th className="px-5 py-2.5">{keyHeader}</th>
            <th className="px-4 py-2.5 text-right">Invoices</th>
            <th className="px-5 py-2.5 text-right">Revenue</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-sage-100">
          {rows.length === 0 ? (
            <tr><td colSpan={3} className="px-5 py-8 text-center text-ink-500">No invoices in this period.</td></tr>
          ) : (
            rows.map((r) => (
              <tr key={r.key}>
                <td className="px-5 py-2.5 font-mono text-ink-900">{r.key}</td>
                <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.invoices}</td>
                <td className="px-5 py-2.5 text-right font-mono font-semibold tabular-nums">{formatUgx(r.amount)}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </section>
  );
}
