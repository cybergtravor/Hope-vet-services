/**
 * @fileoverview Role-specific dashboards for Hope Veterinary Services staff portal.
 *
 * Exports five dedicated workspace views backed exclusively by real PostgreSQL data
 * from `GET /api/dashboard/overview` (zero fabricated metrics or dummy records):
 *   - VeterinarianDashboard
 *   - AdministratorDashboard
 *   - ReceptionistDashboard
 *   - AssistantDashboard (read-only clinical decision scope)
 *   - PharmacyShopDashboard
 */
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Boxes,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  FileText,
  FlaskConical,
  HeartPulse,
  Mail,
  MessageCircle,
  PawPrint,
  Phone,
  Pill,
  Receipt,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Stethoscope,
  Syringe,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type { DashboardBundle } from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';

export interface LocalPendingSummary {
  total: number;
  appointments: number;
  customers: number;
  expenses: number;
  onCall: number;
  history: Array<{
    id?: number;
    timestamp: string;
    entityType: string;
    operation: string;
    status: string;
    message?: string;
  }>;
}

export interface RoleDashboardProps {
  data: DashboardBundle | null;
  loading: boolean;
  localPending: LocalPendingSummary;
  hasPermission: (perm: string | string[]) => boolean;
  onSelectModule: (moduleId: string, opts?: { subTab?: string; reportsTab?: 'financial' | 'pharmacy' }) => void;
  onOpenAnimal: (animalId: number) => void;
}

export function formatUgx(val: number | null | undefined): string {
  if (val === null || val === undefined) return '—';
  return `UGX ${Math.round(val).toLocaleString('en-UG')}`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-UG', { dateStyle: 'medium', timeStyle: 'short' });
}

function statusTone(status: string): string {
  const s = status.toLowerCase();
  if (['confirmed', 'completed', 'signed', 'dispensed', 'approved', 'paid', 'replied'].includes(s)) {
    return 'text-forest-800 bg-sage-100';
  }
  if (['urgent', 'critical', 'cancelled', 'no_show', 'rejected', 'expired', 'overdue'].includes(s)) {
    return 'text-red-700 bg-red-50';
  }
  if (['pending', 'new', 'scheduled', 'rescheduled', 'needs_info', 'partial', 'active'].includes(s)) {
    return 'text-gold-700 bg-gold-100/70';
  }
  return 'text-ink-600 bg-sage-50';
}

function KpiTile({
  label,
  value,
  sub,
  highlight,
  icon: Icon,
  onClick,
  loading,
}: {
  label: string;
  value: string | number;
  sub?: string;
  highlight?: boolean;
  icon?: typeof Calendar;
  onClick?: () => void;
  loading?: boolean;
}) {
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`rounded-lg border border-sage-200 bg-white p-4 text-left ${
        onClick ? 'transition-colors hover:border-forest-700 focus:outline-none focus:ring-2 focus:ring-forest-700/20' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-500">{label}</span>
        {Icon && <Icon className={`h-4 w-4 shrink-0 ${highlight ? 'text-gold-700' : 'text-forest-700'}`} aria-hidden="true" />}
      </div>
      <p
        className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${
          highlight ? 'text-gold-700' : 'text-ink-900'
        }`}
      >
        {loading ? '—' : value}
      </p>
      {sub && <p className="mt-1 text-[11px] text-ink-500 tabular-nums">{sub}</p>}
    </Wrapper>
  );
}

function SectionCard({
  title,
  icon: Icon,
  actionLabel,
  onAction,
  children,
}: {
  title: string;
  icon?: typeof Calendar;
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-lg border border-sage-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between gap-2 border-b border-sage-200 px-5 py-3.5">
        <h2 className="font-display text-sm font-semibold text-ink-900 inline-flex items-center gap-1.5">
          {Icon && <Icon className="h-4 w-4 text-forest-700 shrink-0" aria-hidden="true" />}
          <span>{title}</span>
        </h2>
        {actionLabel && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="text-xs font-medium text-forest-800 hover:underline underline-offset-4 whitespace-nowrap shrink-0"
          >
            {actionLabel}
          </button>
        )}
      </div>
      <div className="flex-1">{children}</div>
    </section>
  );
}

function EmptyState({ text }: { text: string }) {
  return <p className="px-5 py-8 text-center text-xs text-ink-500">{text}</p>;
}

/* -------------------------------------------------------------------------- */
/* 1. VETERINARIAN DASHBOARD                                                  */
/* -------------------------------------------------------------------------- */

export function VeterinarianDashboard({
  data,
  loading,
  localPending,
  hasPermission,
  onSelectModule,
  onOpenAnimal,
}: RoleDashboardProps) {
  const m = data?.metrics;
  const canViewFinance = hasPermission('finance.view') && m?.dailyRevenueUgx !== null && m?.dailyRevenueUgx !== undefined;
  const canApproveCustomers = hasPermission('customers.approve');
  const canViewReports = hasPermission('reports.view');

  return (
    <div className="space-y-6">
      {/* Clinical & Operational KPIs */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <KpiTile
          label="Today's Appointments"
          value={m?.todaysAppointments ?? 0}
          sub={`${m?.upcomingAppointments ?? 0} upcoming`}
          icon={Calendar}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'appointments' })}
        />
        <KpiTile
          label="Pending Appointments"
          value={(m?.pendingAppointments ?? 0) + localPending.appointments}
          sub="Awaiting confirmation"
          highlight={((m?.pendingAppointments ?? 0) + localPending.appointments) > 0}
          icon={Clock}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'appointments' })}
        />
        <KpiTile
          label="On-Call / Emergencies"
          value={(m?.onCallRequests ?? 0) + localPending.onCall}
          sub="Open field requests"
          highlight={((m?.onCallRequests ?? 0) + localPending.onCall) > 0}
          icon={Phone}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'on_call' })}
        />
        {canApproveCustomers && (
          <KpiTile
            label="Pending Approvals"
            value={m?.pendingCustomerApprovals ?? 0}
            sub="Customer registrations"
            highlight={(m?.pendingCustomerApprovals ?? 0) > 0}
            icon={UserCheck}
            loading={loading && !data}
            onClick={() => onSelectModule('customer_approvals')}
          />
        )}
        <KpiTile
          label="Today's Consultations"
          value={m?.todaysConsultations ?? 0}
          sub={`${m?.completedConsultations ?? 0} total signed/completed`}
          icon={Stethoscope}
          loading={loading && !data}
          onClick={() => onSelectModule('consultations')}
        />
        <KpiTile
          label="Follow-Ups Due"
          value={m?.followUpsDue ?? 0}
          sub="Scheduled check-backs"
          highlight={(m?.followUpsDue ?? 0) > 0}
          icon={ClipboardList}
          loading={loading && !data}
          onClick={() => onSelectModule('patients')}
        />
        <KpiTile
          label="Pending Prescriptions"
          value={m?.pendingPrescriptions ?? 0}
          sub="Ready to review / dispense"
          icon={FileText}
          loading={loading && !data}
          onClick={() => onSelectModule('prescriptions')}
        />
        <KpiTile
          label="Lab & Hospitalisation"
          value={`${m?.pendingLabOrders ?? 0} / ${m?.activeHospitalisations ?? 0}`}
          sub="Pending labs · Inpatients"
          icon={FlaskConical}
          loading={loading && !data}
          onClick={() => onSelectModule('laboratory')}
        />
      </div>

      {/* Permitted Financial Summary (shown ONLY if role holds finance.view) */}
      {canViewFinance && (
        <div className="grid gap-4 sm:grid-cols-3">
          <KpiTile
            label="Daily Revenue"
            value={formatUgx(m?.dailyRevenueUgx)}
            sub="Collected today"
            icon={Wallet}
            onClick={() => onSelectModule('finance')}
          />
          <KpiTile
            label="Monthly Revenue"
            value={formatUgx(m?.monthlyRevenueUgx)}
            sub="Current month collections"
            icon={Wallet}
            onClick={() => onSelectModule('finance')}
          />
          <KpiTile
            label="Outstanding Invoices"
            value={formatUgx(m?.outstandingInvoicesTotalUgx)}
            sub={`${m?.outstandingInvoicesCount ?? 0} awaiting settlement`}
            icon={AlertTriangle}
            highlight={(m?.outstandingInvoicesCount ?? 0) > 0}
            onClick={() => onSelectModule('finance')}
          />
        </div>
      )}

      {/* Appointments, Approvals & On-Call */}
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard
          title="Today's & Upcoming Appointments"
          icon={Calendar}
          actionLabel="Schedule"
          onAction={() => onSelectModule('appointments', { subTab: 'appointments' })}
        >
          {(!data?.todaysAppointmentsList?.length && !data?.upcomingAppointmentsList?.length) ? (
            <EmptyState text="No appointments scheduled for today or upcoming dates." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {[...(data?.todaysAppointmentsList ?? []), ...(data?.upcomingAppointmentsList ?? [])]
                .slice(0, 6)
                .map((a) => (
                  <li key={a.id} className="px-5 py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink-900 truncate">
                        {a.animalName} ({a.animalSpecies})
                      </p>
                      <p className="text-[11px] text-ink-600 truncate">
                        {a.customerName} · {a.serviceType}
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-ink-500 tabular-nums">
                        {a.appointmentDate} · {a.appointmentTime}
                      </p>
                    </div>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${statusTone(a.status)}`}>
                      {a.status.replace(/_/g, ' ')}
                    </span>
                  </li>
                ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Emergency & On-Call Requests"
          icon={Phone}
          actionLabel="Open queue"
          onAction={() => onSelectModule('appointments', { subTab: 'on_call' })}
        >
          {!data?.pendingOnCallList?.length ? (
            <EmptyState text="No pending emergency or on-call field requests." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {[...data.pendingOnCallList]
                .sort((a, b) => {
                  const rank: Record<string, number> = { emergency: 0, urgent: 1, soon: 2, routine: 3 };
                  const diff = (rank[a.urgency ?? 'routine'] ?? 9) - (rank[b.urgency ?? 'routine'] ?? 9);
                  if (diff !== 0) return diff;
                  return b.createdAt.localeCompare(a.createdAt);
                })
                .slice(0, 6)
                .map((req) => (
                  <li
                    key={req.id}
                    className={`px-5 py-3 space-y-1 ${req.urgency === 'emergency' ? 'bg-rose-50/60' : ''}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink-900 truncate">{req.customerName}</span>
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${
                          req.urgency === 'emergency'
                            ? 'bg-rose-600 text-white'
                            : statusTone(req.urgency || req.status)
                        }`}
                      >
                        {req.urgency || req.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-ink-600 truncate">
                      {req.animalName ? `${req.animalName} · ` : ''}
                      {req.animalType}
                      {req.animalCount && req.animalCount > 1 ? ` (${req.animalCount})` : ''} · {req.location}
                    </p>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-ink-500 truncate pr-2">
                        {req.issueSummary}
                        {req.assignedToName ? ` · Assigned: ${req.assignedToName}` : ''}
                      </span>
                      <a href={`tel:${req.phone}`} className="font-mono font-semibold text-forest-800 hover:underline shrink-0">
                        Call
                      </a>
                    </div>
                  </li>
                ))}
            </ul>
          )}
        </SectionCard>

        {canApproveCustomers ? (
          <SectionCard
            title="Pending Customer Approvals"
            icon={UserCheck}
            actionLabel="Review all"
            onAction={() => onSelectModule('customer_approvals')}
          >
            {!data?.pendingCustomerApprovalsList?.length ? (
              <EmptyState text="All customer registration requests have been reviewed." />
            ) : (
              <ul className="divide-y divide-sage-100 text-xs">
                {data.pendingCustomerApprovalsList.slice(0, 6).map((c) => (
                  <li key={c.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink-900 truncate">{c.fullName}</p>
                      <p className="text-[11px] text-ink-500 truncate">
                        {c.phone} · {c.location || 'No location'}
                      </p>
                    </div>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${statusTone(c.approvalStatus)}`}>
                      {c.approvalStatus.replace(/_/g, ' ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        ) : (
          <SectionCard
            title="Reminders & Alerts"
            icon={AlertTriangle}
            actionLabel="View inventory"
            onAction={() => onSelectModule('inventory')}
          >
            {(!data?.lowStockList?.length && !data?.expiringList?.length) ? (
              <EmptyState text="No urgent stock or expiry alerts right now." />
            ) : (
              <ul className="divide-y divide-sage-100 text-xs">
                {(data?.expiringList ?? []).slice(0, 4).map((e) => (
                  <li key={`exp-${e.id}`} className="px-5 py-2.5 flex justify-between gap-2">
                    <span className="text-ink-900 truncate">{e.name}</span>
                    <span className="font-mono text-red-700 shrink-0">Exp {e.expiryDate}</span>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        )}
      </div>

      {/* Consultations, Follow-Ups & Reminders */}
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard
          title="Recent Clinical Records"
          icon={Stethoscope}
          actionLabel="Consultations"
          onAction={() => onSelectModule('consultations')}
        >
          {(!data?.todaysConsultationsList?.length && !data?.recentConsultationsList?.length) ? (
            <EmptyState text="No consultations recorded yet." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {(data?.recentConsultationsList ?? data?.todaysConsultationsList ?? []).slice(0, 6).map((c) => (
                <li key={c.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(c.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate text-left"
                    >
                      {c.animalName}
                    </button>
                    <span className="font-mono text-[11px] text-ink-500 shrink-0">{c.visitDate}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-ink-600 truncate">
                    {c.diagnosis ? `Dx: ${c.diagnosis}` : c.presentingComplaint}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Animals Requiring Follow-Up"
          icon={ClipboardList}
          actionLabel="Patients"
          onAction={() => onSelectModule('patients')}
        >
          {!data?.followUpsList?.length ? (
            <EmptyState text="No pending follow-up visits right now." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.followUpsList.slice(0, 6).map((f) => (
                <li key={f.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(f.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate block text-left"
                    >
                      {f.animalName}
                    </button>
                    <p className="text-[11px] text-ink-600 truncate">{f.reason}</p>
                  </div>
                  <span className="font-mono text-[11px] text-gold-700 font-semibold shrink-0">{f.dueDate}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Vaccination & Deworming Reminders"
          icon={Syringe}
          actionLabel="Open tracker"
          onAction={() => onSelectModule('vaccinations')}
        >
          {(!data?.upcomingVaccinations?.length && !data?.upcomingDewormingsList?.length) ? (
            <EmptyState text="No vaccinations or dewormings due in the next 14 days." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {(data?.upcomingVaccinations ?? []).slice(0, 4).map((v) => (
                <li key={`vx-${v.id}`} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    {v.animalId ? (
                      <button
                        type="button"
                        onClick={() => onOpenAnimal(v.animalId!)}
                        className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate block text-left"
                      >
                        {v.animalName}
                      </button>
                    ) : (
                      <p className="font-semibold text-ink-900 truncate">{v.animalName}</p>
                    )}
                    <p className="text-[11px] text-ink-500 truncate">Vaccine · {v.vaccineName}</p>
                  </div>
                  <span className="font-mono text-[11px] text-forest-800 shrink-0">{v.nextDueDate}</span>
                </li>
              ))}
              {(data?.upcomingDewormingsList ?? []).slice(0, 4).map((d) => (
                <li key={`dw-${d.id}`} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(d.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate block text-left"
                    >
                      {d.animalName}
                    </button>
                    <p className="text-[11px] text-ink-500 truncate">Deworm · {d.productName}</p>
                  </div>
                  <span className="font-mono text-[11px] text-gold-700 shrink-0">{d.nextDueDate}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Prescriptions, Laboratory, Surgery & Hospitalisation */}
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard
          title="Prescription Management"
          icon={FileText}
          actionLabel="Manage Rx"
          onAction={() => onSelectModule('prescriptions')}
        >
          {!data?.pendingRxList?.length ? (
            <EmptyState text="No pending prescriptions awaiting dispensing." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.pendingRxList.slice(0, 6).map((rx) => (
                <li key={rx.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(rx.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate text-left"
                    >
                      {rx.animalName}
                    </button>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${statusTone(rx.status)}`}>
                      {rx.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-ink-600 truncate">
                    {rx.medicationName} · {rx.dosage}, {rx.frequency} ({rx.duration})
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Laboratory Orders"
          icon={FlaskConical}
          actionLabel="Open Lab"
          onAction={() => onSelectModule('laboratory')}
        >
          {!data?.pendingLabOrdersList?.length ? (
            <EmptyState text="No pending laboratory orders or unverified results." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.pendingLabOrdersList.slice(0, 6).map((lab) => (
                <li key={lab.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {lab.animalId ? (
                      <button
                        type="button"
                        onClick={() => onOpenAnimal(lab.animalId!)}
                        className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate block text-left"
                      >
                        {lab.patientName}
                      </button>
                    ) : (
                      <p className="font-semibold text-ink-900 truncate">{lab.patientName}</p>
                    )}
                    <p className="text-[11px] text-ink-600 truncate">
                      {lab.testType} · {lab.sampleType}
                    </p>
                  </div>
                  <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${statusTone(lab.status)}`}>
                    {lab.status.replace(/_/g, ' ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Surgery & Hospitalisation"
          icon={HeartPulse}
          actionLabel="Open ward"
          onAction={() => onSelectModule('surgery')}
        >
          {(!data?.activeHospitalisationsList?.length && !data?.upcomingSurgeriesList?.length) ? (
            <EmptyState text="No active inpatients or scheduled surgeries." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {(data?.activeHospitalisationsList ?? []).slice(0, 4).map((h) => (
                <li key={`hosp-${h.id}`} className="px-5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(h.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate text-left"
                    >
                      {h.animalName}
                    </button>
                    <span className="text-[10px] font-semibold text-gold-700 bg-gold-100/70 rounded px-2 py-0.5 shrink-0">
                      {h.wardOrCage}
                    </span>
                  </div>
                  <p className="text-[11px] text-ink-600 truncate">{h.reason}</p>
                </li>
              ))}
              {(data?.upcomingSurgeriesList ?? []).slice(0, 3).map((s) => (
                <li key={`surg-${s.id}`} className="px-5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(s.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate text-left"
                    >
                      {s.animalName}
                    </button>
                    <span className="font-mono text-[11px] text-ink-500 shrink-0">{s.surgeryDate}</span>
                  </div>
                  <p className="text-[11px] text-ink-600 truncate">
                    Surgery: {s.procedureName} ({s.surgeonName})
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Quick Actions */}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="button" size="sm" onClick={() => onSelectModule('consultations')}>
          <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />
          New Consultation
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('patients')}>
          <PawPrint className="h-3.5 w-3.5" aria-hidden="true" />
          Animal Patients
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('customers')}>
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          Customer Records
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('prescriptions')}>
          Prescriptions
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('surgery')}>
          Surgery & Inpatient
        </Button>
        {canViewReports && (
          <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('reports', { reportsTab: 'financial' })}>
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            Reports & Analytics
          </Button>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. ADMINISTRATOR DASHBOARD                                                 */
/* -------------------------------------------------------------------------- */

export function AdministratorDashboard({
  data,
  loading,
  localPending,
  onSelectModule,
}: RoleDashboardProps) {
  const m = data?.metrics;
  const adm = data?.adminSummary;
  const ph = data?.pharmacySummary;

  return (
    <div className="space-y-6">
      {/* Row 1: Financial Overview */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiTile
          label="Daily Revenue"
          value={formatUgx(m?.dailyRevenueUgx)}
          sub="Collected today"
          icon={Wallet}
          loading={loading && !data}
          onClick={() => onSelectModule('finance')}
        />
        <KpiTile
          label="Monthly Revenue"
          value={formatUgx(m?.monthlyRevenueUgx)}
          sub="Current calendar month"
          icon={Wallet}
          loading={loading && !data}
          onClick={() => onSelectModule('finance')}
        />
        <KpiTile
          label="Monthly Expenses"
          value={formatUgx(m?.monthlyExpensesUgx)}
          sub="Recorded operational spend"
          icon={Receipt}
          loading={loading && !data}
          onClick={() => onSelectModule('expenses')}
        />
        <KpiTile
          label="Outstanding Invoices"
          value={formatUgx(m?.outstandingInvoicesTotalUgx)}
          sub={`${m?.outstandingInvoicesCount ?? 0} awaiting settlement`}
          highlight={(m?.outstandingInvoicesCount ?? 0) > 0}
          icon={AlertTriangle}
          loading={loading && !data}
          onClick={() => onSelectModule('finance')}
        />
      </div>

      {/* Row 2: Business, Staff, Catalog & Sync Overview */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        <KpiTile
          label="Active Staff"
          value={adm ? `${adm.activeStaffCount} / ${adm.totalStaffCount}` : '—'}
          sub={`${adm?.rolesCount ?? 0} roles · ${adm?.activeSessionsCount ?? 0} sessions`}
          icon={Users}
          loading={loading && !data}
          onClick={() => onSelectModule('employees')}
        />
        <KpiTile
          label="Customers & Approvals"
          value={m?.totalCustomers ?? 0}
          sub={`${m?.pendingCustomerApprovals ?? 0} pending review`}
          highlight={(m?.pendingCustomerApprovals ?? 0) > 0}
          icon={UserCheck}
          loading={loading && !data}
          onClick={() => onSelectModule('customer_approvals')}
        />
        <KpiTile
          label="Services & Products"
          value={`${adm?.servicesCount ?? 0} / ${ph?.activeProductsCount ?? 0}`}
          sub="Website services · SKUs"
          icon={ShoppingBag}
          loading={loading && !data}
          onClick={() => onSelectModule('cms')}
        />
        <KpiTile
          label="Inventory Alerts"
          value={(m?.lowStockProducts ?? 0) + (m?.expiringMedicines ?? 0)}
          sub={`${m?.lowStockProducts ?? 0} low stock · ${m?.expiringMedicines ?? 0} expiring`}
          highlight={((m?.lowStockProducts ?? 0) + (m?.expiringMedicines ?? 0)) > 0}
          icon={Boxes}
          loading={loading && !data}
          onClick={() => onSelectModule('inventory')}
        />
        <KpiTile
          label="Audit & Sync Queue"
          value={adm?.auditLogsCount ?? 0}
          sub={`${localPending.total} local pending`}
          highlight={localPending.total > 0}
          icon={RefreshCw}
          loading={loading && !data}
          onClick={() => onSelectModule('sync')}
        />
      </div>

      {/* Row 3: Approvals, Inventory Alerts & Sync Status */}
      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard
          title="Account Approvals"
          icon={UserCheck}
          actionLabel="Manage"
          onAction={() => onSelectModule('customer_approvals')}
        >
          {!data?.pendingCustomerApprovalsList?.length ? (
            <EmptyState text="No customer accounts awaiting approval." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.pendingCustomerApprovalsList.slice(0, 5).map((c) => (
                <li key={c.id} className="px-5 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink-900 truncate">{c.fullName}</p>
                    <p className="text-[11px] text-ink-500 truncate">{c.phone}</p>
                  </div>
                  <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${statusTone(c.approvalStatus)}`}>
                    {c.approvalStatus.replace(/_/g, ' ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Inventory Overview Alerts"
          icon={Boxes}
          actionLabel="Open inventory"
          onAction={() => onSelectModule('inventory')}
        >
          {(!data?.lowStockList?.length && !data?.expiringList?.length) ? (
            <EmptyState text="Stock levels and expiry dates are healthy." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {(data?.lowStockList ?? []).slice(0, 3).map((item) => (
                <li key={`ls-${item.id}`} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900 truncate">{item.name}</p>
                    <p className="font-mono text-[10px] text-ink-500">Low Stock · {item.sku}</p>
                  </div>
                  <span className="font-mono font-semibold text-gold-700 shrink-0">
                    {item.stockQty}/{item.reorderLevel}
                  </span>
                </li>
              ))}
              {(data?.expiringList ?? []).slice(0, 3).map((item) => (
                <li key={`ex-${item.id}`} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900 truncate">{item.name}</p>
                    <p className="font-mono text-[10px] text-ink-500">Expiring · Qty {item.stockQty}</p>
                  </div>
                  <span className="font-mono font-semibold text-red-700 shrink-0">{item.expiryDate}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Backup & Sync Status"
          icon={RefreshCw}
          actionLabel="Sync Center"
          onAction={() => onSelectModule('sync')}
        >
          <div className="p-5 space-y-3 text-xs">
            <div className="flex justify-between gap-2">
              <span className="text-ink-500">Server sync logs</span>
              <span className="font-mono font-semibold text-ink-900 tabular-nums">{adm?.syncLogsCount ?? 0}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-500">Last recorded sync</span>
              <span className="font-mono text-ink-700 text-right">{formatDateTime(adm?.lastSyncAt)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-500">Local pending queue</span>
              <span className={`font-mono font-semibold tabular-nums ${localPending.total > 0 ? 'text-gold-700' : 'text-forest-800'}`}>
                {localPending.total} item(s)
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-500">Active staff sessions</span>
              <span className="font-mono font-semibold text-ink-900 tabular-nums">{adm?.activeSessionsCount ?? 0}</span>
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Row 4: Financial Transactions & Audit Logs */}
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Recent Financial Transactions"
          icon={Wallet}
          actionLabel="Finance ledger"
          onAction={() => onSelectModule('finance')}
        >
          {!data?.recentTransactions?.length ? (
            <EmptyState text="No invoices, expenses, or stock movements recorded yet." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-sage-100 bg-sage-50 text-ink-600">
                  <tr>
                    <th className="px-5 py-2.5">Date</th>
                    <th className="px-5 py-2.5">Entry</th>
                    <th className="px-5 py-2.5">Status</th>
                    <th className="px-5 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-sage-100">
                  {data.recentTransactions.slice(0, 8).map((tx) => (
                    <tr key={tx.id}>
                      <td className="px-5 py-2.5 font-mono text-ink-600 tabular-nums whitespace-nowrap">{tx.date}</td>
                      <td className="px-5 py-2.5">
                        <p className="font-medium text-ink-900">{tx.title}</p>
                        <p className="text-[11px] text-ink-500 capitalize">{tx.subtitle}</p>
                      </td>
                      <td className="px-5 py-2.5 capitalize text-ink-700">{tx.status}</td>
                      <td
                        className={`px-5 py-2.5 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                          tx.amountUgx !== null && tx.amountUgx < 0 ? 'text-red-700' : 'text-forest-900'
                        }`}
                      >
                        {formatUgx(tx.amountUgx)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard
          title="Audit Logs & System Activity"
          icon={CheckCircle2}
          actionLabel="Employees & RBAC"
          onAction={() => onSelectModule('employees')}
        >
          {(!data?.recentActivity?.length && localPending.history.length === 0) ? (
            <EmptyState text="Staff registrations, role changes, approvals, and financial actions will appear here." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {localPending.history.slice(0, 2).map((h) => (
                <li key={`lh-${h.id ?? h.timestamp}`} className="px-5 py-2.5 bg-gold-100/30">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold text-ink-900">Local Device · {h.entityType}</span>
                    <span className="font-mono text-[10px] text-gold-700 capitalize">{h.status}</span>
                  </div>
                  <p className="text-[11px] text-ink-600">{h.message ?? `${h.operation} queued locally.`}</p>
                </li>
              ))}
              {(data?.recentActivity ?? []).slice(0, 7).map((act) => (
                <li key={act.id} className="px-5 py-2.5">
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold text-ink-900">{act.actorName}</span>
                    <span className="font-mono text-[10px] text-ink-500 tabular-nums">{formatDateTime(act.createdAt)}</span>
                  </div>
                  <p className="text-[11px] text-ink-600">{act.summary}</p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Admin Shortcuts */}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="button" size="sm" onClick={() => onSelectModule('employees')}>
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          Staff & Roles
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('cms')}>
          Services & Business Info
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('shop')}>
          Products Catalogue
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('reports', { reportsTab: 'financial' })}>
          <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
          Financial Reports
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('reports', { reportsTab: 'pharmacy' })}>
          Stock Reports
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('settings')}>
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          System Settings
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. RECEPTIONIST DASHBOARD                                                  */
/* -------------------------------------------------------------------------- */

export function ReceptionistDashboard({
  data,
  loading,
  localPending,
  hasPermission,
  onSelectModule,
}: RoleDashboardProps) {
  const m = data?.metrics;
  const canCreateInvoice = hasPermission(['finance.manage', 'pos.transact']);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <KpiTile
          label="Today's Visits"
          value={m?.todaysAppointments ?? 0}
          icon={Calendar}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'appointments' })}
        />
        <KpiTile
          label="Upcoming"
          value={m?.upcomingAppointments ?? 0}
          icon={Clock}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'appointments' })}
        />
        <KpiTile
          label="Pending Bookings"
          value={(m?.pendingAppointments ?? 0) + localPending.appointments}
          highlight={((m?.pendingAppointments ?? 0) + localPending.appointments) > 0}
          icon={CheckCircle2}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'appointments' })}
        />
        <KpiTile
          label="On-Call Requests"
          value={(m?.onCallRequests ?? 0) + localPending.onCall}
          highlight={((m?.onCallRequests ?? 0) + localPending.onCall) > 0}
          icon={Phone}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'on_call' })}
        />
        <KpiTile
          label="Unread Enquiries"
          value={m?.unreadEnquiries ?? 0}
          highlight={(m?.unreadEnquiries ?? 0) > 0}
          icon={Mail}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments', { subTab: 'messages' })}
        />
        <KpiTile
          label="Customers"
          value={m?.totalCustomers ?? 0}
          sub={m?.pendingCustomerApprovals ? `${m.pendingCustomerApprovals} awaiting vet approval` : undefined}
          icon={Users}
          loading={loading && !data}
          onClick={() => onSelectModule('customers')}
        />
      </div>

      {/* Front-desk Queue */}
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Today's Check-In & Check-Out Queue"
          icon={Calendar}
          actionLabel="Manage Check-In"
          onAction={() => onSelectModule('appointments', { subTab: 'appointments' })}
        >
          {!data?.todaysAppointmentsList?.length ? (
            <EmptyState text="No appointments booked for today yet." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.todaysAppointmentsList.map((a) => (
                <li key={a.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-forest-900">{a.appointmentTime}</span>
                      <span className="font-semibold text-ink-900 truncate">{a.customerName}</span>
                    </div>
                    <p className="text-[11px] text-ink-600 truncate">
                      {a.animalName} ({a.animalSpecies}) · {a.serviceType} · Ref {a.bookingRef}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize ${statusTone(a.status)}`}>
                      {a.status.replace(/_/g, ' ')}
                    </span>
                    <a
                      href={`tel:${a.phone}`}
                      className="inline-flex items-center gap-1 rounded border border-sage-200 px-2 py-1 text-[11px] font-medium text-forest-800 hover:bg-sage-50"
                    >
                      <Phone className="h-3 w-3" aria-hidden="true" />
                      Call
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Upcoming Appointments"
          icon={Clock}
          actionLabel="Schedule new"
          onAction={() => onSelectModule('appointments', { subTab: 'appointments' })}
        >
          {!data?.upcomingAppointmentsList?.length ? (
            <EmptyState text="No upcoming appointments booked past today." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.upcomingAppointmentsList.slice(0, 6).map((a) => (
                <li key={a.id} className="px-5 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink-900 truncate">
                      {a.customerName} — {a.animalName}
                    </p>
                    <p className="text-[11px] text-ink-600 truncate">
                      {a.serviceType} · {a.phone}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono text-[11px] font-semibold text-ink-800">
                      {a.appointmentDate} · {a.appointmentTime}
                    </p>
                    <span className={`inline-block mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-semibold capitalize ${statusTone(a.status)}`}>
                      {a.status}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Enquiries & On-Call */}
      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Customer Enquiries & Messages"
          icon={MessageCircle}
          actionLabel="View messages"
          onAction={() => onSelectModule('appointments', { subTab: 'messages' })}
        >
          {!data?.unreadEnquiriesList?.length ? (
            <EmptyState text="All customer messages have been read or replied to." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.unreadEnquiriesList.slice(0, 5).map((msg) => (
                <li key={msg.id} className="px-5 py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-ink-900 truncate">{msg.subject}</p>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${statusTone(msg.status)}`}>
                      {msg.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-ink-600 truncate">
                    {msg.senderName} · {msg.phone}
                  </p>
                  <div className="flex items-center gap-3 text-[11px]">
                    <a href={`tel:${msg.phone}`} className="text-forest-800 font-medium hover:underline">Call</a>
                    {msg.email && (
                      <a href={`mailto:${msg.email}`} className="text-forest-800 font-medium hover:underline">Email</a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Pending On-Call Visit Requests"
          icon={Phone}
          actionLabel="Triage queue"
          onAction={() => onSelectModule('appointments', { subTab: 'on_call' })}
        >
          {!data?.pendingOnCallList?.length ? (
            <EmptyState text="No pending on-call visit requests right now." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.pendingOnCallList.slice(0, 5).map((r) => (
                <li key={r.id} className="px-5 py-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink-900 truncate">{r.customerName} · {r.animalType}</p>
                    <p className="text-[11px] text-ink-600 truncate">{r.location} — {r.issueSummary}</p>
                  </div>
                  <a href={`tel:${r.phone}`} className="font-mono text-[11px] font-semibold text-forest-800 hover:underline shrink-0">
                    {r.phone}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Front-desk Shortcuts */}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="button" size="sm" onClick={() => onSelectModule('customers')}>
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          Register / Search Customer
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('patients')}>
          <PawPrint className="h-3.5 w-3.5" aria-hidden="true" />
          Assist Animal Registration
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('appointments', { subTab: 'appointments' })}>
          <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
          Appointments & Check-In
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('appointments', { subTab: 'messages' })}>
          Customer Communication
        </Button>
        {canCreateInvoice && (
          <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule(hasPermission('pos.transact') ? 'pos' : 'finance')}>
            <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
            Create Invoice / POS
          </Button>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. VETERINARY ASSISTANT DASHBOARD                                          */
/* -------------------------------------------------------------------------- */

export function AssistantDashboard({
  data,
  loading,
  onSelectModule,
  onOpenAnimal,
}: RoleDashboardProps) {
  const m = data?.metrics;

  return (
    <div className="space-y-6">
      {/* Scope Notice */}
      <div className="flex items-start gap-2.5 rounded-lg border border-sage-300 bg-sage-50 px-4 py-3 text-xs text-ink-700">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-forest-800" aria-hidden="true" />
        <p>
          <strong>Clinical Assistant Scope:</strong> You can update observations, assist with vaccinations &amp;
          dewormings, and track follow-up tasks. Diagnoses and prescriptions shown below are{' '}
          <strong>read-only</strong> and cannot be independently approved without veterinarian authorisation.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <KpiTile
          label="Today's Appointments"
          value={m?.todaysAppointments ?? 0}
          icon={Calendar}
          loading={loading && !data}
          onClick={() => onSelectModule('appointments')}
        />
        <KpiTile
          label="Inpatients Assigned"
          value={m?.activeHospitalisations ?? 0}
          highlight={(m?.activeHospitalisations ?? 0) > 0}
          icon={HeartPulse}
          loading={loading && !data}
          onClick={() => onSelectModule('surgery')}
        />
        <KpiTile
          label="Vaccinations Due"
          value={m?.vaccinationsDue ?? 0}
          highlight={(m?.vaccinationsDue ?? 0) > 0}
          icon={Syringe}
          loading={loading && !data}
          onClick={() => onSelectModule('vaccinations')}
        />
        <KpiTile
          label="Dewormings Due"
          value={m?.dewormingsDue ?? 0}
          icon={Syringe}
          loading={loading && !data}
          onClick={() => onSelectModule('vaccinations')}
        />
        <KpiTile
          label="Follow-Up Tasks"
          value={m?.followUpsDue ?? 0}
          highlight={(m?.followUpsDue ?? 0) > 0}
          icon={ClipboardList}
          loading={loading && !data}
          onClick={() => onSelectModule('patients')}
        />
        <KpiTile
          label="Lab Samples Pending"
          value={m?.pendingLabOrders ?? 0}
          icon={FlaskConical}
          loading={loading && !data}
          onClick={() => onSelectModule('laboratory')}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard
          title="Today's Appointments"
          icon={Calendar}
          actionLabel="View schedule"
          onAction={() => onSelectModule('appointments')}
        >
          {!data?.todaysAppointmentsList?.length ? (
            <EmptyState text="No appointments scheduled for today." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.todaysAppointmentsList.map((a) => (
                <li key={a.id} className="px-5 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink-900 truncate">{a.animalName} ({a.animalSpecies})</p>
                    <p className="text-[11px] text-ink-600 truncate">{a.serviceType} · {a.customerName}</p>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-forest-900 shrink-0">{a.appointmentTime}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Hospitalised Animals & Observations"
          icon={HeartPulse}
          actionLabel="Update observations"
          onAction={() => onSelectModule('surgery')}
        >
          {!data?.activeHospitalisationsList?.length ? (
            <EmptyState text="No animals currently admitted to inpatient care." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.activeHospitalisationsList.map((h) => (
                <li key={h.id} className="px-5 py-3 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(h.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate text-left"
                    >
                      {h.animalName}
                    </button>
                    <span className="rounded bg-sage-100 px-2 py-0.5 text-[10px] font-semibold text-forest-900 shrink-0">
                      {h.wardOrCage}
                    </span>
                  </div>
                  <p className="text-[11px] text-ink-600 truncate">{h.reason}</p>
                  {h.monitoringNotes && (
                    <p className="text-[11px] text-ink-500 italic truncate">{h.monitoringNotes}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Follow-Up Tasks"
          icon={ClipboardList}
          actionLabel="Open patients"
          onAction={() => onSelectModule('patients')}
        >
          {!data?.followUpsList?.length ? (
            <EmptyState text="No pending follow-up tasks." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.followUpsList.slice(0, 6).map((f) => (
                <li key={f.id} className="px-5 py-3 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(f.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate block text-left"
                    >
                      {f.animalName}
                    </button>
                    <p className="text-[11px] text-ink-600 truncate">{f.reason}</p>
                  </div>
                  <span className="font-mono text-[11px] text-gold-700 font-semibold shrink-0">{f.dueDate}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard
          title="Vaccination & Deworming Assistance"
          icon={Syringe}
          actionLabel="Record assistance"
          onAction={() => onSelectModule('vaccinations')}
        >
          {(!data?.upcomingVaccinations?.length && !data?.upcomingDewormingsList?.length) ? (
            <EmptyState text="No vaccinations or dewormings due in the next 14 days." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {(data?.upcomingVaccinations ?? []).slice(0, 4).map((v) => (
                <li key={`av-${v.id}`} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    {v.animalId ? (
                      <button type="button" onClick={() => onOpenAnimal(v.animalId!)} className="font-semibold text-forest-800 hover:underline truncate block">
                        {v.animalName}
                      </button>
                    ) : (
                      <p className="font-semibold text-ink-900 truncate">{v.animalName}</p>
                    )}
                    <p className="text-[11px] text-ink-500">Vaccine · {v.vaccineName}</p>
                  </div>
                  <span className="font-mono text-[11px] text-forest-800 shrink-0">{v.nextDueDate}</span>
                </li>
              ))}
              {(data?.upcomingDewormingsList ?? []).slice(0, 4).map((d) => (
                <li key={`ad-${d.id}`} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <button type="button" onClick={() => onOpenAnimal(d.animalId)} className="font-semibold text-forest-800 hover:underline truncate block">
                      {d.animalName}
                    </button>
                    <p className="text-[11px] text-ink-500">Deworming · {d.productName}</p>
                  </div>
                  <span className="font-mono text-[11px] text-gold-700 shrink-0">{d.nextDueDate}</span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Veterinary Instructions & Rx (Read-Only)"
          icon={FileText}
          actionLabel="View Rx"
          onAction={() => onSelectModule('prescriptions')}
        >
          {!data?.pendingRxList?.length ? (
            <EmptyState text="No active prescription instructions from the veterinarian." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.pendingRxList.slice(0, 6).map((rx) => (
                <li key={rx.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(rx.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate text-left"
                    >
                      {rx.animalName}
                    </button>
                    <span className="text-[10px] font-medium text-ink-500 shrink-0">Read-Only</span>
                  </div>
                  <p className="text-[11px] text-ink-600 truncate">
                    {rx.medicationName} — {rx.dosage}, {rx.frequency} for {rx.duration}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="button" size="sm" onClick={() => onSelectModule('vaccinations')}>
          <Syringe className="h-3.5 w-3.5" aria-hidden="true" />
          Vaccination & Deworming
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('patients')}>
          <PawPrint className="h-3.5 w-3.5" aria-hidden="true" />
          Patient History
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('surgery')}>
          Observations & Ward
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('laboratory')}>
          Lab Samples
        </Button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 5. PHARMACY & SHOP DASHBOARD                                               */
/* -------------------------------------------------------------------------- */

export function PharmacyShopDashboard({
  data,
  loading,
  hasPermission,
  onSelectModule,
  onOpenAnimal,
}: RoleDashboardProps) {
  const m = data?.metrics;
  const ph = data?.pharmacySummary;
  const canViewReports = hasPermission('reports.view');

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        <KpiTile
          label="Daily Sales"
          value={ph?.dailySalesTotalUgx !== null && ph?.dailySalesTotalUgx !== undefined ? formatUgx(ph.dailySalesTotalUgx) : (ph?.dailySalesCount ?? 0)}
          sub={`${ph?.dailySalesCount ?? 0} invoice(s) today`}
          icon={CreditCard}
          loading={loading && !data}
          onClick={() => onSelectModule('pos')}
        />
        <KpiTile
          label="Catalogue Products"
          value={ph?.activeProductsCount ?? 0}
          sub="Active SKUs in stock"
          icon={ShoppingBag}
          loading={loading && !data}
          onClick={() => onSelectModule('shop')}
        />
        <KpiTile
          label="Low-Stock Alerts"
          value={m?.lowStockProducts ?? 0}
          sub="At or below reorder level"
          highlight={(m?.lowStockProducts ?? 0) > 0}
          icon={AlertTriangle}
          loading={loading && !data}
          onClick={() => onSelectModule('inventory')}
        />
        <KpiTile
          label="Expiry Alerts (30d)"
          value={m?.expiringMedicines ?? 0}
          sub={`${ph?.expiredCount ?? 0} already expired`}
          highlight={((m?.expiringMedicines ?? 0) + (ph?.expiredCount ?? 0)) > 0}
          icon={AlertTriangle}
          loading={loading && !data}
          onClick={() => onSelectModule('pharmacy')}
        />
        <KpiTile
          label="Pending Prescriptions"
          value={m?.pendingPrescriptions ?? 0}
          sub="Ready for dispensing"
          highlight={(m?.pendingPrescriptions ?? 0) > 0}
          icon={Pill}
          loading={loading && !data}
          onClick={() => onSelectModule('pharmacy')}
        />
        <KpiTile
          label="Suppliers"
          value={ph?.suppliersCount ?? 0}
          sub="Registered vendors"
          icon={Truck}
          loading={loading && !data}
          onClick={() => onSelectModule('suppliers')}
        />
        <KpiTile
          label="Purchase Orders"
          value={ph?.pendingPurchasesCount ?? 0}
          sub="Open / pending delivery"
          icon={ShoppingCart}
          loading={loading && !data}
          onClick={() => onSelectModule('purchases')}
        />
        <KpiTile
          label="Returns Logged"
          value={ph?.returnsCount ?? 0}
          sub="Customer refunds/returns"
          icon={Receipt}
          loading={loading && !data}
          onClick={() => onSelectModule('pos')}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <SectionCard
          title="Prescription Dispensing Queue"
          icon={Pill}
          actionLabel="Open dispensing"
          onAction={() => onSelectModule('pharmacy')}
        >
          {!data?.pendingRxList?.length ? (
            <EmptyState text="No prescriptions currently awaiting dispensing." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.pendingRxList.slice(0, 6).map((rx) => (
                <li key={rx.id} className="px-5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenAnimal(rx.animalId)}
                      className="font-semibold text-forest-800 hover:underline underline-offset-4 truncate text-left"
                    >
                      {rx.animalName}
                    </button>
                    <span className={`rounded px-2 py-0.5 text-[10px] font-semibold capitalize shrink-0 ${statusTone(rx.status)}`}>
                      {rx.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-ink-600 truncate">
                    {rx.medicationName} · {rx.dosage} ({rx.frequency})
                  </p>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Low-Stock Products"
          icon={Boxes}
          actionLabel="Adjust stock"
          onAction={() => onSelectModule('inventory')}
        >
          {!data?.lowStockList?.length ? (
            <EmptyState text="No products currently at or below reorder level." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.lowStockList.slice(0, 8).map((item) => (
                <li key={item.id} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900 truncate">{item.name}</p>
                    <p className="font-mono text-[10px] text-ink-500">{item.sku}</p>
                  </div>
                  <span className="font-mono font-semibold text-gold-700 tabular-nums shrink-0">
                    {item.stockQty} / {item.reorderLevel}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard
          title="Expiring Batches (30d)"
          icon={AlertTriangle}
          actionLabel="Batch tracking"
          onAction={() => onSelectModule('pharmacy')}
        >
          {!data?.expiringList?.length ? (
            <EmptyState text="No active medicines expiring within the next 30 days." />
          ) : (
            <ul className="divide-y divide-sage-100 text-xs">
              {data.expiringList.slice(0, 8).map((item) => (
                <li key={item.id} className="px-5 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium text-ink-900 truncate">{item.name}</p>
                    <p className="font-mono text-[10px] text-ink-500">Qty {item.stockQty}</p>
                  </div>
                  <span className="font-mono font-semibold text-red-700 tabular-nums shrink-0">
                    {item.expiryDate}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      {/* Recent Sales / Stock Movements */}
      <SectionCard
        title="Recent Sales & Stock Movements"
        icon={Receipt}
        actionLabel="POS & Sales History"
        onAction={() => onSelectModule('pos')}
      >
        {!data?.recentTransactions?.length ? (
          <EmptyState text="No recent sales or stock transactions recorded." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-sage-100 bg-sage-50 text-ink-600">
                <tr>
                  <th className="px-5 py-2.5">Date</th>
                  <th className="px-5 py-2.5">Entry</th>
                  <th className="px-5 py-2.5">Status</th>
                  <th className="px-5 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sage-100">
                {data.recentTransactions.slice(0, 8).map((tx) => (
                  <tr key={tx.id}>
                    <td className="px-5 py-2.5 font-mono text-ink-600 tabular-nums whitespace-nowrap">{tx.date}</td>
                    <td className="px-5 py-2.5">
                      <p className="font-medium text-ink-900">{tx.title}</p>
                      <p className="text-[11px] text-ink-500 capitalize">{tx.subtitle}</p>
                    </td>
                    <td className="px-5 py-2.5 capitalize text-ink-700">{tx.status}</td>
                    <td className="px-5 py-2.5 text-right font-mono font-medium tabular-nums text-forest-900 whitespace-nowrap">
                      {formatUgx(tx.amountUgx)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>

      <div className="flex flex-wrap gap-2 pt-1">
        <Button type="button" size="sm" onClick={() => onSelectModule('pos')}>
          <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
          Open POS Terminal
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('pharmacy')}>
          Dispense Rx
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('shop')}>
          Product Catalogue
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('inventory')}>
          Stock Adjustments
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('suppliers')}>
          Suppliers
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('purchases')}>
          Purchase Orders
        </Button>
        {canViewReports && (
          <Button type="button" variant="outline" size="sm" onClick={() => onSelectModule('reports', { reportsTab: 'pharmacy' })}>
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            Daily Sales Reports
          </Button>
        )}
      </div>
    </div>
  );
}
