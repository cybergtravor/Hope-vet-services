/**
 * @fileoverview Veterinarian & Administrator Customer Approval Dashboard.
 *
 * Security & operational guarantees:
 * - Only accessible to authenticated staff holding the `customers.approve` permission
 *   (granted to `veterinarian` and `admin` roles only, separate from receptionists,
 *   assistants, cashiers, and customers). All actions are strictly enforced server-side
 *   under `/api/vet/customer-approvals/*`.
 * - Approval decisions NEVER run offline: when disconnected, the interface shows a clear
 *   warning banner and disables all approve, reject, info-request, verification, suspend,
 *   and reactivate controls so an offline action is never mistaken for a final approval.
 * - Every decision writes an immutable entry to `customer_approval_history` displaying
 *   who reviewed/approved the account, their role, the reason, and the exact timestamp.
 */
import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  HelpCircle,
  Link2,
  MessageCircle,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  UserCheck,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { authFetch } from '@/src/lib/firebase.ts';
import type {
  CustomerApprovalHistoryEntry,
  CustomerApprovalStatus,
  CustomerProfileInfo,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Textarea } from '@/src/components/ui/fields.tsx';

type FilterStatus = CustomerApprovalStatus | 'all';
type ActionModalType = 'approve' | 'reject' | 'request_info' | 'suspend' | 'reactivate';

/** A record staff created earlier for what is probably the same person. */
interface ClinicMatch {
  id: number;
  fullName: string;
  phone: string;
  email: string | null;
  location: string;
  animalCount: number;
  createdAt: string;
}

interface CustomerApprovalListItem extends CustomerProfileInfo {
  userId: number | null;
  contactVerifiedByName?: string | null;
  updatedAt?: string;
}

const STATUS_TABS: Array<{ id: FilterStatus; label: string }> = [
  { id: 'pending_approval', label: 'Pending Review' },
  { id: 'needs_info', label: 'Needs Info' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'suspended', label: 'Suspended' },
  { id: 'all', label: 'All' },
];

const STATUS_META: Record<
  CustomerApprovalStatus,
  { label: string; badgeClass: string; icon: typeof Clock }
> = {
  pending_approval: {
    label: 'Pending Approval',
    badgeClass: 'border-gold-300 bg-gold-50 text-gold-800',
    icon: Clock,
  },
  needs_info: {
    label: 'Info Requested',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
    icon: HelpCircle,
  },
  approved: {
    label: 'Approved',
    badgeClass: 'border-sage-300 bg-sage-100 text-forest-900',
    icon: CheckCircle2,
  },
  rejected: {
    label: 'Rejected',
    badgeClass: 'border-red-200 bg-red-50 text-red-800',
    icon: XCircle,
  },
  suspended: {
    label: 'Suspended',
    badgeClass: 'border-red-300 bg-red-100 text-red-900',
    icon: Ban,
  },
  merged: {
    label: 'Linked to clinic record',
    badgeClass: 'border-sage-300 bg-sage-50 text-ink-700',
    icon: Link2,
  },
};

function formatDateTime(raw: string | null | undefined): string {
  if (!raw) return '—';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleString('en-UG');
}

function phoneToWhatsappUrl(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const normalized = digits.startsWith('0') && digits.length === 10 ? `256${digits.slice(1)}` : digits;
  return `https://wa.me/${normalized}`;
}

function formatSourceLabel(source: string | undefined): string {
  switch (source) {
    case 'offline_registration':
      return 'Offline Registration';
    case 'self_registered':
      return 'Online Self-Registration';
    case 'google_self_registered':
      return 'Google Sign-In';
    default:
      return 'Staff Created';
  }
}

function StatusBadge({ status }: { status?: CustomerApprovalStatus }) {
  const key: CustomerApprovalStatus = status && STATUS_META[status] ? status : 'pending_approval';
  const meta = STATUS_META[key];
  const Icon = meta.icon;
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}>
      <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
      {meta.label}
    </span>
  );
}

export function CustomerApprovalsManager({
  isOnline,
  onPendingCountChange,
}: {
  isOnline: boolean;
  onPendingCountChange?: (count: number) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<FilterStatus>('pending_approval');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<CustomerApprovalListItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({
    pending_approval: 0,
    needs_info: 0,
    approved: 0,
    rejected: 0,
    suspended: 0,
    all: 0,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Selected profile drawer state
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detailCustomer, setDetailCustomer] = useState<CustomerApprovalListItem | null>(null);
  const [detailAnimalCount, setDetailAnimalCount] = useState(0);
  const [detailHistory, setDetailHistory] = useState<CustomerApprovalHistoryEntry[]>([]);
  const [clinicMatches, setClinicMatches] = useState<ClinicMatch[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // Decision modal state
  const [actionModal, setActionModal] = useState<ActionModalType | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    if (!isOnline) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ status: statusFilter });
      if (search.trim().length >= 2) qs.set('q', search.trim());
      const res = await authFetch(`/api/vet/customer-approvals?${qs.toString()}`);
      const data = (await res.json()) as {
        items?: CustomerApprovalListItem[];
        counts?: Record<string, number>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error ?? 'Failed to load approval requests.');
      setItems(data.items ?? []);
      const nextCounts = data.counts ?? counts;
      setCounts(nextCounts);
      onPendingCountChange?.((nextCounts['pending_approval'] ?? 0) + (nextCounts['needs_info'] ?? 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load customer approval requests.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, statusFilter, search, onPendingCountChange]);

  const loadDetail = useCallback(
    async (customerId: number) => {
      if (!isOnline) return;
      setDetailLoading(true);
      setError(null);
      try {
        const res = await authFetch(`/api/vet/customer-approvals/${customerId}`);
        const data = (await res.json()) as {
          customer?: CustomerApprovalListItem;
          animalCount?: number;
          history?: CustomerApprovalHistoryEntry[];
          clinicMatches?: ClinicMatch[];
          error?: string;
        };
        if (!res.ok) throw new Error(data.error ?? 'Failed to load customer details.');
        setDetailCustomer(data.customer ?? null);
        setDetailAnimalCount(data.animalCount ?? 0);
        setDetailHistory(data.history ?? []);
        setClinicMatches(data.clinicMatches ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load applicant profile.');
      } finally {
        setDetailLoading(false);
      }
    },
    [isOnline],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadList();
    }, search.trim().length > 0 ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [loadList, search]);

  useEffect(() => {
    if (selectedId && isOnline) {
      void loadDetail(selectedId);
    }
  }, [selectedId, isOnline, loadDetail]);

  const handleToggleVerifyContact = async () => {
    if (!detailCustomer || !isOnline) return;
    setActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const nextVerified = !detailCustomer.contactVerified;
      const res = await authFetch(`/api/vet/customer-approvals/${detailCustomer.id}/verify-contact`, {
        method: 'POST',
        body: JSON.stringify({ verified: nextVerified }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to update verification status.');
      setNotice(nextVerified ? 'Contact details marked as verified.' : 'Contact verification cleared.');
      await Promise.all([loadDetail(detailCustomer.id), loadList()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Contact verification update failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleLink = async (match: ClinicMatch) => {
    if (!detailCustomer || !isOnline) return;
    setActionBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/vet/customer-approvals/${detailCustomer.id}/link`, {
        method: 'POST',
        body: JSON.stringify({ clinicCustomerId: match.id }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Unable to link this account.');
      setNotice(`${match.fullName}’s account is approved and linked to their clinic record.`);
      setSelectedId(match.id);
      await loadList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to link this account.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleExecuteDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailCustomer || !actionModal || !isOnline) return;
    setActionError(null);
    setNotice(null);

    const requiresReason = actionModal === 'reject' || actionModal === 'request_info' || actionModal === 'suspend';
    if (requiresReason && actionNote.trim().length < 5) {
      setActionError('Please enter a clear reason or message (at least 5 characters).');
      return;
    }

    const endpointMap: Record<ActionModalType, string> = {
      approve: 'approve',
      reject: 'reject',
      request_info: 'request-info',
      suspend: 'suspend',
      reactivate: 'reactivate',
    };
    const body = requiresReason
      ? { reason: actionNote.trim() }
      : { note: actionNote.trim() || undefined };

    setActionBusy(true);
    try {
      const res = await authFetch(
        `/api/vet/customer-approvals/${detailCustomer.id}/${endpointMap[actionModal]}`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Action could not be completed.');

      const successLabels: Record<ActionModalType, string> = {
        approve: 'Account approved and customer portal activated.',
        reject: 'Application rejected and logged in approval history.',
        request_info: 'Additional information requested from the customer.',
        suspend: 'Customer account suspended.',
        reactivate: 'Customer account reactivated.',
      };
      setNotice(successLabels[actionModal]);
      setActionModal(null);
      setActionNote('');
      await Promise.all([loadDetail(detailCustomer.id), loadList()]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save decision.');
    } finally {
      setActionBusy(false);
    }
  };

  const openDecisionModal = (type: ActionModalType) => {
    setActionModal(type);
    setActionNote('');
    setActionError(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Customer Account Approvals
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Review self-registered clients, verify contact details, approve or manage portal access, and inspect the full audit trail.
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!isOnline || loading}
          onClick={() => void loadList()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh Queue
        </Button>
      </div>

      {!isOnline && (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-gold-300 bg-gold-50 px-4 py-3 text-xs text-ink-800">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
          <div>
            <p className="font-semibold text-gold-800">Online Verification Required</p>
            <p className="mt-0.5">
              Approving, rejecting, suspending, or verifying customer accounts requires an active, authenticated connection to the server. Offline approvals are disabled for security.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          {error}
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-xs text-forest-900">
          {notice}
        </div>
      )}

      {/* Status Filter Tabs + Search */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5 rounded-lg border border-sage-200 bg-white p-1">
          {STATUS_TABS.map((t) => {
            const active = statusFilter === t.id;
            const count = counts[t.id] ?? 0;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setStatusFilter(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-forest-800 text-white'
                    : 'text-ink-600 hover:bg-sage-50 hover:text-ink-900'
                }`}
              >
                <span>{t.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? 'text-gold-100' : 'text-ink-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, phone, email, area…"
            className="h-9 pl-8 text-xs"
          />
        </div>
      </div>

      {/* Main Split View: List + Profile Review Drawer */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="lg:col-span-5 space-y-2.5">
          {loading && items.length === 0 ? (
            <div className="rounded-lg border border-sage-200 bg-white p-8 text-center text-xs text-ink-500">
              Loading customer accounts…
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-sage-300 bg-white p-8 text-center text-xs text-ink-500">
              No customer records match this filter.
            </div>
          ) : (
            <ul className="divide-y divide-sage-200 rounded-xl border border-sage-200 bg-white overflow-hidden">
              {items.map((item) => {
                const isSelected = selectedId === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(item.id);
                        setNotice(null);
                      }}
                      className={`flex w-full flex-col gap-1.5 px-4 py-3.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-sage-100/80 border-l-4 border-l-forest-800'
                          : 'hover:bg-sage-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-ink-900 truncate">
                            {item.fullName}
                          </p>
                          <p className="text-xs font-mono text-ink-500 tabular-nums truncate">
                            {item.phone || 'No phone provided'}
                          </p>
                        </div>
                        <StatusBadge status={item.approvalStatus} />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-ink-500">
                        <span className="truncate">{item.location || 'Location pending'}</span>
                        <span>· {formatSourceLabel(item.registrationSource)}</span>
                        {item.contactVerified && (
                          <span className="inline-flex items-center gap-0.5 font-semibold text-forest-800">
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            Verified
                          </span>
                        )}
                      </div>
                      {item.createdAt && (
                        <p className="text-[10px] text-ink-400">
                          Submitted {formatDateTime(item.createdAt)}
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right Detail Panel */}
        <section className="lg:col-span-7">
          {!selectedId ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-sage-300 bg-white p-8 text-center">
              <UserCheck className="h-8 w-8 text-sage-400" aria-hidden="true" />
              <p className="mt-3 font-display text-sm font-semibold text-ink-900">
                Select a customer to review
              </p>
              <p className="mt-1 max-w-sm text-xs text-ink-500">
                Open any applicant from the list to verify their contact details, approve or reject the registration, or review past approval history.
              </p>
            </div>
          ) : detailLoading && !detailCustomer ? (
            <div className="rounded-xl border border-sage-200 bg-white p-8 text-center text-xs text-ink-500">
              Loading customer profile…
            </div>
          ) : detailCustomer ? (
            <div className="rounded-xl border border-sage-200 bg-white p-5 sm:p-6 space-y-6">
              {/* Header */}
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-sage-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-xl font-bold text-ink-900">
                      {detailCustomer.fullName}
                    </h2>
                    <StatusBadge status={detailCustomer.approvalStatus} />
                  </div>
                  <p className="mt-1 text-xs text-ink-500">
                    {formatSourceLabel(detailCustomer.registrationSource)} · Client category:{' '}
                    <span className="capitalize font-medium text-ink-700">{detailCustomer.customerType}</span> ·{' '}
                    {detailAnimalCount} linked animal(s)
                  </p>
                  {detailCustomer.userId === null && (
                    <p className="mt-1.5 inline-flex items-center gap-1 rounded border border-gold-300 bg-gold-50 px-2 py-0.5 text-[11px] font-medium text-gold-800">
                      Offline application — no online login linked yet
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {detailCustomer.phone && (
                    <>
                      <a
                        href={`tel:${detailCustomer.phone.replace(/\s+/g, '')}`}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-sage-300 bg-white px-2.5 text-xs font-medium text-forest-900 hover:bg-sage-50"
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        Call
                      </a>
                      <a
                        href={phoneToWhatsappUrl(detailCustomer.phone)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-sage-300 bg-white px-2.5 text-xs font-medium text-forest-900 hover:bg-sage-50"
                      >
                        <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        WhatsApp
                      </a>
                    </>
                  )}
                </div>
              </div>

              {/* Contact & Consent Grid */}
              <div className="grid gap-4 text-xs sm:grid-cols-2">
                <div className="rounded-lg border border-sage-100 bg-sage-50/50 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
                    Primary Contact
                  </p>
                  <p className="font-mono font-semibold text-ink-900">
                    {detailCustomer.phone || 'Not provided'}
                  </p>
                  <p className="text-ink-600">{detailCustomer.email || 'No email address'}</p>
                  <p className="text-ink-600">
                    Preferred:{' '}
                    <span className="capitalize font-medium text-ink-900">
                      {detailCustomer.preferredContactMethod || 'phone'}
                    </span>
                  </p>
                </div>

                <div className="rounded-lg border border-sage-100 bg-sage-50/50 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
                    Address & Alternative Contact
                  </p>
                  <p className="text-ink-900 font-medium">
                    {detailCustomer.location || 'Not provided'}
                  </p>
                  <p className="text-ink-600">
                    Alt: {detailCustomer.altContactName || '—'}{' '}
                    {detailCustomer.altContactPhone ? `(${detailCustomer.altContactPhone})` : ''}
                  </p>
                </div>

                <div className="rounded-lg border border-sage-100 bg-sage-50/50 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
                    Policy Acceptance
                  </p>
                  <p className="text-ink-700">
                    Privacy Policy: {formatDateTime(detailCustomer.privacyAcceptedAt)}
                  </p>
                  <p className="text-ink-700">
                    Terms of Service: {formatDateTime(detailCustomer.termsAcceptedAt)}
                  </p>
                </div>

                <div className="rounded-lg border border-sage-100 bg-sage-50/50 p-3 space-y-1">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-400">
                    Verification & Review
                  </p>
                  <p className="text-ink-800 font-medium">
                    Contact:{' '}
                    {detailCustomer.contactVerified
                      ? `Verified by ${detailCustomer.contactVerifiedByName || 'Staff'}`
                      : 'Not yet verified'}
                  </p>
                  <p className="text-ink-600">
                    Last reviewer: {detailCustomer.reviewedByName || '—'}
                  </p>
                  <p className="text-ink-600">
                    Reviewed at: {formatDateTime(detailCustomer.reviewedAt)}
                  </p>
                </div>
              </div>

              {/* Reason / Info Response Notices */}
              {detailCustomer.decisionReason && (
                <div className="rounded-lg border border-gold-300 bg-gold-50 p-3 text-xs text-ink-800">
                  <p className="font-semibold text-gold-900">Current Decision Note / Reason</p>
                  <p className="mt-1 whitespace-pre-wrap">{detailCustomer.decisionReason}</p>
                </div>
              )}
              {detailCustomer.infoRequestResponse && (
                <div className="rounded-lg border border-sage-300 bg-sage-50 p-3 text-xs text-forest-900">
                  <p className="font-semibold">Applicant Response to Info Request</p>
                  <p className="mt-1 whitespace-pre-wrap">{detailCustomer.infoRequestResponse}</p>
                </div>
              )}

              {clinicMatches.length > 0 && (
                <div className="rounded-lg border border-gold-300 bg-gold-50 p-4 text-xs text-ink-800">
                  <p className="text-sm font-semibold text-ink-900">
                    This may be an existing client
                  </p>
                  <p className="mt-1">
                    The clinic already has a record with the same phone or email. Confirm with the
                    client that it is theirs, then link it. Linking approves the account and lets
                    them see the animals and history on that record.
                  </p>
                  <ul className="mt-3 space-y-2">
                    {clinicMatches.map((match) => (
                      <li
                        key={match.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-gold-200 bg-white p-3"
                      >
                        <div>
                          <p className="font-semibold text-ink-900">{match.fullName}</p>
                          <p className="text-ink-600">
                            {[match.phone, match.email, match.location].filter(Boolean).join(' · ')}
                          </p>
                          <p className="text-ink-600">
                            {match.animalCount} animal{match.animalCount === 1 ? '' : 's'} on record
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!isOnline || actionBusy}
                          onClick={() => void handleLink(match)}
                        >
                          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Approve and link
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Veterinarian Action Bar */}
              <div className="flex flex-wrap gap-2 border-y border-sage-100 py-4">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!isOnline || actionBusy}
                  onClick={() => void handleToggleVerifyContact()}
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  {detailCustomer.contactVerified ? 'Clear Verification' : 'Verify Contact Details'}
                </Button>

                {(detailCustomer.approvalStatus === 'pending_approval' ||
                  detailCustomer.approvalStatus === 'needs_info' ||
                  detailCustomer.approvalStatus === 'rejected') && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isOnline || actionBusy}
                    onClick={() => openDecisionModal('approve')}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Approve Account
                  </Button>
                )}

                {(detailCustomer.approvalStatus === 'pending_approval' ||
                  detailCustomer.approvalStatus === 'needs_info') && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={!isOnline || actionBusy}
                      onClick={() => openDecisionModal('request_info')}
                    >
                      <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Request More Info
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="border-red-200 text-red-700 hover:bg-red-50"
                      disabled={!isOnline || actionBusy}
                      onClick={() => openDecisionModal('reject')}
                    >
                      <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                      Reject
                    </Button>
                  </>
                )}

                {detailCustomer.approvalStatus === 'approved' && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="border-red-200 text-red-700 hover:bg-red-50"
                    disabled={!isOnline || actionBusy}
                    onClick={() => openDecisionModal('suspend')}
                  >
                    <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                    Suspend Account
                  </Button>
                )}

                {detailCustomer.approvalStatus === 'suspended' && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isOnline || actionBusy}
                    onClick={() => openDecisionModal('reactivate')}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reactivate Account
                  </Button>
                )}
              </div>

              {/* Approval History Timeline */}
              <div className="space-y-3">
                <h3 className="font-display text-sm font-bold text-ink-900">
                  Approval & Audit History
                </h3>
                {detailHistory.length === 0 ? (
                  <p className="text-xs text-ink-500">
                    No approval events recorded yet for this account.
                  </p>
                ) : (
                  <ol className="space-y-2.5 border-l-2 border-sage-200 pl-4">
                    {detailHistory.map((h) => (
                      <li key={h.id} className="relative text-xs">
                        <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-forest-700" />
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="font-semibold text-ink-900 capitalize">
                            {h.action.replace(/_/g, ' ')}
                            {h.previousStatus && h.previousStatus !== h.newStatus
                              ? ` (${h.previousStatus.replace(/_/g, ' ')} → ${h.newStatus.replace(/_/g, ' ')})`
                              : ''}
                          </span>
                          <span className="font-mono text-[11px] text-ink-400">
                            {formatDateTime(h.createdAt)}
                          </span>
                        </div>
                        <p className="text-[11px] text-ink-600">
                          By <span className="font-medium">{h.actorName}</span> ({h.actorRole})
                        </p>
                        {h.reason && (
                          <p className="mt-1 rounded bg-sage-50 px-2.5 py-1.5 text-ink-700">
                            {h.reason}
                          </p>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          ) : null}
        </section>
      </div>

      {/* Decision Confirmation Modal */}
      {actionModal && detailCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4">
          <form
            onSubmit={(e) => void handleExecuteDecision(e)}
            className="w-full max-w-md rounded-xl bg-white p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-ink-900">
                {actionModal === 'approve' && 'Approve Customer Account'}
                {actionModal === 'reject' && 'Reject Registration'}
                {actionModal === 'request_info' && 'Request Additional Information'}
                {actionModal === 'suspend' && 'Suspend Customer Account'}
                {actionModal === 'reactivate' && 'Reactivate Customer Account'}
              </h3>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                aria-label="Close modal"
                className="p-1 text-ink-500 hover:text-ink-900"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="text-xs text-ink-600">
              Applicant: <strong className="text-ink-900">{detailCustomer.fullName}</strong> ({detailCustomer.phone})
            </p>

            {actionError && (
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                {actionError}
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="approval-note">
                {actionModal === 'reject'
                  ? 'Reason for rejection *'
                  : actionModal === 'request_info'
                    ? 'Information requested from customer *'
                    : actionModal === 'suspend'
                      ? 'Reason for suspension *'
                      : 'Optional note for audit history'}
              </Label>
              <Textarea
                id="approval-note"
                rows={4}
                required={actionModal === 'reject' || actionModal === 'request_info' || actionModal === 'suspend'}
                value={actionNote}
                onChange={(e) => setActionNote(e.target.value)}
                placeholder={
                  actionModal === 'reject'
                    ? 'Explain why this registration could not be approved…'
                    : actionModal === 'request_info'
                      ? 'Specify what details need verification (e.g. landmark address, alternate phone)…'
                      : actionModal === 'suspend'
                        ? 'Document why portal access is being suspended…'
                        : 'Optional note recorded in approval history…'
                }
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setActionModal(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={actionBusy}
                className={
                  actionModal === 'reject' || actionModal === 'suspend'
                    ? 'bg-red-700 text-white hover:bg-red-800'
                    : undefined
                }
              >
                {actionBusy
                  ? 'Saving…'
                  : actionModal === 'approve'
                    ? 'Confirm Approval'
                    : actionModal === 'reject'
                      ? 'Confirm Rejection'
                      : actionModal === 'request_info'
                        ? 'Send Request'
                        : actionModal === 'suspend'
                          ? 'Confirm Suspension'
                          : 'Confirm Reactivation'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
