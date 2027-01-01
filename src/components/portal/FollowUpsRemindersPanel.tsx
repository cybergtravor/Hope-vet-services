/**
 * @fileoverview Unified Customer Follow-up Queue & Automated Vaccination/Deworming Reminders.
 * Connects directly to existing `animals`, `vaccinations`, `dewormings`, `follow_up_visits`,
 * and `notifications`. Supports offline queuing of new follow-ups via `queueOfflineMutation`.
 */
import { addDays, clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useState } from 'react';
import {
  BellRing,
  CalendarClock,
  CheckCircle2,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Send,
  WifiOff,
} from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';

interface FollowUpRow {
  id?: number;
  clientMutationId?: string;
  animalId: number;
  animalCode?: string;
  animalName?: string;
  species?: string;
  customerName?: string;
  customerPhone?: string;
  dueDate: string;
  reason: string;
  status: string;
  assignedToName?: string | null;
  contactChannel?: string | null;
  contactOutcome?: string | null;
  lastContactedAt?: string | null;
  notes?: string | null;
  isOverdue?: boolean;
  syncState?: 'synced' | 'pending';
}

interface ReminderRow {
  dedupeKey: string;
  reminderType: 'vaccination' | 'deworming' | 'follow_up';
  sourceId: number;
  animalId: number;
  animalCode: string;
  animalName: string;
  species: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  label: string;
  dueDate: string;
  daysUntilDue: number;
  isOverdue: boolean;
  logId: number | null;
  logStatus: string | null;
  lastSentAt: string | null;
  lastChannel: string | null;
}

interface AnimalOption {
  id: number;
  animalCode: string;
  tagOrName: string;
  species: string;
}

function buildWhatsAppHref(phone: string | undefined, message: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^\d]/g, '');
  if (digits.length < 9) return null;
  const intl = digits.startsWith('0') ? `256${digits.slice(1)}` : digits;
  return `https://wa.me/${intl}?text=${encodeURIComponent(message)}`;
}

export function FollowUpsRemindersPanel({
  isOnline,
  canManage,
  onOpenAnimal,
}: {
  isOnline: boolean;
  canManage: boolean;
  onOpenAnimal?: (animalId: number) => void;
}) {
  const [tab, setTab] = useState<'reminders' | 'followups'>('reminders');
  const [daysWindow, setDaysWindow] = useState('30');
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [remSummary, setRemSummary] = useState({ total: 0, overdue: 0, dueSoon: 0, dispatched: 0 });
  const [followUps, setFollowUps] = useState<FollowUpRow[]>([]);
  const [animals, setAnimals] = useState<AnimalOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'scheduled' | 'overdue' | 'completed'>('all');

  // New follow-up form
  const [fuAnimalId, setFuAnimalId] = useState('');
  const [fuDate, setFuDate] = useState(addDays(clinicToday(), 7));
  const [fuReason, setFuReason] = useState('');
  const [fuChannel, setFuChannel] = useState<'phone' | 'whatsapp' | 'sms' | 'in_person'>('phone');
  const [fuNotes, setFuNotes] = useState('');

  // Contact outcome note modal
  const [contactTarget, setContactTarget] = useState<FollowUpRow | null>(null);
  const [outcomeText, setOutcomeText] = useState('');
  const [outcomeChannel, setOutcomeChannel] = useState<'phone' | 'whatsapp' | 'sms' | 'in_person'>('phone');
  const [outcomeStatus, setOutcomeStatus] = useState<'scheduled' | 'completed' | 'missed'>('completed');

  const loadOffline = useCallback(async () => {
    const [cachedFu, cachedAnimals] = await Promise.all([
      offlineDb.followUps.toArray(),
      offlineDb.animals.toArray(),
    ]);
    const today = clinicToday();
    const aOpts = cachedAnimals
      .filter((a) => typeof a.serverId === 'number')
      .map((a) => ({
        id: Number(a.serverId),
        animalCode: String(a.data['animalCode'] ?? `HVS-${a.serverId}`),
        tagOrName: String(a.data['tagOrName'] ?? 'Patient'),
        species: String(a.data['species'] ?? ''),
      }));
    setAnimals(aOpts);
    const aMap = new Map(aOpts.map((a) => [a.id, a]));
    setFollowUps(
      cachedFu.map((f) => {
        const aid = Number(f.data['animalId'] ?? 0);
        const an = aMap.get(aid);
        const dueDate = String(f.data['dueDate'] ?? '');
        const status = String(f.data['status'] ?? 'scheduled');
        return {
          id: f.serverId,
          clientMutationId: f.clientMutationId,
          animalId: aid,
          animalCode: an?.animalCode ?? `HVS-${aid}`,
          animalName: an?.tagOrName ?? 'Patient',
          species: an?.species ?? '',
          dueDate,
          reason: String(f.data['reason'] ?? ''),
          status,
          contactChannel: (f.data['contactChannel'] as string | null) ?? null,
          notes: (f.data['notes'] as string | null) ?? null,
          isOverdue: status === 'scheduled' && dueDate < today,
          syncState: f.syncState === 'pending' ? 'pending' : 'synced',
        };
      }),
    );
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      await loadOffline();
      setLoading(false);
      return;
    }
    try {
      const [remRes, fuRes, patRes] = await Promise.all([
        authFetch(`/api/clinic/reminders/upcoming?days=${encodeURIComponent(daysWindow)}`),
        authFetch('/api/clinic/follow-ups'),
        authFetch('/api/clinic/patients'),
      ]);
      if (remRes.ok) {
        const d = (await remRes.json()) as {
          summary: typeof remSummary;
          reminders: ReminderRow[];
        };
        setReminders(d.reminders ?? []);
        if (d.summary) setRemSummary(d.summary);
      }
      if (fuRes.ok) {
        const d = (await fuRes.json()) as { followUps: FollowUpRow[] };
        setFollowUps(d.followUps ?? []);
      }
      if (patRes.ok) {
        const d = (await patRes.json()) as { patients: AnimalOption[] };
        setAnimals(d.patients ?? []);
      }
    } catch {
      await loadOffline();
    } finally {
      setLoading(false);
    }
  }, [isOnline, daysWindow, loadOffline]);

  useEffect(() => {
    void load();
  }, [load]);

  const dispatchReminders = async (items: ReminderRow[]) => {
    if (items.length === 0) return;
    setBusyKey(items.length === 1 ? items[0].dedupeKey : 'all');
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/clinic/reminders/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          items: items.map((i) => ({
            dedupeKey: i.dedupeKey,
            reminderType: i.reminderType,
            sourceId: i.sourceId,
            animalId: i.animalId,
            customerId: i.customerId,
            dueDate: i.dueDate,
            label: i.label,
            animalName: i.animalName,
            channel: 'in_app',
          })),
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { sentCount?: number; skippedCount?: number; error?: string };
      if (!res.ok) throw new Error(d.error || 'Unable to send reminders.');
      setNotice(`Dispatched ${d.sentCount ?? 0} reminder notification(s)${d.skippedCount ? ` (${d.skippedCount} already sent)` : ''}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reminders.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleScheduleFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const payload = {
      animalId: Number(fuAnimalId),
      dueDate: fuDate,
      reason: fuReason.trim(),
      contactChannel: fuChannel,
      notes: fuNotes.trim() || null,
    };
    if (!isOnline) {
      await queueOfflineMutation('follow_ups', 'create', payload, createMutationId());
      setNotice('Follow-up saved offline — will sync automatically when reconnected.');
      setFuReason('');
      setFuNotes('');
      await loadOffline();
      return;
    }
    const res = await authFetch('/api/clinic/follow-ups', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to schedule follow-up.');
      return;
    }
    setNotice('Follow-up added to the clinic queue.');
    setFuReason('');
    setFuNotes('');
    await load();
  };

  const submitContactOutcome = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactTarget?.id) return;
    setError(null);
    const res = await authFetch(`/api/clinic/follow-ups/${contactTarget.id}/manage`, {
      method: 'PATCH',
      body: JSON.stringify({
        status: outcomeStatus,
        contactChannel: outcomeChannel,
        contactOutcome: outcomeText.trim() || null,
        markContactedNow: true,
      }),
    });
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      setError(d.error || 'Unable to update follow-up.');
      return;
    }
    setContactTarget(null);
    setOutcomeText('');
    setNotice('Follow-up contact logged.');
    await load();
  };

  const unsentReminders = reminders.filter((r) => !r.logId);
  const filteredFollowUps = followUps.filter((f) => {
    if (statusFilter === 'overdue') return Boolean(f.isOverdue);
    if (statusFilter === 'scheduled') return f.status === 'scheduled';
    if (statusFilter === 'completed') return f.status === 'completed';
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Reminders &amp; Customer Follow-ups
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Track upcoming vaccinations and dewormings, send client reminders, and manage clinic-wide follow-up calls.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-sage-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('reminders')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold ${
                tab === 'reminders' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
              }`}
            >
              <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
              Vaccine &amp; Deworming ({remSummary.total})
            </button>
            <button
              type="button"
              onClick={() => setTab('followups')}
              className={`inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold ${
                tab === 'followups' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
              }`}
            >
              <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
              Follow-up Queue ({followUps.length})
            </button>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {!isOnline && (
        <p className="flex items-center gap-2 rounded-md border border-gold-300 bg-gold-50 px-3 py-2 text-xs text-ink-800">
          <WifiOff className="h-4 w-4 text-gold-700 shrink-0" aria-hidden="true" />
          Offline mode — showing cached follow-ups. New follow-ups queue locally and sync when reconnected.
        </p>
      )}
      {error && <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">{error}</div>}
      {notice && <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">{notice}</div>}

      {tab === 'reminders' && (
        <div className="space-y-4">
          <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-red-200 bg-red-50/70 p-4">
              <p className="text-[11px] font-medium text-red-800">Overdue</p>
              <p className="mt-1 font-mono text-2xl font-bold text-red-900 tabular-nums">{remSummary.overdue}</p>
            </div>
            <div className="rounded-lg border border-gold-300 bg-gold-50/70 p-4">
              <p className="text-[11px] font-medium text-gold-900">Due within 7 days</p>
              <p className="mt-1 font-mono text-2xl font-bold text-gold-900 tabular-nums">{remSummary.dueSoon}</p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-white p-4">
              <p className="text-[11px] font-medium text-ink-500">Total in Window</p>
              <p className="mt-1 font-mono text-2xl font-bold text-ink-900 tabular-nums">{remSummary.total}</p>
            </div>
            <div className="rounded-lg border border-sage-200 bg-sage-50/70 p-4">
              <p className="text-[11px] font-medium text-forest-900">Already Notified</p>
              <p className="mt-1 font-mono text-2xl font-bold text-forest-900 tabular-nums">{remSummary.dispatched}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Select value={daysWindow} onChange={(e) => setDaysWindow(e.target.value)} className="h-9 w-40 text-xs" aria-label="Reminder window">
              <option value="7">Next 7 days</option>
              <option value="30">Next 30 days</option>
              <option value="60">Next 60 days</option>
              <option value="90">Next 90 days</option>
            </Select>
            {canManage && isOnline && unsentReminders.length > 0 && (
              <Button
                type="button"
                size="sm"
                disabled={busyKey !== null}
                onClick={() => void dispatchReminders(unsentReminders)}
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {busyKey === 'all' ? 'Sending…' : `Send All Unsent (${unsentReminders.length})`}
              </Button>
            )}
          </div>

          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Patient</th>
                  <th className="px-4 py-3">Owner</th>
                  <th className="px-4 py-3">Reminder</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {!isOnline ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-ink-500">
                      Reconnect to run the live vaccination and deworming reminder scanner.
                    </td>
                  </tr>
                ) : reminders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-ink-500">
                      All clear — no vaccinations, dewormings, or follow-ups due in this window.
                    </td>
                  </tr>
                ) : (
                  reminders.map((r) => {
                    const waHref = buildWhatsAppHref(
                      r.customerPhone,
                      `Hello ${r.customerName}, reminder from Hope Veterinary Services for ${r.animalName} (${r.animalCode}): ${r.label} is due on ${r.dueDate}. Please reply or call us to schedule.`,
                    );
                    return (
                      <tr key={r.dedupeKey} className={r.isOverdue ? 'bg-red-50/40' : ''}>
                        <td className="px-4 py-3 font-mono whitespace-nowrap">
                          <span className={r.isOverdue ? 'font-bold text-red-800' : 'text-ink-800'}>{r.dueDate}</span>
                          <span className={`block text-[10px] ${r.isOverdue ? 'text-red-700' : 'text-ink-500'}`}>
                            {r.isOverdue ? `${Math.abs(r.daysUntilDue)}d overdue` : r.daysUntilDue === 0 ? 'Today' : `In ${r.daysUntilDue}d`}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => onOpenAnimal?.(r.animalId)}
                            className="font-semibold text-forest-900 hover:underline text-left"
                          >
                            {r.animalName}
                          </button>
                          <div className="font-mono text-[10px] text-ink-500">{r.animalCode} · {r.species}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-ink-900">{r.customerName}</div>
                          <div className="font-mono text-[10px] text-ink-500">{r.customerPhone || '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="capitalize font-semibold text-[10px] text-forest-800">{r.reminderType.replace('_', ' ')}</span>
                          <div className="text-ink-700">{r.label}</div>
                        </td>
                        <td className="px-4 py-3">
                          {r.logId ? (
                            <span className="inline-flex items-center gap-1 text-forest-800 font-medium">
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              Notified
                            </span>
                          ) : (
                            <span className="text-gold-800 font-medium">Pending</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-sage-300 bg-white px-2.5 text-[11px] font-medium text-forest-900 hover:bg-sage-50"
                            >
                              <MessageCircle className="h-3 w-3" aria-hidden="true" />
                              WhatsApp
                            </a>
                          )}
                          {canManage && !r.logId && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={busyKey !== null}
                              onClick={() => void dispatchReminders([r])}
                            >
                              <Send className="h-3 w-3" aria-hidden="true" />
                              Notify
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'followups' && (
        <div className="space-y-5">
          {canManage && (
            <form onSubmit={(e) => void handleScheduleFollowUp(e)} className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
              <h2 className="font-display text-sm font-bold text-ink-900">Schedule Customer Follow-up</h2>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <Label htmlFor="fu-anm">Patient *</Label>
                  <Select id="fu-anm" required value={fuAnimalId} onChange={(e) => setFuAnimalId(e.target.value)}>
                    <option value="">Select patient…</option>
                    {animals.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.tagOrName} ({a.animalCode})
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fu-date">Due Date *</Label>
                  <Input id="fu-date" type="date" required value={fuDate} onChange={(e) => setFuDate(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fu-ch">Preferred Channel</Label>
                  <Select id="fu-ch" value={fuChannel} onChange={(e) => setFuChannel(e.target.value as typeof fuChannel)}>
                    <option value="phone">Phone Call</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="sms">SMS</option>
                    <option value="in_person">Clinic Visit</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="fu-rsn">Reason *</Label>
                  <Input id="fu-rsn" required value={fuReason} onChange={(e) => setFuReason(e.target.value)} placeholder="e.g. Post-surgery check" />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="fu-nt">Notes (optional)</Label>
                <Input id="fu-nt" value={fuNotes} onChange={(e) => setFuNotes(e.target.value)} placeholder="Instructions for receptionist or vet…" />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {isOnline ? 'Add Follow-up' : 'Queue Offline'}
                </Button>
              </div>
            </form>
          )}

          <div className="flex flex-wrap gap-2">
            {(['all', 'overdue', 'scheduled', 'completed'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize ${
                  statusFilter === st ? 'bg-forest-800 text-white' : 'border border-sage-200 bg-white text-ink-600 hover:bg-sage-50'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div className="rounded-lg border border-sage-200 bg-white overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-200 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-4 py-3">Due Date</th>
                  <th className="px-4 py-3">Patient &amp; Owner</th>
                  <th className="px-4 py-3">Reason</th>
                  <th className="px-4 py-3">Outcome / Contact</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {filteredFollowUps.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-ink-500">
                      No follow-ups match the selected filter.
                    </td>
                  </tr>
                ) : (
                  filteredFollowUps.map((f) => {
                    const waHref = buildWhatsAppHref(
                      f.customerPhone,
                      `Hello ${f.customerName || 'Client'}, Hope Veterinary Services is following up on ${f.animalName || 'your animal'} regarding: ${f.reason}.`,
                    );
                    return (
                      <tr key={f.id ?? f.clientMutationId} className={f.isOverdue ? 'bg-red-50/40' : ''}>
                        <td className="px-4 py-3 font-mono whitespace-nowrap">
                          <span className={f.isOverdue ? 'font-bold text-red-800' : 'text-ink-800'}>{f.dueDate}</span>
                          {f.syncState === 'pending' && <span className="block text-[10px] text-gold-700 font-sans">Pending sync</span>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-ink-900">{f.animalName || `Patient #${f.animalId}`}</div>
                          <div className="text-[11px] text-ink-500">{f.customerName || '—'}{f.customerPhone ? ` · ${f.customerPhone}` : ''}</div>
                        </td>
                        <td className="px-4 py-3 text-ink-700">
                          {f.reason}
                          {f.notes && <div className="text-[11px] text-ink-500">{f.notes}</div>}
                        </td>
                        <td className="px-4 py-3 text-ink-600">
                          {f.contactOutcome ? (
                            <span>{f.contactOutcome}</span>
                          ) : f.contactChannel ? (
                            <span className="capitalize text-ink-500">{f.contactChannel.replace('_', ' ')}</span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-3 capitalize font-medium text-forest-800">{f.status}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                          {waHref && (
                            <a
                              href={waHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-sage-300 bg-white px-2 text-[11px] font-medium text-forest-900 hover:bg-sage-50"
                            >
                              <MessageCircle className="h-3 w-3" aria-hidden="true" />
                            </a>
                          )}
                          {f.customerPhone && (
                            <a
                              href={`tel:${f.customerPhone}`}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-sage-300 bg-white px-2 text-[11px] font-medium text-forest-900 hover:bg-sage-50"
                              aria-label={`Call ${f.customerName || 'client'}`}
                            >
                              <Phone className="h-3 w-3" aria-hidden="true" />
                            </a>
                          )}
                          {canManage && isOnline && typeof f.id === 'number' && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setContactTarget(f);
                                setOutcomeText(f.contactOutcome ?? '');
                                setOutcomeChannel((f.contactChannel as typeof outcomeChannel) || 'phone');
                                setOutcomeStatus(f.status === 'completed' ? 'completed' : 'completed');
                              }}
                            >
                              Log Outcome
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {contactTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form onSubmit={(e) => void submitContactOutcome(e)} className="w-full max-w-md rounded-lg border border-sage-200 bg-white p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-lg font-bold text-ink-900">Log Follow-up Outcome</h3>
            <p className="text-xs text-ink-600">
              {contactTarget.animalName} · {contactTarget.reason}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="out-st">New Status</Label>
                <Select id="out-st" value={outcomeStatus} onChange={(e) => setOutcomeStatus(e.target.value as typeof outcomeStatus)}>
                  <option value="completed">Completed</option>
                  <option value="scheduled">Keep Scheduled</option>
                  <option value="missed">Missed / No Answer</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="out-ch">Channel Used</Label>
                <Select id="out-ch" value={outcomeChannel} onChange={(e) => setOutcomeChannel(e.target.value as typeof outcomeChannel)}>
                  <option value="phone">Phone Call</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="sms">SMS</option>
                  <option value="in_person">Clinic Visit</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="out-txt">Summary / Animal Recovery Notes</Label>
              <Textarea id="out-txt" rows={3} value={outcomeText} onChange={(e) => setOutcomeText(e.target.value)} placeholder="Owner confirmed animal is recovering well…" />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setContactTarget(null)}>Cancel</Button>
              <Button type="submit">Save Outcome</Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
