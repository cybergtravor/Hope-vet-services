/**
 * @fileoverview Farm & Field Visit Manager (`FarmVisitsManager`).
 * Tracks client farms, herd/flock census & health events, and scheduled or completed
 * veterinary farm visits with structured printable farm visit reports.
 * Supports offline creation queued via `queueOfflineMutation` (`farms`, `farm_visits`, `herd_events`).
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CalendarCheck2,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Tractor,
  WifiOff,
  X,
} from 'lucide-react';
import { BUSINESS } from '@/src/config/business.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';

interface FarmRow {
  id?: number;
  clientMutationId?: string;
  customerId: number;
  customerName?: string;
  farmName: string;
  location: string;
  primarySpecies: string;
  sizeDescription?: string | null;
  syncState?: 'synced' | 'pending';
}

interface VisitRow {
  id?: number;
  clientMutationId?: string;
  reportNumber?: string | null;
  customerId: number;
  customerName?: string;
  farmId?: number | null;
  farmName?: string;
  visitDate: string;
  purpose: string;
  location: string;
  findings?: string | null;
  recommendations?: string | null;
  herdSizeSeen?: number | null;
  sickCount?: number | null;
  mortalityCount?: number | null;
  treatmentsSummary?: string | null;
  nextVisitDueDate?: string | null;
  vetSignatureName?: string | null;
  status: string;
  feeUgx?: string | number;
  syncState?: 'synced' | 'pending';
}

interface HerdEventRow {
  id?: number;
  clientMutationId?: string;
  farmId: number;
  farmName?: string;
  customerId?: number;
  customerName?: string;
  farmVisitId?: number | null;
  eventDate: string;
  eventType: string;
  species: string;
  groupName: string;
  headCountDelta: number;
  totalAfter?: number | null;
  notes?: string | null;
  recordedByName?: string | null;
  syncState?: 'synced' | 'pending';
}

interface FarmVisitReportBundle {
  visit: VisitRow;
  owner: { id: number; fullName: string; phone: string; location: string; email?: string | null } | null;
  farm: { id: number; farmName: string; location: string; primarySpecies: string; sizeDescription?: string | null } | null;
  herdEvents: HerdEventRow[];
  invoices: Array<{ id: number; invoiceNumber: string; totalUgx: string | number; status: string }>;
}

interface CustomerOption {
  id: number;
  fullName: string;
  phone: string;
  location?: string;
}

const HERD_EVENT_TYPES = [
  'census',
  'birth',
  'mortality',
  'treatment',
  'vaccination',
  'deworming',
  'sale',
  'purchase',
  'quarantine',
  'move',
] as const;

export function FarmVisitsManager({
  isOnline,
  canManage,
}: {
  isOnline: boolean;
  canManage: boolean;
}) {
  const [tab, setTab] = useState<'visits' | 'farms' | 'herd'>('visits');
  const [farms, setFarms] = useState<FarmRow[]>([]);
  const [visits, setVisits] = useState<VisitRow[]>([]);
  const [herdEvents, setHerdEvents] = useState<HerdEventRow[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Farm form
  const [farmCustId, setFarmCustId] = useState('');
  const [farmName, setFarmName] = useState('');
  const [farmLocation, setFarmLocation] = useState('');
  const [farmSpecies, setFarmSpecies] = useState('Cattle');
  const [farmSize, setFarmSize] = useState('');

  // Visit form
  const [visitCustId, setVisitCustId] = useState('');
  const [visitFarmId, setVisitFarmId] = useState('');
  const [visitDate, setVisitDate] = useState(clinicToday());
  const [visitPurpose, setVisitPurpose] = useState('');
  const [visitLocation, setVisitLocation] = useState('');
  const [visitFindings, setVisitFindings] = useState('');
  const [visitRecs, setVisitRecs] = useState('');
  const [visitTreatments, setVisitTreatments] = useState('');
  const [visitHerdSeen, setVisitHerdSeen] = useState('');
  const [visitSickCount, setVisitSickCount] = useState('');
  const [visitMortalityCount, setVisitMortalityCount] = useState('');
  const [visitNextDue, setVisitNextDue] = useState('');
  const [visitFee, setVisitFee] = useState('0');
  const [visitStatus, setVisitStatus] = useState<'scheduled' | 'completed' | 'pending'>('completed');

  // Herd Event form
  const [evFarmId, setEvFarmId] = useState('');
  const [evVisitId, setEvVisitId] = useState('');
  const [evDate, setEvDate] = useState(clinicToday());
  const [evType, setEvType] = useState<(typeof HERD_EVENT_TYPES)[number]>('census');
  const [evSpecies, setEvSpecies] = useState('Cattle');
  const [evGroup, setEvGroup] = useState('Main Herd');
  const [evDelta, setEvDelta] = useState('0');
  const [evTotalAfter, setEvTotalAfter] = useState('');
  const [evNotes, setEvNotes] = useState('');

  // Report Modal
  const [reportBundle, setReportBundle] = useState<FarmVisitReportBundle | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportSaving, setReportSaving] = useState(false);
  const [repFindings, setRepFindings] = useState('');
  const [repRecs, setRepRecs] = useState('');
  const [repTreatments, setRepTreatments] = useState('');
  const [repHerdSeen, setRepHerdSeen] = useState('');
  const [repSick, setRepSick] = useState('');
  const [repMortality, setRepMortality] = useState('');
  const [repNextDue, setRepNextDue] = useState('');
  const [repSignature, setRepSignature] = useState('');
  const [repStatus, setRepStatus] = useState<'pending' | 'scheduled' | 'completed' | 'cancelled'>('completed');

  const loadFromCache = useCallback(async () => {
    const [cachedFarms, cachedVisits, cachedCusts, cachedEvents] = await Promise.all([
      offlineDb.farms.toArray(),
      offlineDb.farmVisits.toArray(),
      offlineDb.customers.toArray(),
      offlineDb.herdEvents.toArray(),
    ]);
    const custOpts = cachedCusts
      .filter((c) => typeof c.serverId === 'number' || typeof c.data['id'] === 'number')
      .map((c) => ({
        id: Number(c.serverId ?? c.data['id']),
        fullName: String(c.data['fullName'] ?? 'Client'),
        phone: String(c.data['phone'] ?? ''),
        location: String(c.data['location'] ?? ''),
      }));
    setCustomers(custOpts);
    const custMap = new Map(custOpts.map((c) => [c.id, c.fullName]));
    const farmRowsMapped: FarmRow[] = cachedFarms.map((f) => ({
      id: f.serverId,
      clientMutationId: f.clientMutationId,
      customerId: Number(f.data['customerId'] ?? 0),
      customerName: String(f.data['customerName'] ?? custMap.get(Number(f.data['customerId'])) ?? 'Client'),
      farmName: String(f.data['farmName'] ?? ''),
      location: String(f.data['location'] ?? ''),
      primarySpecies: String(f.data['primarySpecies'] ?? 'Cattle'),
      sizeDescription: (f.data['sizeDescription'] as string | null) ?? null,
      syncState: f.syncState === 'pending' ? 'pending' : 'synced',
    }));
    const farmMap = new Map(farmRowsMapped.filter((f) => typeof f.id === 'number').map((f) => [f.id!, f.farmName]));
    setFarms(farmRowsMapped);
    setVisits(
      cachedVisits.map((v) => ({
        id: v.serverId,
        clientMutationId: v.clientMutationId,
        reportNumber: (v.data['reportNumber'] as string | null) ?? null,
        customerId: Number(v.data['customerId'] ?? 0),
        customerName: String(v.data['customerName'] ?? custMap.get(Number(v.data['customerId'])) ?? 'Client'),
        farmId: v.data['farmId'] ? Number(v.data['farmId']) : null,
        farmName: String(v.data['farmName'] ?? '—'),
        visitDate: String(v.data['visitDate'] ?? ''),
        purpose: String(v.data['purpose'] ?? ''),
        location: String(v.data['location'] ?? ''),
        findings: (v.data['findings'] as string | null) ?? null,
        recommendations: (v.data['recommendations'] as string | null) ?? null,
        herdSizeSeen: v.data['herdSizeSeen'] != null ? Number(v.data['herdSizeSeen']) : null,
        sickCount: v.data['sickCount'] != null ? Number(v.data['sickCount']) : null,
        mortalityCount: v.data['mortalityCount'] != null ? Number(v.data['mortalityCount']) : null,
        treatmentsSummary: (v.data['treatmentsSummary'] as string | null) ?? null,
        nextVisitDueDate: (v.data['nextVisitDueDate'] as string | null) ?? null,
        vetSignatureName: (v.data['vetSignatureName'] as string | null) ?? null,
        status: String(v.data['status'] ?? 'scheduled'),
        feeUgx: (v.data['feeUgx'] as string | number) ?? 0,
        syncState: v.syncState === 'pending' ? 'pending' : 'synced',
      })),
    );
    setHerdEvents(
      cachedEvents.map((e) => ({
        id: e.serverId,
        clientMutationId: e.clientMutationId,
        farmId: Number(e.data['farmId'] ?? 0),
        farmName: String(e.data['farmName'] ?? farmMap.get(Number(e.data['farmId'])) ?? 'Farm'),
        customerId: e.data['customerId'] ? Number(e.data['customerId']) : undefined,
        customerName: String(e.data['customerName'] ?? custMap.get(Number(e.data['customerId'])) ?? 'Owner'),
        farmVisitId: e.data['farmVisitId'] ? Number(e.data['farmVisitId']) : null,
        eventDate: String(e.data['eventDate'] ?? ''),
        eventType: String(e.data['eventType'] ?? 'census'),
        species: String(e.data['species'] ?? 'Cattle'),
        groupName: String(e.data['groupName'] ?? 'Main Herd'),
        headCountDelta: Number(e.data['headCountDelta'] ?? 0),
        totalAfter: e.data['totalAfter'] != null ? Number(e.data['totalAfter']) : null,
        notes: (e.data['notes'] as string | null) ?? null,
        recordedByName: (e.data['recordedByName'] as string | null) ?? null,
        syncState: e.syncState === 'pending' ? 'pending' : 'synced',
      })),
    );
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      await loadFromCache();
      setLoading(false);
      return;
    }
    try {
      const [fRes, vRes, cRes, hRes] = await Promise.all([
        authFetch('/api/farms'),
        authFetch('/api/farm-visits'),
        authFetch('/api/portal/customers'),
        authFetch('/api/farms/herd-events'),
      ]);
      if (fRes.ok) {
        const d = (await fRes.json()) as { farms: FarmRow[] };
        setFarms(d.farms);
      }
      if (vRes.ok) {
        const d = (await vRes.json()) as { visits: VisitRow[] };
        setVisits(d.visits);
      }
      if (cRes.ok) {
        const d = (await cRes.json()) as { items: CustomerOption[] };
        setCustomers(d.items ?? []);
      }
      if (hRes.ok) {
        const d = (await hRes.json()) as { events: HerdEventRow[] };
        setHerdEvents(d.events ?? []);
      }
    } catch {
      await loadFromCache();
    } finally {
      setLoading(false);
    }
  }, [isOnline, loadFromCache]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreateFarm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      customerId: Number(farmCustId),
      farmName: farmName.trim(),
      location: farmLocation.trim(),
      primarySpecies: farmSpecies,
      sizeDescription: farmSize.trim() || null,
    };
    if (!isOnline) {
      await queueOfflineMutation('farms', 'create', payload, createMutationId());
      setNotice('Farm saved offline — will sync automatically when reconnected.');
      setFarmName('');
      setFarmLocation('');
      setFarmSize('');
      await loadFromCache();
      return;
    }
    const res = await authFetch('/api/farms', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? 'Unable to register farm.');
      return;
    }
    setNotice('Farm registered.');
    setFarmName('');
    setFarmLocation('');
    setFarmSize('');
    await load();
  };

  const handleCreateVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      customerId: Number(visitCustId),
      farmId: visitFarmId ? Number(visitFarmId) : null,
      visitDate,
      purpose: visitPurpose.trim(),
      location: visitLocation.trim(),
      findings: visitFindings.trim() || null,
      recommendations: visitRecs.trim() || null,
      treatmentsSummary: visitTreatments.trim() || null,
      herdSizeSeen: visitHerdSeen !== '' ? Number(visitHerdSeen) : null,
      sickCount: visitSickCount !== '' ? Number(visitSickCount) : null,
      mortalityCount: visitMortalityCount !== '' ? Number(visitMortalityCount) : null,
      nextVisitDueDate: visitNextDue || null,
      status: visitStatus,
      feeUgx: Number(visitFee || 0),
    };
    if (!isOnline) {
      await queueOfflineMutation('farm_visits', 'create', payload, createMutationId());
      setNotice('Farm visit saved offline — will sync automatically when reconnected.');
      setVisitPurpose('');
      setVisitLocation('');
      setVisitFindings('');
      setVisitRecs('');
      setVisitTreatments('');
      setVisitHerdSeen('');
      setVisitSickCount('');
      setVisitMortalityCount('');
      setVisitNextDue('');
      setVisitFee('0');
      await loadFromCache();
      return;
    }
    const res = await authFetch('/api/farm-visits', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? 'Unable to record farm visit.');
      return;
    }
    setNotice('Farm visit recorded.');
    setVisitPurpose('');
    setVisitLocation('');
    setVisitFindings('');
    setVisitRecs('');
    setVisitTreatments('');
    setVisitHerdSeen('');
    setVisitSickCount('');
    setVisitMortalityCount('');
    setVisitNextDue('');
    setVisitFee('0');
    await load();
  };

  const handleCreateHerdEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    if (!evFarmId) {
      setError('Select a farm to record the herd event.');
      return;
    }
    const rawDelta = Number(evDelta || 0);
    const normalizedDelta =
      (evType === 'mortality' || evType === 'sale') && rawDelta > 0 ? -rawDelta : rawDelta;
    const payload = {
      farmId: Number(evFarmId),
      farmVisitId: evVisitId ? Number(evVisitId) : null,
      eventDate: evDate,
      eventType: evType,
      species: evSpecies.trim(),
      groupName: evGroup.trim() || 'Main Herd',
      headCountDelta: normalizedDelta,
      totalAfter: evTotalAfter !== '' ? Number(evTotalAfter) : null,
      notes: evNotes.trim() || null,
    };
    if (!isOnline) {
      await queueOfflineMutation('herd_events', 'create', payload, createMutationId());
      setNotice('Herd event saved offline — will sync automatically when reconnected.');
      setEvDelta('0');
      setEvTotalAfter('');
      setEvNotes('');
      await loadFromCache();
      return;
    }
    const res = await authFetch('/api/farms/herd-events', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error ?? 'Unable to record herd event.');
      return;
    }
    setNotice('Herd event logged.');
    setEvDelta('0');
    setEvTotalAfter('');
    setEvNotes('');
    await load();
  };

  const openReport = async (visitId: number) => {
    setError(null);
    setReportLoading(true);
    try {
      const res = await authFetch(`/api/farm-visits/${visitId}/report`);
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setError(d.error ?? 'Unable to load farm visit report.');
        return;
      }
      const data = (await res.json()) as FarmVisitReportBundle;
      setReportBundle(data);
      setRepFindings(data.visit.findings ?? '');
      setRepRecs(data.visit.recommendations ?? '');
      setRepTreatments(data.visit.treatmentsSummary ?? '');
      setRepHerdSeen(data.visit.herdSizeSeen != null ? String(data.visit.herdSizeSeen) : '');
      setRepSick(data.visit.sickCount != null ? String(data.visit.sickCount) : '');
      setRepMortality(data.visit.mortalityCount != null ? String(data.visit.mortalityCount) : '');
      setRepNextDue(data.visit.nextVisitDueDate ?? '');
      setRepSignature(data.visit.vetSignatureName ?? '');
      setRepStatus(
        (['pending', 'scheduled', 'completed', 'cancelled'].includes(data.visit.status)
          ? data.visit.status
          : 'completed') as typeof repStatus,
      );
    } catch {
      setError('Network error loading farm visit report.');
    } finally {
      setReportLoading(false);
    }
  };

  const saveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportBundle?.visit.id) return;
    setReportSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/farm-visits/${reportBundle.visit.id}/report`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: repStatus,
          findings: repFindings.trim() || null,
          recommendations: repRecs.trim() || null,
          treatmentsSummary: repTreatments.trim() || null,
          herdSizeSeen: repHerdSeen !== '' ? Number(repHerdSeen) : null,
          sickCount: repSick !== '' ? Number(repSick) : null,
          mortalityCount: repMortality !== '' ? Number(repMortality) : null,
          nextVisitDueDate: repNextDue || null,
          vetSignatureName: repSignature.trim() || null,
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setError(d.error ?? 'Unable to save farm visit report.');
        return;
      }
      const d = (await res.json()) as { visit: VisitRow };
      setReportBundle((prev) => (prev ? { ...prev, visit: { ...prev.visit, ...d.visit } } : null));
      setNotice(`Farm visit report ${d.visit.reportNumber ?? ''} saved.`);
      await load();
    } finally {
      setReportSaving(false);
    }
  };

  const totalBirths = herdEvents
    .filter((e) => e.eventType === 'birth')
    .reduce((acc, e) => acc + Math.abs(Number(e.headCountDelta || 0)), 0);
  const totalMortalities = herdEvents
    .filter((e) => e.eventType === 'mortality')
    .reduce((acc, e) => acc + Math.abs(Number(e.headCountDelta || 0)), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Farm Management & Field Visits
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Register client farms, track herd/flock census events, and issue structured printable farm visit reports offline or online.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap rounded-md border border-sage-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('visits')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold ${
                tab === 'visits' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
              }`}
            >
              <CalendarCheck2 className="h-3.5 w-3.5" aria-hidden="true" />
              Field Visits ({visits.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('farms')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold ${
                tab === 'farms' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
              }`}
            >
              <Tractor className="h-3.5 w-3.5" aria-hidden="true" />
              Farms ({farms.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('herd')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold ${
                tab === 'herd' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
              }`}
            >
              <Activity className="h-3.5 w-3.5" aria-hidden="true" />
              Herd Events & Census ({herdEvents.length})
            </button>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {!isOnline && (
        <p className="flex items-center gap-2 rounded-md border border-gold-300 bg-gold-50 px-3 py-2 text-xs text-ink-800 print:hidden">
          <WifiOff className="h-4 w-4 text-gold-700 shrink-0" aria-hidden="true" />
          Offline mode — showing locally cached farms, visits, and herd events. New entries queue automatically for sync.
        </p>
      )}
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 print:hidden">{error}</div>}
      {notice && <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900 print:hidden">{notice}</div>}

      {tab === 'farms' && (
        <div className="space-y-6">
          {canManage && (
            <form onSubmit={(e) => void handleCreateFarm(e)} className="rounded-lg border border-sage-200 bg-white p-5 grid gap-3 sm:grid-cols-5 items-end">
              <div className="space-y-1">
                <Label htmlFor="fm-cust">Owner *</Label>
                <Select id="fm-cust" required value={farmCustId} onChange={(e) => setFarmCustId(e.target.value)}>
                  <option value="">Select owner…</option>
                  {customers.map((c) => (
                    <option key={c.id} value={String(c.id)}>{c.fullName}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="fm-name">Farm name *</Label>
                <Input id="fm-name" required value={farmName} onChange={(e) => setFarmName(e.target.value)} placeholder="e.g. Kasanje Dairy Farm" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="fm-loc">Location *</Label>
                <Input id="fm-loc" required value={farmLocation} onChange={(e) => setFarmLocation(e.target.value)} placeholder="Area / parish" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="fm-sp">Primary species</Label>
                <Select id="fm-sp" value={farmSpecies} onChange={(e) => setFarmSpecies(e.target.value)}>
                  <option value="Cattle">Cattle</option>
                  <option value="Poultry">Poultry</option>
                  <option value="Goats & Sheep">Goats & Sheep</option>
                  <option value="Pigs">Pigs</option>
                  <option value="Mixed Livestock">Mixed Livestock</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="fm-size">Size / herd note</Label>
                <Input id="fm-size" value={farmSize} onChange={(e) => setFarmSize(e.target.value)} placeholder="e.g. 25 dairy cows" />
              </div>
              <div className="sm:col-span-5 flex justify-end">
                <Button type="submit" size="sm">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {isOnline ? 'Register Farm' : 'Queue Offline Farm'}
                </Button>
              </div>
            </form>
          )}
          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Farm Name</th>
                  <th className="px-4 py-3">Owner</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Species</th>
                  <th className="px-4 py-3">Size</th>
                  <th className="px-4 py-3">Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {farms.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-ink-500">
                      No farms recorded yet.
                    </td>
                  </tr>
                ) : (
                  farms.map((f) => (
                    <tr key={f.id ?? f.clientMutationId}>
                      <td className="px-4 py-3 font-medium text-ink-900">{f.farmName}</td>
                      <td className="px-4 py-3 text-ink-700">{f.customerName ?? '—'}</td>
                      <td className="px-4 py-3 text-ink-600">{f.location}</td>
                      <td className="px-4 py-3 text-ink-700">{f.primarySpecies}</td>
                      <td className="px-4 py-3 text-ink-600">{f.sizeDescription ?? '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`font-medium ${f.syncState === 'pending' ? 'text-gold-700' : 'text-forest-800'}`}>
                          {f.syncState === 'pending' ? 'Pending sync' : 'Synced'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'visits' && (
        <div className="space-y-6">
          {canManage && (
            <form onSubmit={(e) => void handleCreateVisit(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="fv-cust">Client *</Label>
                  <Select id="fv-cust" required value={visitCustId} onChange={(e) => {
                    setVisitCustId(e.target.value);
                    const c = customers.find((x) => String(x.id) === e.target.value);
                    if (c?.location && !visitLocation) setVisitLocation(c.location);
                  }}>
                    <option value="">Select client…</option>
                    {customers.map((c) => (
                      <option key={c.id} value={String(c.id)}>{c.fullName}</option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-farm">Farm (optional)</Label>
                  <Select id="fv-farm" value={visitFarmId} onChange={(e) => setVisitFarmId(e.target.value)}>
                    <option value="">No specific farm</option>
                    {farms.filter((f) => typeof f.id === 'number' && (!visitCustId || String(f.customerId) === visitCustId)).map((f) => (
                      <option key={f.id} value={String(f.id)}>{f.farmName}</option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-date">Visit date *</Label>
                  <Input id="fv-date" type="date" required value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-status">Status</Label>
                  <Select id="fv-status" value={visitStatus} onChange={(e) => setVisitStatus(e.target.value as 'scheduled' | 'completed' | 'pending')}>
                    <option value="completed">Completed</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="pending">Pending</option>
                  </Select>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="fv-purpose">Purpose *</Label>
                  <Input id="fv-purpose" required value={visitPurpose} onChange={(e) => setVisitPurpose(e.target.value)} placeholder="e.g. Herd vaccination, mastitis check" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-loc">Location *</Label>
                  <Input id="fv-loc" required value={visitLocation} onChange={(e) => setVisitLocation(e.target.value)} placeholder="Village / landmark" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-fee">Fee (UGX)</Label>
                  <Input id="fv-fee" type="number" min={0} value={visitFee} onChange={(e) => setVisitFee(e.target.value)} className="font-mono" />
                </div>
              </div>
              <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="fv-seen">Herd size seen</Label>
                  <Input id="fv-seen" type="number" min={0} value={visitHerdSeen} onChange={(e) => setVisitHerdSeen(e.target.value)} placeholder="Head count" className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-sick">Sick count</Label>
                  <Input id="fv-sick" type="number" min={0} value={visitSickCount} onChange={(e) => setVisitSickCount(e.target.value)} placeholder="0" className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-mort">Mortality count</Label>
                  <Input id="fv-mort" type="number" min={0} value={visitMortalityCount} onChange={(e) => setVisitMortalityCount(e.target.value)} placeholder="0" className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-next">Next visit due</Label>
                  <Input id="fv-next" type="date" value={visitNextDue} onChange={(e) => setVisitNextDue(e.target.value)} />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="fv-find">Clinical / herd findings</Label>
                  <Textarea id="fv-find" rows={2} value={visitFindings} onChange={(e) => setVisitFindings(e.target.value)} placeholder="Observations made on site…" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-tx">Treatments administered</Label>
                  <Textarea id="fv-tx" rows={2} value={visitTreatments} onChange={(e) => setVisitTreatments(e.target.value)} placeholder="Drugs, dosages, vaccines given…" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fv-rec">Recommendations</Label>
                  <Textarea id="fv-rec" rows={2} value={visitRecs} onChange={(e) => setVisitRecs(e.target.value)} placeholder="Biosecurity, feeding, or follow-up steps…" />
                </div>
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {isOnline ? 'Save Farm Visit' : 'Save Visit Offline'}
                </Button>
              </div>
            </form>
          )}
          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Date / Ref</th>
                  <th className="px-4 py-3">Client / Farm</th>
                  <th className="px-4 py-3">Purpose</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3 text-right">Fee</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Sync</th>
                  <th className="px-4 py-3 text-right">Report</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {visits.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-ink-500">
                      No farm visits logged yet.
                    </td>
                  </tr>
                ) : (
                  visits.map((v) => (
                    <tr key={v.id ?? v.clientMutationId}>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono text-ink-700">{v.visitDate}</div>
                        {v.reportNumber && (
                          <div className="font-mono text-[10px] text-ink-400">{v.reportNumber}</div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink-900">{v.customerName ?? 'Client'}</div>
                        <div className="text-[11px] text-ink-500">{v.farmName ?? '—'}</div>
                      </td>
                      <td className="px-4 py-3 text-ink-800">{v.purpose}</td>
                      <td className="px-4 py-3 text-ink-600">{v.location}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        UGX {Math.round(Number(v.feeUgx ?? 0)).toLocaleString('en-UG')}
                      </td>
                      <td className="px-4 py-3 capitalize text-ink-700">{v.status}</td>
                      <td className="px-4 py-3">
                        <span className={`font-medium ${v.syncState === 'pending' ? 'text-gold-700' : 'text-forest-800'}`}>
                          {v.syncState === 'pending' ? 'Pending sync' : 'Synced'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {typeof v.id === 'number' && v.syncState !== 'pending' ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-[11px]"
                            disabled={!isOnline || reportLoading}
                            onClick={() => void openReport(v.id!)}
                          >
                            <FileText className="h-3 w-3" aria-hidden="true" />
                            Report
                          </Button>
                        ) : (
                          <span className="text-[11px] text-ink-400">Sync first</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'herd' && (
        <div className="space-y-6">
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500">Tracked Farms</p>
              <p className="mt-1 font-mono text-2xl font-bold text-ink-900 tabular-nums">{farms.length}</p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500">Logged Events</p>
              <p className="mt-1 font-mono text-2xl font-bold text-ink-900 tabular-nums">{herdEvents.length}</p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500">Births Recorded</p>
              <p className="mt-1 font-mono text-2xl font-bold text-forest-800 tabular-nums">+{totalBirths}</p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500">Mortalities Recorded</p>
              <p className="mt-1 font-mono text-2xl font-bold text-red-700 tabular-nums">{totalMortalities}</p>
            </div>
          </div>

          {canManage && (
            <form onSubmit={(e) => void handleCreateHerdEvent(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h2 className="font-display text-sm font-bold text-ink-900">Log Herd / Flock Event</h2>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="he-farm">Farm *</Label>
                  <Select id="he-farm" required value={evFarmId} onChange={(e) => {
                    setEvFarmId(e.target.value);
                    const f = farms.find((x) => String(x.id) === e.target.value);
                    if (f?.primarySpecies) setEvSpecies(f.primarySpecies);
                  }}>
                    <option value="">Select farm…</option>
                    {farms.filter((f) => typeof f.id === 'number').map((f) => (
                      <option key={f.id} value={String(f.id)}>{f.farmName} ({f.customerName ?? 'Owner'})</option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="he-type">Event type *</Label>
                  <Select id="he-type" value={evType} onChange={(e) => setEvType(e.target.value as (typeof HERD_EVENT_TYPES)[number])}>
                    {HERD_EVENT_TYPES.map((t) => (
                      <option key={t} value={t} className="capitalize">{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="he-date">Event date *</Label>
                  <Input id="he-date" type="date" required value={evDate} onChange={(e) => setEvDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="he-visit">Linked Visit (optional)</Label>
                  <Select id="he-visit" value={evVisitId} onChange={(e) => setEvVisitId(e.target.value)}>
                    <option value="">None</option>
                    {visits
                      .filter((v) => typeof v.id === 'number' && (!evFarmId || String(v.farmId) === evFarmId))
                      .map((v) => (
                        <option key={v.id} value={String(v.id)}>
                          {v.visitDate} · {v.purpose.slice(0, 30)}
                        </option>
                      ))}
                  </Select>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="he-sp">Species *</Label>
                  <Input id="he-sp" required value={evSpecies} onChange={(e) => setEvSpecies(e.target.value)} placeholder="e.g. Cattle, Poultry" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="he-grp">Group / Paddock / House</Label>
                  <Input id="he-grp" value={evGroup} onChange={(e) => setEvGroup(e.target.value)} placeholder="e.g. Main Herd, Broiler House A" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="he-delta">Head count change</Label>
                  <Input id="he-delta" type="number" value={evDelta} onChange={(e) => setEvDelta(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="he-tot">Total after event</Label>
                  <Input id="he-tot" type="number" min={0} value={evTotalAfter} onChange={(e) => setEvTotalAfter(e.target.value)} placeholder="Optional census total" className="font-mono" />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="he-notes">Notes / observations</Label>
                <Textarea id="he-notes" rows={2} value={evNotes} onChange={(e) => setEvNotes(e.target.value)} placeholder="Batch vaccine name, mortality symptoms, paddock movement details…" />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {isOnline ? 'Save Herd Event' : 'Queue Herd Event Offline'}
                </Button>
              </div>
            </form>
          )}

          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Farm / Group</th>
                  <th className="px-4 py-3">Event</th>
                  <th className="px-4 py-3">Species</th>
                  <th className="px-4 py-3 text-right">Delta</th>
                  <th className="px-4 py-3 text-right">Total After</th>
                  <th className="px-4 py-3">Notes</th>
                  <th className="px-4 py-3">Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {herdEvents.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-ink-500">
                      No herd events recorded yet.
                    </td>
                  </tr>
                ) : (
                  herdEvents.map((e) => (
                    <tr key={e.id ?? e.clientMutationId}>
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-ink-700">{e.eventDate}</td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink-900">{e.farmName ?? `Farm #${e.farmId}`}</div>
                        <div className="text-[11px] text-ink-500">{e.groupName}</div>
                      </td>
                      <td className="px-4 py-3 capitalize font-medium text-forest-900">{e.eventType}</td>
                      <td className="px-4 py-3 text-ink-700">{e.species}</td>
                      <td className={`px-4 py-3 text-right font-mono tabular-nums font-semibold ${e.headCountDelta < 0 ? 'text-red-700' : e.headCountDelta > 0 ? 'text-forest-800' : 'text-ink-500'}`}>
                        {e.headCountDelta > 0 ? `+${e.headCountDelta}` : e.headCountDelta}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-ink-700">
                        {e.totalAfter != null ? e.totalAfter : '—'}
                      </td>
                      <td className="px-4 py-3 text-ink-600 max-w-xs truncate">{e.notes ?? '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`font-medium ${e.syncState === 'pending' ? 'text-gold-700' : 'text-forest-800'}`}>
                          {e.syncState === 'pending' ? 'Pending sync' : 'Synced'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Printable Farm Visit Report Modal */}
      {reportBundle && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4 print:static print:bg-white print:p-0">
          <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-xl bg-white shadow-xl p-6 space-y-5 print:max-h-none print:shadow-none print:rounded-none">
            <div className="flex items-start justify-between gap-4 border-b border-sage-200 pb-4">
              <div>
                <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-forest-800">
                  {BUSINESS.name} · Official Farm Visit Report
                </p>
                <h2 className="font-display text-xl font-bold text-ink-900 mt-0.5">
                  {reportBundle.visit.reportNumber || `Visit #${reportBundle.visit.id}`}
                </h2>
                <p className="text-xs text-ink-500">
                  {reportBundle.visit.visitDate} · {reportBundle.visit.location} · {BUSINESS.phones[0].display}
                </p>
              </div>
              <div className="flex items-center gap-2 print:hidden">
                <Button type="button" variant="outline" size="sm" onClick={() => window.print()}>
                  <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                  Print Report
                </Button>
                <button
                  type="button"
                  onClick={() => setReportBundle(null)}
                  aria-label="Close report"
                  className="rounded-md p-1.5 text-ink-500 hover:bg-sage-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-sage-200 bg-sage-50/50 p-4 text-xs">
              <div>
                <p className="text-[10px] font-semibold uppercase text-ink-400">Client / Farm Owner</p>
                <p className="font-semibold text-ink-900">{reportBundle.owner?.fullName ?? '—'}</p>
                <p className="text-ink-600">{reportBundle.owner?.phone ?? ''}</p>
              </div>
              <div>
                <p className="text-[10px] font-semibold uppercase text-ink-400">Farm & Herd</p>
                <p className="font-semibold text-ink-900">
                  {reportBundle.farm?.farmName ?? 'Field / On-Site Visit'}
                </p>
                <p className="text-ink-600">
                  {reportBundle.farm ? `${reportBundle.farm.primarySpecies} · ${reportBundle.farm.location}` : reportBundle.visit.location}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-[10px] font-semibold uppercase text-ink-400">Purpose of Visit</p>
                <p className="font-medium text-ink-900">{reportBundle.visit.purpose}</p>
              </div>
            </div>

            <form onSubmit={(e) => void saveReport(e)} className="space-y-4">
              <div className="grid gap-3 grid-cols-2 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="rep-seen">Herd Seen</Label>
                  <Input id="rep-seen" type="number" min={0} disabled={!canManage} value={repHerdSeen} onChange={(e) => setRepHerdSeen(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rep-sick">Sick Count</Label>
                  <Input id="rep-sick" type="number" min={0} disabled={!canManage} value={repSick} onChange={(e) => setRepSick(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rep-mort">Mortality</Label>
                  <Input id="rep-mort" type="number" min={0} disabled={!canManage} value={repMortality} onChange={(e) => setRepMortality(e.target.value)} className="font-mono" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rep-status">Status</Label>
                  <Select id="rep-status" disabled={!canManage} value={repStatus} onChange={(e) => setRepStatus(e.target.value as typeof repStatus)}>
                    <option value="completed">Completed</option>
                    <option value="scheduled">Scheduled</option>
                    <option value="pending">Pending</option>
                    <option value="cancelled">Cancelled</option>
                  </Select>
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="rep-find">Clinical & Herd Findings</Label>
                <Textarea id="rep-find" rows={3} disabled={!canManage} value={repFindings} onChange={(e) => setRepFindings(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rep-tx">Treatments & Interventions Administered</Label>
                <Textarea id="rep-tx" rows={3} disabled={!canManage} value={repTreatments} onChange={(e) => setRepTreatments(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="rep-rec">Biosecurity & Management Recommendations</Label>
                <Textarea id="rep-rec" rows={3} disabled={!canManage} value={repRecs} onChange={(e) => setRepRecs(e.target.value)} />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="rep-next">Next Recommended Visit</Label>
                  <Input id="rep-next" type="date" disabled={!canManage} value={repNextDue} onChange={(e) => setRepNextDue(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rep-sig">Attending Veterinarian Signature</Label>
                  <Input id="rep-sig" disabled={!canManage} value={repSignature} onChange={(e) => setRepSignature(e.target.value)} placeholder="Dr. Name" />
                </div>
              </div>

              {reportBundle.herdEvents.length > 0 && (
                <div className="space-y-1.5 border-t border-sage-200 pt-3">
                  <p className="text-[11px] font-semibold uppercase text-ink-500">Linked Herd Events</p>
                  <ul className="divide-y divide-sage-100 rounded border border-sage-200 text-xs">
                    {reportBundle.herdEvents.map((ev) => (
                      <li key={ev.id} className="flex items-center justify-between px-3 py-2">
                        <span className="capitalize font-medium text-ink-900">{ev.eventType} · {ev.species} ({ev.groupName})</span>
                        <span className="font-mono text-ink-600">{ev.headCountDelta > 0 ? `+${ev.headCountDelta}` : ev.headCountDelta}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {reportBundle.invoices.length > 0 && (
                <div className="space-y-1.5 border-t border-sage-200 pt-3">
                  <p className="text-[11px] font-semibold uppercase text-ink-500">Linked Invoices</p>
                  <ul className="divide-y divide-sage-100 rounded border border-sage-200 text-xs">
                    {reportBundle.invoices.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between px-3 py-2">
                        <span className="font-mono font-medium text-ink-900">{inv.invoiceNumber}</span>
                        <span className="font-mono text-ink-700">
                          UGX {Math.round(Number(inv.totalUgx)).toLocaleString('en-UG')} · <span className="capitalize">{inv.status}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {canManage && (
                <div className="flex justify-end gap-2 border-t border-sage-200 pt-4 print:hidden">
                  <Button type="button" variant="outline" size="sm" onClick={() => setReportBundle(null)}>
                    Close
                  </Button>
                  <Button type="submit" size="sm" disabled={reportSaving || !isOnline}>
                    {reportSaving ? 'Saving…' : 'Save Official Report'}
                  </Button>
                </div>
              )}
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

