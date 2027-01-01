/**
 * @fileoverview Shared operational portal module views: `ModuleHeader`, `CustomersModule`
 * (with offline registration), `ExpensesModule`, `LaboratoryModule`, `SuppliersModule`,
 * `GenericDbListModule`, `FinanceModule`, and `ReportsModule`.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, Printer, RefreshCw, WifiOff } from 'lucide-react';
import { isOnlineNow } from '@/src/lib/connectivity.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select } from '@/src/components/ui/fields.tsx';
import { BUSINESS } from '@/src/config/business.ts';

function ugx(val: number | string | null | undefined) {
  return `UGX ${Math.round(Number(val ?? 0)).toLocaleString('en-UG')}`;
}

export function ModuleHeader({
  title,
  description,
  onRefresh,
  loading,
}: {
  title: string;
  description: string;
  onRefresh?: () => void;
  loading?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">{title}</h1>
        <p className="mt-1 text-sm text-ink-600">{description}</p>
      </div>
      {onRefresh && (
        <Button type="button" variant="outline" size="sm" onClick={onRefresh} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh
        </Button>
      )}
    </div>
  );
}

export function CustomersModule({
  isOnline,
  canManage,
  initialSearch = '',
}: {
  isOnline: boolean;
  canManage: boolean;
  initialSearch?: string;
}) {
  const [search, setSearch] = useState(initialSearch);
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [customerType, setCustomerType] = useState<'individual' | 'farm' | 'commercial'>('individual');
  const [editingCustomer, setEditingCustomer] = useState<{
    id: number;
    version: number;
    fullName: string;
    phone: string;
    location: string;
    customerType: 'individual' | 'farm' | 'commercial';
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      try {
        const cached = await offlineDb.customers.toArray();
        setItems(
          cached.map((c) => ({
            ...(c.data as Record<string, unknown>),
            id: c.serverId ?? c.clientMutationId,
            serverId: c.serverId,
            version: c.version ?? Number((c.data as Record<string, unknown>)['version'] ?? 1),
            syncState: c.syncState,
          })),
        );
      } catch {
        setError('Unable to read cached customers offline.');
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const res = await authFetch('/api/portal/customers');
      if (!res.ok) throw new Error('Unable to load customers.');
      const d = (await res.json()) as { items: Array<Record<string, unknown>> };
      setItems(d.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load customers.');
    } finally {
      setLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = { fullName: fullName.trim(), phone: phone.trim(), location: location.trim(), customerType };
    if (!isOnline) {
      await queueOfflineMutation('customers', 'create', payload, createMutationId());
      setNotice('Saved on this device. It will be sent when you are online.');
      setFullName('');
      setPhone('');
      setLocation('');
      await load();
      return;
    }
    const res = await authFetch('/api/portal/customers', { method: 'POST', body: JSON.stringify(payload) });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? 'Could not register customer.');
      return;
    }
    setNotice('Customer registered.');
    setFullName('');
    setPhone('');
    setLocation('');
    await load();
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    setError(null);
    setNotice(null);
    const payload = {
      id: editingCustomer.id,
      fullName: editingCustomer.fullName.trim(),
      phone: editingCustomer.phone.trim(),
      location: editingCustomer.location.trim(),
      customerType: editingCustomer.customerType,
    };
    if (!isOnline) {
      await queueOfflineMutation(
        'customers',
        'update',
        payload,
        createMutationId(),
        editingCustomer.version,
      );
      setNotice('Customer update queued offline — version checked on reconnect to prevent overwrites.');
      setEditingCustomer(null);
      await load();
      return;
    }
    const res = await authFetch(`/api/portal/customers/${editingCustomer.id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      // Fallback to sync push endpoint if portal PATCH route is unavailable
      const syncRes = await authFetch('/api/sync/push', {
        method: 'POST',
        body: JSON.stringify({
          mutations: [
            {
              clientMutationId: createMutationId(),
              deviceId: 'web-client',
              entityType: 'customers',
              operation: 'update',
              baseVersion: editingCustomer.version,
              payload,
            },
          ],
        }),
      });
      if (!syncRes.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setError(d.error ?? 'Could not update customer.');
        return;
      }
    }
    setNotice('Customer updated.');
    setEditingCustomer(null);
    await load();
  };

  const term = search.trim().toLowerCase();
  const visible = term
    ? items.filter((c) => [c['fullName'], c['phone'], c['location']].some((v) => String(v ?? '').toLowerCase().includes(term)))
    : items;

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Clients"
        description="Pet owners, farmers and businesses the clinic serves."
        onRefresh={() => void load()}
        loading={loading}
      />
      {!isOnline && (
        <p className="flex items-center gap-2 text-xs text-gold-700">
          <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
          You are offline. This list was saved earlier, and anything you add is sent when you reconnect.
        </p>
      )}
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900">{notice}</div>}

      {canManage && (
        <form onSubmit={(e) => void handleAdd(e)} className="rounded-lg border border-sage-200 bg-white p-5 grid gap-3 sm:grid-cols-5 items-end">
          <div className="space-y-1">
            <Label htmlFor="cu-name">Full name</Label>
            <Input id="cu-name" value={fullName} onChange={(e) => setFullName(e.target.value)} required placeholder="Client name" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cu-phone">Phone</Label>
            <Input id="cu-phone" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="+256..." />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cu-loc">Location</Label>
            <Input id="cu-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Area / village" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="cu-type">Type</Label>
            <Select id="cu-type" value={customerType} onChange={(e) => setCustomerType(e.target.value as 'individual' | 'farm' | 'commercial')}>
              <option value="individual">Individual</option>
              <option value="farm">Farm</option>
              <option value="commercial">Commercial</option>
            </Select>
          </div>
          <Button type="submit" size="sm">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add client
          </Button>
        </form>
      )}

      {editingCustomer && (
        <form onSubmit={(e) => void handleUpdate(e)} className="rounded-lg border border-forest-800/30 bg-sage-50/70 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-forest-900">
              Edit client
            </h2>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditingCustomer(null)}>Cancel</Button>
          </div>
          <div className="grid gap-3 sm:grid-cols-5 items-end">
            <Input value={editingCustomer.fullName} onChange={(e) => setEditingCustomer({ ...editingCustomer, fullName: e.target.value })} required />
            <Input value={editingCustomer.phone} onChange={(e) => setEditingCustomer({ ...editingCustomer, phone: e.target.value })} required />
            <Input value={editingCustomer.location} onChange={(e) => setEditingCustomer({ ...editingCustomer, location: e.target.value })} placeholder="Location" />
            <Select value={editingCustomer.customerType} onChange={(e) => setEditingCustomer({ ...editingCustomer, customerType: e.target.value as 'individual' | 'farm' | 'commercial' })}>
              <option value="individual">Individual</option>
              <option value="farm">Farm</option>
              <option value="commercial">Commercial</option>
            </Select>
            <Button type="submit" size="sm">Save changes</Button>
          </div>
        </form>
      )}

      <Input
        type="search"
        aria-label="Search clients"
        placeholder="Search by name, phone or area"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="max-w-md"
      />

      <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              <th className="px-5 py-3">Name</th>
              <th className="px-5 py-3">Phone</th>
              <th className="px-5 py-3">Location</th>
              <th className="px-5 py-3">Type</th>
              <th className="px-5 py-3">Sync</th>
              {canManage && <th className="px-5 py-3 text-right">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {loading ? (
              <tr><td colSpan={canManage ? 6 : 5} className="px-5 py-10 text-center text-ink-500">Loading records…</td></tr>
            ) : visible.length === 0 ? (
              <tr><td colSpan={canManage ? 6 : 5} className="px-5 py-10 text-center text-ink-500">{term ? 'No client matches that search.' : 'No clients yet. Add the first one above.'}</td></tr>
            ) : (
              visible.map((c, idx) => {
                const numericId = Number(c['serverId'] ?? c['id']);
                const canEdit = canManage && Number.isInteger(numericId) && numericId > 0;
                return (
                  <tr key={String(c['id'] ?? idx)} className="hover:bg-sage-50/40">
                    <td className="px-5 py-3 font-medium text-ink-900">{String(c['fullName'] ?? '')}</td>
                    <td className="px-5 py-3 text-ink-700">{String(c['phone'] ?? '')}</td>
                    <td className="px-5 py-3 text-ink-700">{String(c['location'] ?? '—')}</td>
                    <td className="px-5 py-3 capitalize text-ink-700">{String(c['customerType'] ?? 'individual')}</td>
                    <td className="px-5 py-3 capitalize text-ink-500">{String(c['syncState'] ?? 'synced')}</td>
                    {canManage && (
                      <td className="px-5 py-3 text-right">
                        {canEdit && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 px-2 text-xs"
                            onClick={() =>
                              setEditingCustomer({
                                id: numericId,
                                version: Number(c['version'] ?? 1),
                                fullName: String(c['fullName'] ?? ''),
                                phone: String(c['phone'] ?? ''),
                                location: String(c['location'] ?? ''),
                                customerType: (String(c['customerType'] ?? 'individual') as 'individual' | 'farm' | 'commercial'),
                              })
                            }
                          >
                            Edit
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ExpensesModule({ isOnline, canManage }: { isOnline: boolean; canManage: boolean }) {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [expenseDate, setExpenseDate] = useState(clinicToday());
  const [category, setCategory] = useState('Supplies');
  const [description, setDescription] = useState('');
  const [amountUgx, setAmountUgx] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      try {
        const cached = await offlineDb.expenses.toArray();
        setItems(
          cached
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map((e) => ({
              ...(e.data as Record<string, unknown>),
              id: e.serverId ?? e.clientMutationId,
            })),
        );
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const res = await authFetch('/api/portal/expenses');
      if (!res.ok) throw new Error('Unable to load expenses.');
      const d = (await res.json()) as { items: Array<Record<string, unknown>> };
      setItems(d.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load expenses.');
    } finally {
      setLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      expenseDate,
      category,
      description: description.trim(),
      amountUgx: Number(amountUgx),
      paymentMethod: 'cash',
    };
    if (!isOnline) {
      await queueOfflineMutation('expenses', 'create', payload, createMutationId());
      setNotice('Expense queued offline — will sync automatically.');
      setDescription('');
      setAmountUgx('');
      return;
    }
    const res = await authFetch('/api/portal/expenses', { method: 'POST', body: JSON.stringify(payload) });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? 'Could not record expense.');
      return;
    }
    setNotice('Expense recorded.');
    setDescription('');
    setAmountUgx('');
    await load();
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Expenses"
        description="Track operating costs, transport, utilities, and clinic expenses in UGX."
        onRefresh={() => void load()}
        loading={loading}
      />
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900">{notice}</div>}

      {canManage && (
        <form onSubmit={(e) => void handleAdd(e)} className="rounded-lg border border-sage-200 bg-white p-5 grid gap-3 sm:grid-cols-5 items-end">
          <div className="space-y-1">
            <Label htmlFor="ex-date">Date</Label>
            <Input id="ex-date" type="date" value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} required />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ex-cat">Category</Label>
            <Select id="ex-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="Supplies">Supplies</option>
              <option value="Fuel & Travel">Fuel & Travel</option>
              <option value="Utilities">Utilities</option>
              <option value="Salaries">Salaries</option>
              <option value="Maintenance">Maintenance</option>
              <option value="Other">Other</option>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ex-desc">Description</Label>
            <Input id="ex-desc" value={description} onChange={(e) => setDescription(e.target.value)} required placeholder="Expense detail" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="ex-amt">Amount (UGX)</Label>
            <Input id="ex-amt" type="number" min={1} value={amountUgx} onChange={(e) => setAmountUgx(e.target.value)} required className="font-mono" />
          </div>
          <Button type="submit" size="sm">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Record
          </Button>
        </form>
      )}

      <SimpleDataTable
        loading={loading}
        emptyMessage="No expenses recorded yet."
        columns={['Date', 'Category', 'Description', 'Amount']}
        rows={items.map((x) => [
          String(x['expenseDate'] ?? ''),
          String(x['category'] ?? ''),
          String(x['description'] ?? ''),
          ugx(x['amountUgx'] as string),
        ])}
      />
    </div>
  );
}

export function LaboratoryModule({ canManage }: { canManage: boolean }) {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [patientName, setPatientName] = useState('');
  const [testType, setTestType] = useState('');
  const [sampleType, setSampleType] = useState('Blood');
  const [orderedDate, setOrderedDate] = useState(clinicToday());
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/portal/laboratory');
      if (res.ok) {
        const d = (await res.json()) as { items: Array<Record<string, unknown>> };
        setItems(d.items);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const res = await authFetch('/api/portal/laboratory', {
      method: 'POST',
      body: JSON.stringify({ patientName, testType, sampleType, orderedDate }),
    });
    if (!res.ok) {
      setError('Unable to create laboratory order.');
      return;
    }
    setPatientName('');
    setTestType('');
    await load();
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Laboratory"
        description="Track diagnostic sample submissions, test types, and laboratory results."
        onRefresh={() => void load()}
        loading={loading}
      />
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {canManage && (
        <form onSubmit={(e) => void handleAdd(e)} className="rounded-lg border border-sage-200 bg-white p-5 grid gap-3 sm:grid-cols-5 items-end">
          <div className="space-y-1">
            <Label htmlFor="lb-pt">Patient / Tag</Label>
            <Input id="lb-pt" value={patientName} onChange={(e) => setPatientName(e.target.value)} required placeholder="Animal name" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lb-test">Test type</Label>
            <Input id="lb-test" value={testType} onChange={(e) => setTestType(e.target.value)} required placeholder="e.g. Blood smear, FEC" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="lb-sample">Sample</Label>
            <Select id="lb-sample" value={sampleType} onChange={(e) => setSampleType(e.target.value)}>
              <option value="Blood">Blood</option>
              <option value="Faecal">Faecal</option>
              <option value="Milk">Milk</option>
              <option value="Skin scraping">Skin scraping</option>
              <option value="Swab">Swab</option>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="lb-date">Date</Label>
            <Input id="lb-date" type="date" value={orderedDate} onChange={(e) => setOrderedDate(e.target.value)} required />
          </div>
          <Button type="submit" size="sm">Order Test</Button>
        </form>
      )}
      <SimpleDataTable
        loading={loading}
        emptyMessage="No laboratory orders logged yet."
        columns={['Date', 'Patient', 'Test', 'Sample', 'Status']}
        rows={items.map((l) => [
          String(l['orderedDate'] ?? ''),
          String(l['patientName'] ?? ''),
          String(l['testType'] ?? ''),
          String(l['sampleType'] ?? ''),
          String(l['status'] ?? ''),
        ])}
      />
    </div>
  );
}

export function SuppliersModule({ canManage }: { canManage: boolean }) {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/portal/suppliers');
      if (res.ok) {
        const d = (await res.json()) as { items: Array<Record<string, unknown>> };
        setItems(d.items);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await authFetch('/api/portal/suppliers', {
      method: 'POST',
      body: JSON.stringify({ name, contactPerson, phone, location }),
    });
    if (res.ok) {
      setName('');
      setContactPerson('');
      setPhone('');
      setLocation('');
      await load();
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Suppliers"
        description="Approved distributors for veterinary medicines, vaccines, feeds, and equipment."
        onRefresh={() => void load()}
        loading={loading}
      />
      {canManage && (
        <form onSubmit={(e) => void handleAdd(e)} className="rounded-lg border border-sage-200 bg-white p-5 grid gap-3 sm:grid-cols-5 items-end">
          <div className="space-y-1">
            <Label htmlFor="sp-name">Supplier</Label>
            <Input id="sp-name" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Company name" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sp-person">Contact person</Label>
            <Input id="sp-person" value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Name" />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sp-phone">Phone</Label>
            <Input id="sp-phone" value={phone} onChange={(e) => setPhone(e.target.value)} required placeholder="+256..." />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sp-loc">Location</Label>
            <Input id="sp-loc" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="City / area" />
          </div>
          <Button type="submit" size="sm">Add Supplier</Button>
        </form>
      )}
      <SimpleDataTable
        loading={loading}
        emptyMessage="No suppliers added yet."
        columns={['Supplier', 'Contact', 'Phone', 'Location']}
        rows={items.map((s) => [
          String(s['name'] ?? ''),
          String(s['contactPerson'] ?? '—'),
          String(s['phone'] ?? ''),
          String(s['location'] ?? '—'),
        ])}
      />
    </div>
  );
}

export function GenericDbListModule({
  title,
  description,
  endpoint,
  columns,
  mapRow,
  emptyMessage,
  extractKey = 'items',
  actionBuilder,
}: {
  title: string;
  description: string;
  endpoint: string;
  columns: string[];
  mapRow: (row: Record<string, unknown>) => string[];
  emptyMessage: string;
  extractKey?: string;
  actionBuilder?: (row: Record<string, unknown>, reload: () => Promise<void>) => React.ReactNode;
}) {
  const [items, setItems] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(endpoint);
      if (!res.ok) throw new Error(`Unable to load ${title.toLowerCase()}.`);
      const d = (await res.json()) as Record<string, unknown>;
      const arr = Array.isArray(d[extractKey]) ? (d[extractKey] as Array<Record<string, unknown>>) : [];
      setItems(arr);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load records.');
    } finally {
      setLoading(false);
    }
  }, [endpoint, extractKey, title]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <ModuleHeader title={title} description={description} onRefresh={() => void load()} loading={loading} />
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
            <tr>
              {columns.map((col) => (
                <th key={col} className="px-5 py-3">{col}</th>
              ))}
              {actionBuilder && <th className="px-5 py-3 text-right">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-sage-100">
            {loading ? (
              <tr>
                <td colSpan={columns.length + (actionBuilder ? 1 : 0)} className="px-5 py-10 text-center text-ink-500">
                  Loading records…
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={columns.length + (actionBuilder ? 1 : 0)} className="px-5 py-10 text-center text-ink-500">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              items.map((row, idx) => (
                <tr key={String(row['id'] ?? idx)} className="hover:bg-sage-50/40">
                  {mapRow(row).map((cell, cIdx) => (
                    <td key={cIdx} className="px-5 py-3 text-ink-800">{cell}</td>
                  ))}
                  {actionBuilder && (
                    <td className="px-5 py-3 text-right">{actionBuilder(row, load)}</td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function FinanceModule() {
  const [summary, setSummary] = useState<Record<string, number> | null>(null);
  const [invoices, setInvoices] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (!isOnlineNow()) {
        const [cachedInv, cachedPay, cachedExp] = await Promise.all([
          offlineDb.invoices.toArray(),
          offlineDb.payments.toArray(),
          offlineDb.expenses.toArray(),
        ]);
        const mappedInv = cachedInv.map((r) => r.data as Record<string, unknown>);
        const totalInvoicedUgx = mappedInv.reduce((s, i) => s + Number(i['totalUgx'] ?? 0), 0);
        const totalCollectedUgx = cachedPay
          .filter((p) => (p.data as Record<string, unknown>)['verificationStatus'] !== 'rejected')
          .reduce((s, p) => s + Number((p.data as Record<string, unknown>)['amountUgx'] ?? 0), 0);
        const totalExp = cachedExp.reduce((s, e) => s + Number((e.data as Record<string, unknown>)['amountUgx'] ?? 0), 0);
        setSummary({
          totalInvoicedUgx,
          totalCollectedUgx,
          outstandingUgx: Math.max(0, totalInvoicedUgx - totalCollectedUgx),
          netCashflowUgx: totalCollectedUgx - totalExp,
        });
        setInvoices(mappedInv);
        return;
      }
      const res = await authFetch('/api/portal/finance');
      if (res.ok) {
        const d = (await res.json()) as {
          summary: Record<string, number>;
          invoices: Array<Record<string, unknown>>;
        };
        setSummary(d.summary);
        setInvoices(d.invoices);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Finance & Invoices"
        description="Live revenue collection, outstanding balances, and expense cashflow summary in UGX."
        onRefresh={() => void load()}
        loading={loading}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Total Invoiced', val: ugx(summary?.['totalInvoicedUgx']) },
          { label: 'Total Collected', val: ugx(summary?.['totalCollectedUgx']) },
          { label: 'Outstanding', val: ugx(summary?.['outstandingUgx']) },
          { label: 'Net Cashflow', val: ugx(summary?.['netCashflowUgx']) },
        ].map((card) => (
          <div key={card.label} className="rounded-lg border border-sage-200 bg-white p-5">
            <p className="text-xs text-ink-500">{card.label}</p>
            <p className="mt-2 text-lg font-bold text-ink-900 tabular-nums">
              {loading ? '—' : card.val}
            </p>
          </div>
        ))}
      </div>
      <SimpleDataTable
        loading={loading}
        emptyMessage="No invoices issued yet."
        columns={['Invoice #', 'Date', 'Method', 'Total', 'Paid', 'Status']}
        rows={invoices.map((i) => [
          String(i['invoiceNumber'] ?? ''),
          String(i['issueDate'] ?? ''),
          String(i['paymentMethod'] ?? ''),
          ugx(i['totalUgx'] as string),
          ugx(i['amountPaidUgx'] as string),
          String(i['status'] ?? ''),
        ])}
      />
    </div>
  );
}

export function ReportsModule() {
  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!isOnlineNow()) {
      Promise.all([
        offlineDb.animals.count(),
        offlineDb.appointments.toArray(),
        offlineDb.consultations.count(),
        offlineDb.vaccinations.count(),
        offlineDb.products.toArray(),
        offlineDb.invoices.toArray(),
        offlineDb.prescriptions.count(),
      ])
        .then(([totalAnimals, appts, completedConsultations, vaccinationsDue, prods, invs, pendingPrescriptions]) => {
          const today = clinicToday();
          const month = today.slice(0, 7);
          const dailyRevenueUgx = invs
            .filter((i) => String((i.data as Record<string, unknown>)['issueDate'] ?? '') === today)
            .reduce((s, i) => s + Number((i.data as Record<string, unknown>)['amountPaidUgx'] ?? 0), 0);
          const monthlyRevenueUgx = invs
            .filter((i) => String((i.data as Record<string, unknown>)['issueDate'] ?? '').startsWith(month))
            .reduce((s, i) => s + Number((i.data as Record<string, unknown>)['amountPaidUgx'] ?? 0), 0);
          const outstandingInvoicesTotalUgx = invs.reduce(
            (s, i) => s + Number((i.data as Record<string, unknown>)['outstandingUgx'] ?? 0),
            0,
          );
          const lowStockProducts = prods.filter((p) => {
            const d = p.data as Record<string, unknown>;
            return Number(d['stockQty'] ?? 0) <= Number(d['reorderLevel'] ?? 5);
          }).length;
          setData({
            metrics: {
              totalAnimals,
              todaysAppointments: appts.filter((a) => String((a.data as Record<string, unknown>)['appointmentDate'] ?? '') === today).length,
              pendingAppointments: appts.filter((a) => String((a.data as Record<string, unknown>)['status'] ?? '') === 'pending').length,
              completedConsultations,
              onCallRequests: 0,
              vaccinationsDue,
              dailyRevenueUgx,
              monthlyRevenueUgx,
              outstandingInvoicesTotalUgx,
              lowStockProducts,
              expiringMedicines: 0,
              pendingPrescriptions,
            },
          });
        })
        .finally(() => setLoading(false));
      return;
    }
    authFetch('/api/dashboard/overview')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setData(d as Record<string, unknown> | null))
      .finally(() => setLoading(false));
  }, []);

  const metrics = (data?.['metrics'] ?? {}) as Record<string, number>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">Reports</h1>
          <p className="mt-1 text-sm text-ink-600">
            Live executive snapshot generated from Hope Veterinary Services PostgreSQL records.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          Print Report
        </Button>
      </div>
      <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-4">
        <div className="border-b border-sage-100 pb-3">
          <h2 className="font-display text-base font-bold text-ink-900">{BUSINESS.name}</h2>
          <p className="text-xs text-ink-500">{BUSINESS.location} · Generated {new Date().toLocaleString()}</p>
        </div>
        {loading ? (
          <p className="text-sm text-ink-500">Generating report…</p>
        ) : (
          <dl className="grid gap-4 sm:grid-cols-3 text-sm">
            {[
              ['Registered Animals', String(metrics['totalAnimals'] ?? 0)],
              ["Today's Appointments", String(metrics['todaysAppointments'] ?? 0)],
              ['Pending Appointments', String(metrics['pendingAppointments'] ?? 0)],
              ['Consultations Logged', String(metrics['completedConsultations'] ?? 0)],
              ['On-Call Requests', String(metrics['onCallRequests'] ?? 0)],
              ['Vaccinations Due (14d)', String(metrics['vaccinationsDue'] ?? 0)],
              ['Daily Revenue', ugx(metrics['dailyRevenueUgx'])],
              ['Monthly Revenue', ugx(metrics['monthlyRevenueUgx'])],
              ['Outstanding Invoices', ugx(metrics['outstandingInvoicesTotalUgx'])],
              ['Low-Stock Items', String(metrics['lowStockProducts'] ?? 0)],
              ['Expiring Medicines (30d)', String(metrics['expiringMedicines'] ?? 0)],
              ['Pending Prescriptions', String(metrics['pendingPrescriptions'] ?? 0)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-md border border-sage-100 p-3">
                <dt className="text-xs text-ink-500">{k}</dt>
                <dd className="mt-1 text-base font-semibold text-ink-900 tabular-nums">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </div>
  );
}

export function SettingsModule() {
  const { profile, sendPasswordReset } = useAuth();
  const [resetMsg, setResetMsg] = useState<string | null>(null);
  const [resetErr, setResetErr] = useState<string | null>(null);

  const triggerReset = async () => {
    if (!profile?.email) return;
    setResetMsg(null);
    setResetErr(null);
    try {
      await sendPasswordReset(profile.email);
      setResetMsg(`Password recovery email sent to ${profile.email}.`);
    } catch (e) {
      setResetErr(e instanceof Error ? e.message : 'Unable to send password recovery email.');
    }
  };

  return (
    <div className="space-y-6">
      <ModuleHeader
        title="Settings"
        description="Official business profile, account security, and password recovery."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-3 text-sm">
          <h2 className="font-display text-base font-semibold text-ink-900">Your Account</h2>
          <p><strong>Name:</strong> {profile?.fullName || '—'}</p>
          <p><strong>Email:</strong> {profile?.email}</p>
          <p><strong>Assigned Role:</strong> {profile?.roleName ?? profile?.role}</p>
          <p><strong>Device ID:</strong> <span className="font-mono text-xs">{profile?.deviceId ?? '—'}</span></p>
          <div className="pt-2 space-y-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void triggerReset()}>
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              Send Password Recovery Email
            </Button>
            {resetMsg && <p className="text-xs text-forest-800">{resetMsg}</p>}
            {resetErr && <p className="text-xs text-red-700">{resetErr}</p>}
          </div>
        </div>
        <div className="rounded-lg border border-sage-200 bg-white p-6 space-y-2 text-sm">
          <h2 className="font-display text-base font-semibold text-ink-900">Business Information</h2>
          <p><strong>Practice:</strong> {BUSINESS.name}</p>
          <p><strong>Practitioner:</strong> {BUSINESS.doctor.name}</p>
          <p><strong>Location:</strong> {BUSINESS.location}</p>
          <p><strong>Phones:</strong> {BUSINESS.phones.map((p) => p.display).join(' · ')}</p>
        </div>
      </div>
    </div>
  );
}

function SimpleDataTable({
  loading,
  emptyMessage,
  columns,
  rows,
}: {
  loading: boolean;
  emptyMessage: string;
  columns: string[];
  rows: string[][];
}) {
  return (
    <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
          <tr>
            {columns.map((c) => (
              <th key={c} className="px-5 py-3">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-sage-100">
          {loading ? (
            <tr>
              <td colSpan={columns.length} className="px-5 py-10 text-center text-ink-500">
                Loading records…
              </td>
            </tr>
          ) : rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-5 py-10 text-center text-ink-500">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i} className="hover:bg-sage-50/40">
                {r.map((cell, ci) => (
                  <td key={ci} className="px-5 py-3 text-ink-800">{cell}</td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
