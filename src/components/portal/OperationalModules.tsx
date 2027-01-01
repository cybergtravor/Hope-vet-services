/** The clients list, the signed-in person's account page, and the heading staff screens share. */
import { useCallback, useEffect, useState } from 'react';
import { KeyRound, Plus, RefreshCw, WifiOff } from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import { useAuth } from '@/src/contexts/AuthContext.tsx';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select } from '@/src/components/ui/fields.tsx';
import { BUSINESS } from '@/src/config/business.ts';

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
              visible.slice(0, 200).map((c, idx) => {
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
        {visible.length > 200 && (
          <p className="border-t border-sage-200 px-5 py-3 text-xs text-ink-600">
            Showing 200 of {visible.length} clients. Search by name or phone to find others.
          </p>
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
