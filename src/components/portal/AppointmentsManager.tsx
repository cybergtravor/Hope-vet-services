/**
 * @fileoverview Staff Appointments, Calendar, Emergency & On-Call Queue & Contact Messages manager.
 * Supports:
 * - List and interactive Month Calendar views with live slot-conflict warnings.
 * - Full appointment workflow: Pending, Approved, Confirmed, Rescheduled, In progress,
 *   Completed, Cancelled, Declined (with reason), and Missed / No-show.
 * - Staff/veterinarian assignment, arrival/completion timestamps, and walk-in booking creation.
 * - Dedicated urgency-sorted Emergency & On-Call request queue with photo preview,
 *   Accept / Decline (with reason) / Schedule / Complete, assignment, Call & WhatsApp actions.
 */
import { clinicToday } from '@/src/lib/clinic-date.ts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  List,
  LogIn,
  LogOut,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Search,
  UserCheck,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { DEFAULT_SERVICE_PAGES } from '@/src/config/services-catalog.ts';
import { authFetch } from '@/src/lib/firebase.ts';
import { offlineDb } from '@/src/lib/offline-db.ts';
import { formatUrgencyLabel, getUrgencyBadgeClass } from '@/src/lib/request-status.ts';
import { queueOfflineMutation } from '@/src/lib/sync-engine.ts';
import { createMutationId } from '@/src/lib/utils.ts';
import {
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_TIME_SLOTS,
  SERVICE_REQUEST_STATUS_LABELS,
  type AppointmentRow,
  type AppointmentStatus,
  type ContactMessageRow,
  type ServiceRequestRow,
  type ServiceRequestStatus,
} from '@/src/types/domain.ts';
import { Button } from '@/src/components/ui/button.tsx';
import { Input, Label, Select, Textarea } from '@/src/components/ui/fields.tsx';

type SubTab = 'appointments' | 'on_call' | 'messages';
type ViewMode = 'list' | 'calendar';

interface EnrichedAppointment extends AppointmentRow {
  whatsappReplyUrl?: string;
}

interface AssigneeOption {
  id: number;
  name: string;
  roleSlug: string;
  jobTitle?: string | null;
}

interface NotificationStatus {
  emailConfigured: boolean;
  smsConfigured: boolean;
  whatsappReady: boolean;
  note: string;
}

const ALL_STATUSES: AppointmentStatus[] = [
  'pending',
  'approved',
  'confirmed',
  'rescheduled',
  'in_progress',
  'completed',
  'cancelled',
  'declined',
  'no_show',
];

const ACTIVE_BOOKING_SET = new Set<AppointmentStatus>([
  'pending',
  'approved',
  'confirmed',
  'rescheduled',
  'in_progress',
]);

const SPECIES_OPTIONS = [
  'Dog',
  'Cat',
  'Cattle',
  'Goat',
  'Sheep',
  'Pig',
  'Poultry / Flock',
  'Horse',
  'Rabbit',
  'Other',
];

const SERVICE_OPTIONS = [
  ...DEFAULT_SERVICE_PAGES.filter((s) => s.slug !== 'on-call-veterinary-services').map((s) => s.title),
  'Veterinary Product / Feed Guidance',
  'Other Veterinary Consultation',
];

const URGENCY_RANK: Record<string, number> = {
  emergency: 0,
  urgent: 1,
  soon: 2,
  routine: 3,
};

function todayIso(): string {
  return clinicToday();
}

function statusPillClass(status: string): string {
  switch (status) {
    case 'approved':
    case 'confirmed':
    case 'accepted':
    case 'completed':
    case 'replied':
      return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    case 'in_progress':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'rescheduled':
    case 'scheduled':
      return 'bg-violet-50 text-violet-800 border-violet-200';
    case 'cancelled':
    case 'declined':
      return 'bg-rose-50 text-rose-800 border-rose-200';
    case 'no_show':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'pending':
    case 'new':
    default:
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

function calendarDotClass(status: AppointmentStatus): string {
  switch (status) {
    case 'confirmed':
    case 'approved':
    case 'completed':
      return 'bg-emerald-600';
    case 'in_progress':
      return 'bg-indigo-600';
    case 'rescheduled':
      return 'bg-violet-600';
    case 'cancelled':
    case 'declined':
    case 'no_show':
      return 'bg-rose-500';
    default:
      return 'bg-amber-500';
  }
}

function toWhatsappHref(phone: string, text: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  const normalized = digits.startsWith('0') ? `256${digits.slice(1)}` : digits;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
}

function formatTimeStamp(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

export function AppointmentsManager({
  canManage = true,
  isOnline = true,
  initialSubTab,
  onOpenPatients,
  onOpenFarmVisits,
}: {
  canManage?: boolean;
  isOnline?: boolean;
  initialSubTab?: SubTab;
  onOpenPatients?: () => void;
  onOpenFarmVisits?: () => void;
} = {}) {
  const [subTab, setSubTab] = useState<SubTab>(initialSubTab ?? 'appointments');
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [appointments, setAppointments] = useState<EnrichedAppointment[]>([]);
  const [requests, setRequests] = useState<ServiceRequestRow[]>([]);
  const [messages, setMessages] = useState<ContactMessageRow[]>([]);
  const [assignees, setAssignees] = useState<AssigneeOption[]>([]);
  const [notifications, setNotifications] = useState<NotificationStatus | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | AppointmentStatus>('all');
  const [onCallUrgencyFilter, setOnCallUrgencyFilter] = useState<'all' | 'emergency' | 'urgent' | 'soon' | 'routine'>('all');
  const [onCallStatusFilter, setOnCallStatusFilter] = useState<'all' | ServiceRequestStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Calendar state
  const [calMonth, setCalMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedCalDate, setSelectedCalDate] = useState<string>(todayIso());

  // Appointment inline edit state
  const [editingApptId, setEditingApptId] = useState<number | null>(null);
  const [editStatus, setEditStatus] = useState<AppointmentStatus>('confirmed');
  const [editDate, setEditDate] = useState('');
  const [editTime, setEditTime] = useState('09:00');
  const [editAssigneeId, setEditAssigneeId] = useState<string>('');
  const [editNotes, setEditNotes] = useState('');
  const [editDeclineReason, setEditDeclineReason] = useState('');
  const [saving, setSaving] = useState(false);

  // Walk-in / New Appointment modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newCustomerName, setNewCustomerName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newLocation, setNewLocation] = useState('Hope Veterinary Clinic, Abaita Ababiri');
  const [newAnimalName, setNewAnimalName] = useState('');
  const [newSpecies, setNewSpecies] = useState('Dog');
  const [newService, setNewService] = useState(SERVICE_OPTIONS[0]);
  const [newDate, setNewDate] = useState(todayIso());
  const [newTime, setNewTime] = useState('09:00');
  const [newStatus, setNewStatus] = useState<AppointmentStatus>('confirmed');
  const [newAssigneeId, setNewAssigneeId] = useState('');
  const [newDesc, setNewDesc] = useState('');

  // Inline confirmation / decline modals
  const [confirmAction, setConfirmAction] = useState<{
    appt: EnrichedAppointment;
    kind: 'check_in' | 'check_out' | 'cancel' | 'no_show';
  } | null>(null);
  const [declineTarget, setDeclineTarget] = useState<
    | { kind: 'appointment'; item: EnrichedAppointment }
    | { kind: 'request'; item: ServiceRequestRow }
    | null
  >(null);
  const [declineReasonInput, setDeclineReasonInput] = useState('');

  // Service request inline edit
  const [editingReqId, setEditingReqId] = useState<number | null>(null);
  const [reqStatus, setReqStatus] = useState<ServiceRequestStatus>('scheduled');
  const [reqAssigneeId, setReqAssigneeId] = useState<string>('');
  const [reqNotes, setReqNotes] = useState('');
  const [reqDeclineReason, setReqDeclineReason] = useState('');

  useEffect(() => {
    if (initialSubTab) setSubTab(initialSubTab);
  }, [initialSubTab]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!isOnline) {
      try {
        const cached = await offlineDb.appointments.toArray();
        const mapped = cached.map((row) => {
          const d = row.data as Record<string, unknown>;
          return {
            id: Number(row.serverId ?? d['id'] ?? 0),
            bookingRef: String(d['bookingRef'] ?? 'PENDING-SYNC'),
            customerName: String(d['customerName'] ?? ''),
            phone: String(d['phone'] ?? ''),
            email: (d['email'] as string | null) ?? null,
            location: String(d['location'] ?? ''),
            animalName: String(d['animalName'] ?? ''),
            animalSpecies: String(d['animalSpecies'] ?? ''),
            breed: (d['breed'] as string | null) ?? null,
            animalAge: (d['animalAge'] as string | null) ?? null,
            serviceType: String(d['serviceType'] ?? ''),
            appointmentDate: String(d['appointmentDate'] ?? ''),
            appointmentTime: String(d['appointmentTime'] ?? ''),
            description: String(d['description'] ?? ''),
            additionalInfo: (d['additionalInfo'] as string | null) ?? null,
            staffNotes: (d['staffNotes'] as string | null) ?? null,
            photoUrl: (d['photoUrl'] as string | null) ?? null,
            assignedToName: (d['assignedToName'] as string | null) ?? null,
            hasConflict: Boolean(d['hasConflict']),
            conflictNote: (d['conflictNote'] as string | null) ?? null,
            status: (d['status'] as AppointmentStatus) ?? 'pending',
            createdAt: String(d['createdAt'] ?? row.updatedAt),
            updatedAt: String(d['updatedAt'] ?? row.updatedAt),
          } as EnrichedAppointment;
        });
        setAppointments(mapped);
      } catch {
        setError('Unable to read cached appointments offline.');
      } finally {
        setLoading(false);
      }
      return;
    }
    try {
      const [aRes, rRes, mRes, sRes] = await Promise.all([
        authFetch('/api/admin/appointments'),
        authFetch('/api/service-requests'),
        authFetch('/api/admin/contact-messages'),
        authFetch('/api/admin/appointments/assignees'),
      ]);
      if (aRes.ok) {
        const d = (await aRes.json()) as {
          appointments: EnrichedAppointment[];
          notifications?: NotificationStatus;
        };
        setAppointments(d.appointments);
        setNotifications(d.notifications ?? null);
      }
      if (rRes.ok) {
        const d = (await rRes.json()) as { requests: ServiceRequestRow[] };
        setRequests(d.requests);
      }
      if (mRes.ok) {
        const d = (await mRes.json()) as { messages: ContactMessageRow[] };
        setMessages(d.messages);
      }
      if (sRes.ok) {
        const d = (await sRes.json()) as { assignees: AssigneeOption[] };
        setAssignees(d.assignees ?? []);
      }
    } catch {
      setError('Unable to load appointments right now.');
    } finally {
      setLoading(false);
    }
  }, [isOnline]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Map date -> taken slots (for conflict checking in edit/new forms)
  const slotsByDate = useMemo(() => {
    const map = new Map<string, Array<{ id: number; time: string; customerName: string }>>();
    for (const a of appointments) {
      if (!ACTIVE_BOOKING_SET.has(a.status)) continue;
      const list = map.get(a.appointmentDate) ?? [];
      list.push({ id: a.id, time: a.appointmentTime, customerName: a.customerName });
      map.set(a.appointmentDate, list);
    }
    return map;
  }, [appointments]);

  const conflictAppointments = useMemo(
    () => appointments.filter((a) => a.hasConflict && ACTIVE_BOOKING_SET.has(a.status)),
    [appointments],
  );

  const openEmergencyCount = useMemo(
    () =>
      requests.filter(
        (r) =>
          r.requestKind === 'on_call' &&
          ['pending', 'accepted', 'scheduled'].includes(r.status) &&
          (r.urgency === 'emergency' || r.urgency === 'urgent'),
      ).length,
    [requests],
  );

  const startEditAppointment = (appt: EnrichedAppointment) => {
    setEditingApptId(appt.id);
    setEditStatus(appt.status);
    setEditDate(appt.appointmentDate);
    setEditTime(appt.appointmentTime);
    setEditAssigneeId(appt.assignedUserId ? String(appt.assignedUserId) : '');
    setEditNotes(appt.staffNotes ?? '');
    setEditDeclineReason(appt.declineReason ?? '');
    setFeedback(null);
    setError(null);
  };

  const saveAppointmentUpdate = async (
    id: number,
    quickPatch?: Record<string, unknown>,
    successMsg?: string,
  ) => {
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const body = quickPatch
        ? quickPatch
        : {
            status: editStatus,
            appointmentDate: editDate,
            appointmentTime: editTime,
            assignedUserId: editAssigneeId ? Number(editAssigneeId) : null,
            staffNotes: editNotes,
            declineReason: editStatus === 'declined' ? editDeclineReason.trim() || null : undefined,
          };
      const res = await authFetch(`/api/admin/appointments/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        appointment?: EnrichedAppointment;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not update appointment.');
        return;
      }
      if (data.appointment) {
        setAppointments((prev) => prev.map((a) => (a.id === id ? data.appointment! : a)));
      }
      setEditingApptId(null);
      setConfirmAction(null);
      setDeclineTarget(null);
      setDeclineReasonInput('');
      setFeedback(successMsg ?? 'Appointment updated successfully.');
    } catch {
      setError('Network error while saving appointment.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmQuickAction = async () => {
    if (!confirmAction) return;
    const { appt, kind } = confirmAction;
    const nowTime = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    const prevNotes = (appt.staffNotes ?? '').trim();
    if (kind === 'check_in') {
      const note = prevNotes ? `${prevNotes} · [Arrived ${nowTime}]` : `[Arrived ${nowTime}]`;
      await saveAppointmentUpdate(
        appt.id,
        { status: 'in_progress', markArrived: true, staffNotes: note },
        `${appt.customerName} (${appt.animalName}) marked arrived & in progress at ${nowTime}.`,
      );
    } else if (kind === 'check_out') {
      const note = prevNotes ? `${prevNotes} · [Completed ${nowTime}]` : `[Completed ${nowTime}]`;
      await saveAppointmentUpdate(
        appt.id,
        { status: 'completed', markCompleted: true, staffNotes: note },
        `${appt.customerName} (${appt.animalName}) marked completed at ${nowTime}.`,
      );
    } else if (kind === 'no_show') {
      const note = prevNotes ? `${prevNotes} · [Missed ${nowTime}]` : `[Missed ${nowTime}]`;
      await saveAppointmentUpdate(
        appt.id,
        { status: 'no_show', staffNotes: note },
        `${appt.bookingRef} recorded as Missed / No-show.`,
      );
    } else {
      const note = prevNotes ? `${prevNotes} · [Cancelled ${nowTime}]` : `[Cancelled ${nowTime}]`;
      await saveAppointmentUpdate(
        appt.id,
        { status: 'cancelled', staffNotes: note },
        `Appointment ${appt.bookingRef} cancelled.`,
      );
    }
  };

  const handleCreateWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    const clientMutationId = createMutationId();
    const payload = {
      clientMutationId,
      customerName: newCustomerName.trim(),
      phone: newPhone.trim(),
      location: newLocation.trim(),
      animalName: newAnimalName.trim(),
      animalSpecies: newSpecies,
      serviceType: newService,
      appointmentDate: newDate,
      appointmentTime: newTime,
      status: newStatus,
      assignedUserId: newAssigneeId ? Number(newAssigneeId) : null,
      description: newDesc.trim() || 'Walk-in / phone clinic appointment.',
    };
    try {
      if (!isOnline) {
        await queueOfflineMutation('appointments', 'create', payload, clientMutationId);
        setShowNewModal(false);
        setFeedback('Appointment saved on this device — will sync when online and be checked for conflicts.');
        await loadAll();
        return;
      }
      const res = await authFetch('/api/admin/appointments', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        appointment?: EnrichedAppointment;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not create appointment.');
        return;
      }
      if (data.appointment) {
        setAppointments((prev) => [data.appointment!, ...prev]);
      }
      setShowNewModal(false);
      setNewCustomerName('');
      setNewPhone('');
      setNewAnimalName('');
      setNewDesc('');
      setFeedback(`Appointment ${data.appointment?.bookingRef ?? ''} created.`);
    } catch {
      setError('Unable to create appointment right now.');
    } finally {
      setSaving(false);
    }
  };

  const saveRequestUpdate = async (
    id: number,
    quickPatch?: Record<string, unknown>,
    successMsg?: string,
  ) => {
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const body = quickPatch
        ? quickPatch
        : {
            status: reqStatus,
            assignedUserId: reqAssigneeId ? Number(reqAssigneeId) : null,
            staffNotes: reqNotes,
            declineReason: reqStatus === 'declined' ? reqDeclineReason.trim() || null : undefined,
          };
      const res = await authFetch(`/api/admin/service-requests/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setError(d.error ?? 'Could not update request.');
        return;
      }
      const d = (await res.json()) as { request: ServiceRequestRow };
      setRequests((prev) => prev.map((r) => (r.id === id ? d.request : r)));
      setEditingReqId(null);
      setDeclineTarget(null);
      setDeclineReasonInput('');
      setFeedback(successMsg ?? 'On-call request updated.');
    } catch {
      setError('Network error while updating request.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDecline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!declineTarget) return;
    const reason = declineReasonInput.trim() || null;
    if (declineTarget.kind === 'appointment') {
      await saveAppointmentUpdate(
        declineTarget.item.id,
        { status: 'declined', declineReason: reason },
        `Appointment ${declineTarget.item.bookingRef} declined.`,
      );
    } else {
      await saveRequestUpdate(
        declineTarget.item.id,
        { status: 'declined', declineReason: reason },
        `Request ${declineTarget.item.bookingRef ?? declineTarget.item.id} declined.`,
      );
    }
  };

  const updateMessageStatus = async (id: number, status: ContactMessageRow['status']) => {
    setError(null);
    try {
      const res = await authFetch(`/api/admin/contact-messages/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        const d = (await res.json()) as { contactMessage: ContactMessageRow };
        setMessages((prev) => prev.map((m) => (m.id === id ? d.contactMessage : m)));
      }
    } catch {
      setError('Unable to update message status.');
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredAppointments = useMemo(() => {
    return appointments.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (!normalizedQuery) return true;
      return [
        a.bookingRef,
        a.customerName,
        a.phone,
        a.animalName,
        a.animalSpecies,
        a.serviceType,
        a.location,
        a.appointmentDate,
        a.assignedToName,
      ]
        .filter(Boolean)
        .some((val) => String(val).toLowerCase().includes(normalizedQuery));
    });
  }, [appointments, statusFilter, normalizedQuery]);

  const filteredRequests = useMemo(() => {
    return requests
      .filter((r) => {
        if (onCallUrgencyFilter !== 'all' && (r.urgency ?? 'routine') !== onCallUrgencyFilter) return false;
        if (onCallStatusFilter !== 'all' && r.status !== onCallStatusFilter) return false;
        if (!normalizedQuery) return true;
        return [
          r.bookingRef,
          r.fullName,
          r.phone,
          r.location,
          r.animalType,
          r.animalName,
          r.serviceType,
          r.notes,
          r.assignedToName,
        ]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(normalizedQuery));
      })
      .sort((a, b) => {
        const rDiff = (URGENCY_RANK[a.urgency ?? 'routine'] ?? 9) - (URGENCY_RANK[b.urgency ?? 'routine'] ?? 9);
        if (rDiff !== 0) return rDiff;
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [requests, onCallUrgencyFilter, onCallStatusFilter, normalizedQuery]);

  const filteredMessages = messages.filter((m) => {
    if (!normalizedQuery) return true;
    return [m.fullName, m.phone, m.email, m.subject, m.message]
      .filter(Boolean)
      .some((val) => String(val).toLowerCase().includes(normalizedQuery));
  });

  // Calendar grid generation
  const calendarDays = useMemo(() => {
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const startWeekday = firstDay.getDay(); // 0 = Sun
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateStr: string; day: number } | null> = [];
    for (let i = 0; i < startWeekday; i += 1) cells.push(null);
    for (let d = 1; d <= daysInMonth; d += 1) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateStr, day: d });
    }
    return cells;
  }, [calMonth]);

  const apptsByDate = useMemo(() => {
    const map = new Map<string, EnrichedAppointment[]>();
    for (const a of filteredAppointments) {
      const list = map.get(a.appointmentDate) ?? [];
      list.push(a);
      map.set(a.appointmentDate, list);
    }
    for (const list of map.values()) {
      list.sort((x, y) => x.appointmentTime.localeCompare(y.appointmentTime));
    }
    return map;
  }, [filteredAppointments]);

  const selectedDayAppointments = apptsByDate.get(selectedCalDate) ?? [];
  const newModalConflicts = (slotsByDate.get(newDate) ?? []).filter((s) => s.time === newTime);

  const renderAppointmentCard = (appt: EnrichedAppointment) => {
    const isEditing = editingApptId === appt.id;
    const arrivedTime = formatTimeStamp(appt.arrivedAt);
    const completedTime = formatTimeStamp(appt.completedAt);
    const editConflicts = (slotsByDate.get(editDate) ?? []).filter(
      (s) => s.id !== appt.id && s.time === editTime,
    );

    return (
      <article
        key={appt.id}
        className={`rounded-lg border bg-white p-5 space-y-4 ${
          appt.hasConflict && ACTIVE_BOOKING_SET.has(appt.status)
            ? 'border-rose-300 ring-1 ring-rose-100'
            : 'border-sage-200'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {appt.photoUrl && (
              <a href={appt.photoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                <img
                  src={appt.photoUrl}
                  alt={`${appt.animalName} preview`}
                  className="h-14 w-14 rounded-md border border-sage-200 object-cover"
                />
              </a>
            )}
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-forest-900 tabular-nums">
                  {appt.bookingRef}
                </span>
                <span
                  className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${statusPillClass(appt.status)}`}
                >
                  {APPOINTMENT_STATUS_LABELS[appt.status] ?? appt.status}
                </span>
                {appt.hasConflict && ACTIVE_BOOKING_SET.has(appt.status) && (
                  <span className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    Slot Conflict
                  </span>
                )}
              </div>
              <h3 className="font-display text-base font-semibold text-ink-900">
                {appt.customerName} — {appt.serviceType}
              </h3>
              <p className="text-xs text-ink-600">
                Animal: <strong>{appt.animalName}</strong> ({appt.animalSpecies}
                {appt.breed ? `, ${appt.breed}` : ''}
                {appt.animalAge ? `, ${appt.animalAge}` : ''}) · Location: {appt.location}
              </p>
              {(appt.assignedToName || arrivedTime || completedTime) && (
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-ink-600">
                  {appt.assignedToName && (
                    <span className="inline-flex items-center gap-1 font-medium text-forest-800">
                      <UserCheck className="h-3 w-3" aria-hidden="true" />
                      Assigned: {appt.assignedToName}
                    </span>
                  )}
                  {arrivedTime && (
                    <span className="inline-flex items-center gap-1 font-mono text-indigo-800">
                      <Clock className="h-3 w-3" aria-hidden="true" />
                      Arrived {arrivedTime}
                    </span>
                  )}
                  {completedTime && (
                    <span className="inline-flex items-center gap-1 font-mono text-emerald-800">
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Completed {completedTime}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="text-right text-xs">
            <p className="inline-flex items-center gap-1.5 font-mono font-semibold text-ink-900 tabular-nums">
              <Calendar className="h-3.5 w-3.5 text-forest-700" aria-hidden="true" />
              {appt.appointmentDate} at {appt.appointmentTime}
            </p>
            <p className="mt-1 font-mono text-ink-600 tabular-nums">{appt.phone}</p>
            {appt.email && <p className="text-ink-500">{appt.email}</p>}
          </div>
        </div>

        {appt.conflictNote && ACTIVE_BOOKING_SET.has(appt.status) && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
            <strong>Scheduling warning:</strong> {appt.conflictNote}
          </div>
        )}

        <div className="rounded-md bg-sage-50/70 px-4 py-3 text-xs text-ink-700 space-y-1">
          <p>
            <strong>Concern:</strong> {appt.description}
          </p>
          {appt.additionalInfo && (
            <p>
              <strong>Additional info:</strong> {appt.additionalInfo}
            </p>
          )}
          {appt.declineReason && (
            <p className="text-rose-800">
              <strong>Decline reason:</strong> {appt.declineReason}
            </p>
          )}
          {appt.staffNotes && (
            <p className="text-forest-900">
              <strong>Staff notes:</strong> {appt.staffNotes}
            </p>
          )}
        </div>

        {isEditing ? (
          <div className="border-t border-sage-100 pt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor={`ap-status-${appt.id}`}>Status</Label>
                <Select
                  id={`ap-status-${appt.id}`}
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as AppointmentStatus)}
                >
                  {ALL_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {APPOINTMENT_STATUS_LABELS[st]}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`ap-date-${appt.id}`}>Date</Label>
                <Input
                  id={`ap-date-${appt.id}`}
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`ap-time-${appt.id}`}>Time slot</Label>
                <Select
                  id={`ap-time-${appt.id}`}
                  value={editTime}
                  onChange={(e) => setEditTime(e.target.value)}
                >
                  {APPOINTMENT_TIME_SLOTS.map((slot) => {
                    const takenBy = (slotsByDate.get(editDate) ?? []).find(
                      (s) => s.id !== appt.id && s.time === slot.value,
                    );
                    return (
                      <option key={slot.value} value={slot.value}>
                        {slot.label}
                        {takenBy ? ` — Taken (${takenBy.customerName})` : ''}
                      </option>
                    );
                  })}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`ap-assign-${appt.id}`}>Assign staff / vet</Label>
                <Select
                  id={`ap-assign-${appt.id}`}
                  value={editAssigneeId}
                  onChange={(e) => setEditAssigneeId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {assignees.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.jobTitle || u.roleSlug})
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            {editConflicts.length > 0 && ACTIVE_BOOKING_SET.has(editStatus) && (
              <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Warning: {editDate} at {editTime} is already booked for {editConflicts.map((c) => c.customerName).join(', ')}. Saving will be blocked unless resolved.
                </span>
              </div>
            )}
            {editStatus === 'declined' && (
              <div className="space-y-1">
                <Label htmlFor={`ap-dec-${appt.id}`}>Decline reason (shown to customer)</Label>
                <Input
                  id={`ap-dec-${appt.id}`}
                  value={editDeclineReason}
                  onChange={(e) => setEditDeclineReason(e.target.value)}
                  placeholder="e.g. Veterinarian unavailable on this date; please choose tomorrow."
                />
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor={`ap-notes-${appt.id}`}>Internal staff notes</Label>
              <Textarea
                id={`ap-notes-${appt.id}`}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="Notes about confirmation call, visit prep, or follow-up"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={saving} onClick={() => void saveAppointmentUpdate(appt.id)}>
                {saving ? 'Saving…' : 'Save Changes'}
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setEditingApptId(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sage-100 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              {canManage && isOnline && appt.status === 'pending' && (
                <>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving}
                    onClick={() =>
                      void saveAppointmentUpdate(
                        appt.id,
                        { status: 'approved' },
                        `Appointment ${appt.bookingRef} approved.`,
                      )
                    }
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    Approve
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={() =>
                      void saveAppointmentUpdate(
                        appt.id,
                        { status: 'confirmed' },
                        `Appointment ${appt.bookingRef} confirmed.`,
                      )
                    }
                  >
                    Confirm
                  </Button>
                </>
              )}
              {canManage && isOnline && appt.status === 'approved' && (
                <Button
                  type="button"
                  size="sm"
                  disabled={saving}
                  onClick={() =>
                    void saveAppointmentUpdate(
                      appt.id,
                      { status: 'confirmed' },
                      `Appointment ${appt.bookingRef} confirmed.`,
                    )
                  }
                >
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  Confirm
                </Button>
              )}
              {canManage &&
                isOnline &&
                ['pending', 'approved', 'confirmed', 'rescheduled'].includes(appt.status) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={() => setConfirmAction({ appt, kind: 'check_in' })}
                  >
                    <LogIn className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
                    Mark Arrived
                  </Button>
                )}
              {canManage &&
                isOnline &&
                ['approved', 'confirmed', 'rescheduled', 'in_progress'].includes(appt.status) && (
                  <>
                    {onOpenPatients && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={onOpenPatients}
                      >
                        Open Patients
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={saving}
                      onClick={() => setConfirmAction({ appt, kind: 'check_out' })}
                    >
                      <LogOut className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      Complete
                    </Button>
                  </>
                )}
              {canManage &&
                isOnline &&
                ['approved', 'confirmed', 'rescheduled'].includes(appt.status) && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    className="text-orange-800 hover:bg-orange-50"
                    onClick={() => setConfirmAction({ appt, kind: 'no_show' })}
                  >
                    Missed
                  </Button>
                )}
              {canManage && isOnline && appt.status === 'pending' && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  className="text-rose-700 hover:bg-rose-50 hover:border-rose-300"
                  onClick={() => {
                    setDeclineReasonInput('');
                    setDeclineTarget({ kind: 'appointment', item: appt });
                  }}
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  Decline
                </Button>
              )}
              {canManage &&
                isOnline &&
                ['pending', 'approved', 'confirmed', 'rescheduled'].includes(appt.status) && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    className="text-red-700 hover:bg-red-50"
                    onClick={() => setConfirmAction({ appt, kind: 'cancel' })}
                  >
                    Cancel
                  </Button>
                )}
              {canManage && isOnline && (
                <Button type="button" variant="outline" size="sm" onClick={() => startEditAppointment(appt)}>
                  Manage / Reschedule
                </Button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <a
                href={`tel:${appt.phone}`}
                className="inline-flex items-center gap-1 font-medium text-forest-800 hover:underline underline-offset-4"
              >
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                Call
              </a>
              {appt.whatsappReplyUrl && (
                <a
                  href={appt.whatsappReplyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-forest-800 hover:underline underline-offset-4"
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  WhatsApp
                </a>
              )}
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-ink-900">
            Appointments & Emergency Queue
          </h1>
          <p className="mt-1 text-sm text-ink-600">
            Manage clinic & field appointments in list or calendar view, resolve conflicts, and
            triage urgent on-call requests.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <Button type="button" size="sm" onClick={() => setShowNewModal(true)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New Appointment
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </div>

      {!isOnline && (
        <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Offline mode — showing cached appointments. New walk-in bookings will queue on this device and be checked for conflicts when synced.
        </div>
      )}
      {!canManage && (
        <div className="rounded-md border border-sage-200 bg-sage-50 px-4 py-2.5 text-xs text-ink-700">
          Read-only view — your role can inspect schedules and requests without modifying them.
        </div>
      )}
      {conflictAppointments.length > 0 && (
        <div role="alert" className="flex items-start gap-2.5 rounded-md border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-700" aria-hidden="true" />
          <p>
            <strong>{conflictAppointments.length} active appointment(s) have a slot conflict.</strong>{' '}
            Please reschedule or assign alternate coverage for the highlighted bookings below.
          </p>
        </div>
      )}
      {notifications && !notifications.emailConfigured && !notifications.smsConfigured && (
        <div className="flex items-start gap-2.5 rounded-md border border-sage-200 bg-sage-50 px-4 py-3 text-xs text-ink-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-gold-700" aria-hidden="true" />
          <p>
            Automated email and SMS providers are not configured yet. Use the{' '}
            <strong>WhatsApp</strong> links below to notify customers directly.
          </p>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {feedback && (
        <div role="status" className="rounded-md border border-sage-300 bg-sage-100 px-4 py-3 text-sm text-forest-900">
          {feedback}
        </div>
      )}

      {/* Sub-tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sage-200 pb-2">
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() => setSubTab('appointments')}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'appointments' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-100'
            }`}
          >
            Appointments ({appointments.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('on_call')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'on_call' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-100'
            }`}
          >
            Emergency & On-Call Queue ({requests.length})
            {openEmergencyCount > 0 && (
              <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {openEmergencyCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('messages')}
            className={`rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
              subTab === 'messages' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-100'
            }`}
          >
            Contact Messages ({messages.length})
          </button>
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-ink-400" aria-hidden="true" />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search ref, client, animal, vet…"
            className="h-8 pl-8 text-xs"
            aria-label="Search appointments and enquiries"
          />
        </div>
      </div>

      {/* Appointments Tab */}
      {subTab === 'appointments' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setStatusFilter('all')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                  statusFilter === 'all' ? 'bg-sage-200 text-forest-900' : 'text-ink-600 hover:bg-sage-100'
                }`}
              >
                All ({appointments.length})
              </button>
              {ALL_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                    statusFilter === st ? 'bg-sage-200 text-forest-900' : 'text-ink-600 hover:bg-sage-100'
                  }`}
                >
                  {APPOINTMENT_STATUS_LABELS[st]}
                </button>
              ))}
            </div>
            <div className="inline-flex rounded-md border border-sage-200 bg-white p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                  viewMode === 'list' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
                }`}
              >
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                List
              </button>
              <button
                type="button"
                onClick={() => setViewMode('calendar')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium ${
                  viewMode === 'calendar' ? 'bg-forest-800 text-white' : 'text-ink-600 hover:bg-sage-50'
                }`}
              >
                <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                Calendar
              </button>
            </div>
          </div>

          {viewMode === 'calendar' ? (
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="lg:col-span-7 rounded-lg border border-sage-200 bg-white p-4 sm:p-5">
                <div className="flex items-center justify-between gap-2 pb-4">
                  <h2 className="font-display text-base font-bold text-ink-900">
                    {calMonth.toLocaleString('en-GB', { month: 'long', year: 'numeric' })}
                  </h2>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => {
                        const now = new Date();
                        setCalMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                        setSelectedCalDate(todayIso());
                      }}
                    >
                      Today
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 w-7 p-0"
                      aria-label="Previous month"
                      onClick={() => setCalMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 w-7 p-0"
                      aria-label="Next month"
                      onClick={() => setCalMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-ink-500 pb-2">
                  {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
                    <div key={d}>{d}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1">
                  {calendarDays.map((cell, idx) => {
                    if (!cell) return <div key={`empty-${idx}`} className="h-16 sm:h-20" />;
                    const dayItems = apptsByDate.get(cell.dateStr) ?? [];
                    const hasDayConflict = dayItems.some((x) => x.hasConflict && ACTIVE_BOOKING_SET.has(x.status));
                    const isSelected = cell.dateStr === selectedCalDate;
                    const isToday = cell.dateStr === todayIso();
                    return (
                      <button
                        key={cell.dateStr}
                        type="button"
                        onClick={() => setSelectedCalDate(cell.dateStr)}
                        className={`flex h-16 sm:h-20 flex-col items-start justify-between rounded-md border p-1.5 text-left transition-colors ${
                          isSelected
                            ? 'border-forest-800 bg-forest-800/5 ring-1 ring-forest-800'
                            : hasDayConflict
                              ? 'border-rose-300 bg-rose-50/40 hover:bg-rose-50'
                              : isToday
                                ? 'border-gold-400 bg-gold-50/40 hover:bg-gold-50'
                                : 'border-sage-100 bg-white hover:bg-sage-50'
                        }`}
                      >
                        <div className="flex w-full items-center justify-between">
                          <span className={`text-xs font-mono tabular-nums ${isToday ? 'font-bold text-forest-900' : 'text-ink-700'}`}>
                            {cell.day}
                          </span>
                          {hasDayConflict && (
                            <AlertTriangle className="h-3 w-3 text-rose-600" aria-label="Slot conflict" />
                          )}
                        </div>
                        {dayItems.length > 0 && (
                          <div className="w-full space-y-1">
                            <span className="inline-block rounded bg-forest-800 px-1 py-0.2 text-[10px] font-semibold text-white">
                              {dayItems.length}
                            </span>
                            <div className="flex flex-wrap gap-0.5">
                              {dayItems.slice(0, 5).map((item) => (
                                <span
                                  key={item.id}
                                  className={`h-1.5 w-1.5 rounded-full ${calendarDotClass(item.status)}`}
                                />
                              ))}
                            </div>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="lg:col-span-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-display text-sm font-bold text-ink-900">
                    Schedule for <span className="font-mono">{selectedCalDate}</span> ({selectedDayAppointments.length})
                  </h3>
                  {canManage && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => {
                        setNewDate(selectedCalDate);
                        setShowNewModal(true);
                      }}
                    >
                      <Plus className="h-3 w-3" />
                      Add
                    </Button>
                  )}
                </div>
                {selectedDayAppointments.length === 0 ? (
                  <div className="rounded-lg border border-sage-200 bg-white p-8 text-center text-xs text-ink-500">
                    No appointments scheduled on this date.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {selectedDayAppointments.map((a) => renderAppointmentCard(a))}
                  </div>
                )}
              </div>
            </div>
          ) : filteredAppointments.length === 0 ? (
            <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
              No appointments match the selected filter.
            </div>
          ) : (
            <div className="space-y-4">{filteredAppointments.map((appt) => renderAppointmentCard(appt))}</div>
          )}
        </div>
      )}

      {/* Dedicated Emergency & On-Call Queue Tab */}
      {subTab === 'on_call' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'emergency', 'urgent', 'soon', 'routine'] as const).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => setOnCallUrgencyFilter(u)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium capitalize ${
                    onCallUrgencyFilter === u
                      ? 'bg-sage-200 text-forest-900'
                      : 'text-ink-600 hover:bg-sage-100'
                  }`}
                >
                  {u === 'all' ? 'All Urgencies' : formatUrgencyLabel(u)}
                </button>
              ))}
            </div>
            <Select
              value={onCallStatusFilter}
              onChange={(e) => setOnCallStatusFilter(e.target.value as 'all' | ServiceRequestStatus)}
              className="h-8 w-44 text-xs"
              aria-label="Filter on-call requests by status"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="accepted">Accepted</option>
              <option value="scheduled">Scheduled</option>
              <option value="completed">Completed</option>
              <option value="declined">Declined</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>

          {filteredRequests.length === 0 ? (
            <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
              {requests.length === 0
                ? 'No on-call or product enquiry requests recorded yet.'
                : 'No requests match your filters.'}
            </div>
          ) : (
            filteredRequests.map((req) => {
              const isEditing = editingReqId === req.id;
              const statusLabel =
                SERVICE_REQUEST_STATUS_LABELS[req.status as keyof typeof SERVICE_REQUEST_STATUS_LABELS] ??
                req.status;
              const waMsg = `Hello ${req.fullName}, regarding your Hope Veterinary Services request ${req.bookingRef ?? ''}: `;
              return (
                <article
                  key={req.id}
                  className={`rounded-lg border bg-white p-5 space-y-3 ${
                    req.urgency === 'emergency' && req.status === 'pending'
                      ? 'border-rose-400 ring-1 ring-rose-100'
                      : 'border-sage-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {req.photoUrl && (
                        <a href={req.photoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                          <img
                            src={req.photoUrl}
                            alt="Submitted animal photograph"
                            className="h-16 w-16 rounded-md border border-sage-200 object-cover"
                          />
                        </a>
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          {req.bookingRef && (
                            <span className="font-mono font-bold text-forest-900 tabular-nums">
                              {req.bookingRef}
                            </span>
                          )}
                          <span
                            className={`inline-flex rounded border px-2 py-0.5 text-[10px] font-semibold ${getUrgencyBadgeClass(req.urgency)}`}
                          >
                            {req.requestKind === 'on_call'
                              ? formatUrgencyLabel(req.urgency)
                              : req.requestKind?.replace(/_/g, ' ') ?? 'Enquiry'}
                          </span>
                          <span
                            className={`inline-flex rounded border px-2 py-0.5 text-[10px] font-semibold ${statusPillClass(req.status)}`}
                          >
                            {statusLabel}
                          </span>
                        </div>
                        <h3 className="mt-1 font-display text-base font-semibold text-ink-900">
                          {req.fullName} — {req.serviceType}
                        </h3>
                        <p className="text-xs text-ink-600">
                          {req.animalName ? <strong>{req.animalName} · </strong> : null}
                          {req.animalType}
                          {req.animalCount && req.animalCount > 1 ? ` (${req.animalCount} affected)` : ''}{' '}
                          · {req.location} · Contact via{' '}
                          <span className="font-medium capitalize">{req.preferredContactMethod ?? 'phone'}</span>
                        </p>
                        {req.assignedToName && (
                          <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-forest-800">
                            <UserCheck className="h-3 w-3" aria-hidden="true" />
                            Assigned to: {req.assignedToName}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="text-right text-xs space-y-1">
                      <a
                        href={`tel:${req.phone}`}
                        className="block font-mono font-semibold text-forest-900 hover:underline tabular-nums"
                      >
                        {req.phone}
                      </a>
                      <span className="text-[11px] text-ink-500">
                        {new Date(req.createdAt).toLocaleString()}
                      </span>
                    </div>
                  </div>

                  {req.notes && (
                    <p className="rounded-md bg-sage-50/70 px-3.5 py-2.5 text-xs text-ink-800">
                      {req.notes}
                    </p>
                  )}
                  {req.declineReason && (
                    <p className="rounded-md border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-800">
                      <strong>Decline reason:</strong> {req.declineReason}
                    </p>
                  )}
                  {req.staffNotes && (
                    <p className="text-xs text-forest-900">
                      <strong>Staff notes:</strong> {req.staffNotes}
                    </p>
                  )}

                  {isEditing ? (
                    <div className="space-y-3 border-t border-sage-100 pt-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label htmlFor={`rq-st-${req.id}`}>Status</Label>
                          <Select
                            id={`rq-st-${req.id}`}
                            value={reqStatus}
                            onChange={(e) => setReqStatus(e.target.value as ServiceRequestStatus)}
                          >
                            <option value="pending">Pending</option>
                            <option value="accepted">Accepted</option>
                            <option value="scheduled">Scheduled</option>
                            <option value="completed">Completed</option>
                            <option value="declined">Declined</option>
                            <option value="cancelled">Cancelled</option>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`rq-as-${req.id}`}>Assign staff / vet</Label>
                          <Select
                            id={`rq-as-${req.id}`}
                            value={reqAssigneeId}
                            onChange={(e) => setReqAssigneeId(e.target.value)}
                          >
                            <option value="">Unassigned</option>
                            {assignees.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`rq-nt-${req.id}`}>Staff notes</Label>
                          <Input
                            id={`rq-nt-${req.id}`}
                            value={reqNotes}
                            onChange={(e) => setReqNotes(e.target.value)}
                            placeholder="Dispatch or follow-up note"
                          />
                        </div>
                      </div>
                      {reqStatus === 'declined' && (
                        <div className="space-y-1">
                          <Label htmlFor={`rq-dec-${req.id}`}>Decline reason</Label>
                          <Input
                            id={`rq-dec-${req.id}`}
                            value={reqDeclineReason}
                            onChange={(e) => setReqDeclineReason(e.target.value)}
                            placeholder="Explain why request could not be accepted"
                          />
                        </div>
                      )}
                      <div className="flex gap-2">
                        <Button type="button" size="sm" disabled={saving} onClick={() => void saveRequestUpdate(req.id)}>
                          Save
                        </Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => setEditingReqId(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sage-100 pt-3">
                      <div className="flex flex-wrap items-center gap-2">
                        {canManage && isOnline && req.status === 'pending' && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              disabled={saving}
                              onClick={() =>
                                void saveRequestUpdate(
                                  req.id,
                                  { status: 'accepted' },
                                  `On-call request ${req.bookingRef ?? req.id} accepted.`,
                                )
                              }
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              Accept
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={saving}
                              className="text-rose-700 hover:bg-rose-50"
                              onClick={() => {
                                setDeclineReasonInput('');
                                setDeclineTarget({ kind: 'request', item: req });
                              }}
                            >
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                              Decline
                            </Button>
                          </>
                        )}
                        {canManage && isOnline && ['pending', 'accepted'].includes(req.status) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={saving}
                            onClick={() =>
                              void saveRequestUpdate(
                                req.id,
                                { status: 'scheduled' },
                                `Request ${req.bookingRef ?? req.id} marked scheduled.`,
                              )
                            }
                          >
                            Schedule
                          </Button>
                        )}
                        {canManage && isOnline && ['accepted', 'scheduled'].includes(req.status) && (
                          <>
                            {onOpenFarmVisits && (
                              <Button
                                type="button"
                                size="sm"
                                onClick={onOpenFarmVisits}
                              >
                                Record Visit & Billing
                              </Button>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={saving}
                              onClick={() =>
                                void saveRequestUpdate(
                                  req.id,
                                  { status: 'completed' },
                                  `Request ${req.bookingRef ?? req.id} marked completed.`,
                                )
                              }
                            >
                              Complete
                            </Button>
                          </>
                        )}
                        {canManage && isOnline && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setEditingReqId(req.id);
                              setReqStatus(req.status);
                              setReqAssigneeId(req.assignedUserId ? String(req.assignedUserId) : '');
                              setReqNotes(req.staffNotes ?? '');
                              setReqDeclineReason(req.declineReason ?? '');
                            }}
                          >
                            Assign / Edit
                          </Button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs">
                        <a
                          href={`tel:${req.phone}`}
                          className="inline-flex items-center gap-1 font-medium text-forest-800 hover:underline underline-offset-4"
                        >
                          <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                          Call
                        </a>
                        <a
                          href={toWhatsappHref(req.phone, waMsg)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-forest-800 hover:underline underline-offset-4"
                        >
                          <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Contact Messages Tab */}
      {subTab === 'messages' && (
        <div className="space-y-4">
          {filteredMessages.length === 0 ? (
            <div className="rounded-lg border border-sage-200 bg-white p-10 text-center text-sm text-ink-500">
              {messages.length === 0 ? 'No contact form messages received yet.' : 'No messages match your search.'}
            </div>
          ) : (
            filteredMessages.map((msg) => (
              <article key={msg.id} className="rounded-lg border border-sage-200 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs">
                      <Mail className="h-3.5 w-3.5 text-forest-700" aria-hidden="true" />
                      <span className={`inline-flex rounded border px-2 py-0.5 text-[10px] font-semibold capitalize ${statusPillClass(msg.status)}`}>
                        {msg.status}
                      </span>
                      <span className="font-mono text-ink-400 tabular-nums">
                        {new Date(msg.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <h3 className="mt-1 font-display text-base font-semibold text-ink-900">{msg.subject}</h3>
                    <p className="text-xs text-ink-600">
                      {msg.fullName} · <span className="font-mono tabular-nums">{msg.phone}</span>
                      {msg.email ? ` · ${msg.email}` : ''}
                    </p>
                  </div>
                  {canManage && isOnline && (
                    <div className="flex flex-wrap gap-2">
                      {msg.status === 'new' && (
                        <Button type="button" variant="outline" size="sm" onClick={() => void updateMessageStatus(msg.id, 'read')}>
                          Mark Read
                        </Button>
                      )}
                      {msg.status !== 'replied' && (
                        <Button type="button" size="sm" onClick={() => void updateMessageStatus(msg.id, 'replied')}>
                          Mark Replied
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                <p className="whitespace-pre-line text-sm text-ink-700">{msg.message}</p>
              </article>
            ))
          )}
        </div>
      )}

      {/* New Walk-In / Phone Appointment Modal */}
      {showNewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-appt-title"
        >
          <form
            onSubmit={(e) => void handleCreateWalkIn(e)}
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-xl border border-sage-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 id="new-appt-title" className="font-display text-lg font-bold text-ink-900">
                New Walk-In / Phone Appointment
              </h2>
              <button type="button" onClick={() => setShowNewModal(false)} aria-label="Close">
                <X className="h-4 w-4 text-ink-500" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="nw-name">Customer name *</Label>
                <Input id="nw-name" required value={newCustomerName} onChange={(e) => setNewCustomerName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-phone">Phone number *</Label>
                <Input id="nw-phone" type="tel" required value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-animal">Animal name / ID *</Label>
                <Input id="nw-animal" required value={newAnimalName} onChange={(e) => setNewAnimalName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-species">Species *</Label>
                <Select id="nw-species" value={newSpecies} onChange={(e) => setNewSpecies(e.target.value)}>
                  {SPECIES_OPTIONS.map((sp) => (
                    <option key={sp} value={sp}>{sp}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-service">Service *</Label>
                <Select id="nw-service" value={newService} onChange={(e) => setNewService(e.target.value)}>
                  {SERVICE_OPTIONS.map((svc) => (
                    <option key={svc} value={svc}>{svc}</option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-location">Location *</Label>
                <Input id="nw-location" required value={newLocation} onChange={(e) => setNewLocation(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-date">Date *</Label>
                <Input id="nw-date" type="date" required value={newDate} onChange={(e) => setNewDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-time">Time slot *</Label>
                <Select id="nw-time" value={newTime} onChange={(e) => setNewTime(e.target.value)}>
                  {APPOINTMENT_TIME_SLOTS.map((slot) => {
                    const taken = (slotsByDate.get(newDate) ?? []).find((s) => s.time === slot.value);
                    return (
                      <option key={slot.value} value={slot.value}>
                        {slot.label}{taken ? ` — Taken (${taken.customerName})` : ''}
                      </option>
                    );
                  })}
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-status">Initial status</Label>
                <Select id="nw-status" value={newStatus} onChange={(e) => setNewStatus(e.target.value as AppointmentStatus)}>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="confirmed">Confirmed</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="nw-assign">Assign staff / vet</Label>
                <Select id="nw-assign" value={newAssigneeId} onChange={(e) => setNewAssigneeId(e.target.value)}>
                  <option value="">Unassigned</option>
                  {assignees.map((u) => (
                    <option key={u.id} value={u.id}>{u.name}</option>
                  ))}
                </Select>
              </div>
            </div>
            {newModalConflicts.length > 0 && (
              <div className="flex items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>
                  Conflict warning: {newDate} at {newTime} is already taken by {newModalConflicts.map((c) => c.customerName).join(', ')}.
                </span>
              </div>
            )}
            <div className="space-y-1">
              <Label htmlFor="nw-desc">Reason / Notes</Label>
              <Textarea id="nw-desc" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Presenting complaint or visit purpose…" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowNewModal(false)}>Cancel</Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving…' : isOnline ? 'Create Appointment' : 'Save Offline'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Decline Modal (Appointment or On-Call Request) */}
      {declineTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="decline-modal-title"
        >
          <form
            onSubmit={(e) => void handleConfirmDecline(e)}
            className="w-full max-w-md rounded-xl border border-sage-200 bg-white p-6 shadow-xl space-y-4"
          >
            <h2 id="decline-modal-title" className="font-display text-lg font-bold text-ink-900">
              Decline {declineTarget.kind === 'appointment' ? 'Appointment' : 'On-Call Request'}
            </h2>
            <p className="text-xs text-ink-600">
              Provide a brief reason so the customer knows why it was declined and what to do next.
            </p>
            <div className="space-y-1">
              <Label htmlFor="dec-reason">Reason (optional)</Label>
              <Textarea
                id="dec-reason"
                value={declineReasonInput}
                onChange={(e) => setDeclineReasonInput(e.target.value)}
                placeholder="e.g. Clinic fully booked at this time; please call +256 766 781 392 or pick another slot."
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setDeclineTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={saving} className="bg-rose-700 hover:bg-rose-800 text-white">
                {saving ? 'Declining…' : 'Confirm Decline'}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Inline Confirmation Dialog */}
      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="appt-confirm-title"
        >
          <div className="w-full max-w-md rounded-xl border border-sage-200 bg-white p-6 shadow-xl space-y-4">
            <h2 id="appt-confirm-title" className="font-display text-lg font-bold text-ink-900">
              {confirmAction.kind === 'check_in' && 'Mark Patient Arrived / In Progress'}
              {confirmAction.kind === 'check_out' && 'Complete Appointment'}
              {confirmAction.kind === 'no_show' && 'Record Missed Appointment'}
              {confirmAction.kind === 'cancel' && 'Cancel Appointment?'}
            </h2>
            <p className="text-xs text-ink-600 leading-relaxed">
              {confirmAction.kind === 'check_in' &&
                `Record arrival for ${confirmAction.appt.customerName} (${confirmAction.appt.animalName}) under booking ${confirmAction.appt.bookingRef}.`}
              {confirmAction.kind === 'check_out' &&
                `Mark booking ${confirmAction.appt.bookingRef} for ${confirmAction.appt.customerName} (${confirmAction.appt.animalName}) as completed.`}
              {confirmAction.kind === 'no_show' &&
                `Record ${confirmAction.appt.bookingRef} as Missed / No-show?`}
              {confirmAction.kind === 'cancel' &&
                `Cancel booking ${confirmAction.appt.bookingRef} for ${confirmAction.appt.customerName} (${confirmAction.appt.animalName}) scheduled on ${confirmAction.appt.appointmentDate} at ${confirmAction.appt.appointmentTime}?`}
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => setConfirmAction(null)}>
                Keep Unchanged
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving}
                className={
                  confirmAction.kind === 'cancel'
                    ? 'bg-red-700 hover:bg-red-800 text-white'
                    : confirmAction.kind === 'no_show'
                      ? 'bg-orange-700 hover:bg-orange-800 text-white'
                      : ''
                }
                onClick={() => void handleConfirmQuickAction()}
              >
                {saving
                  ? 'Saving…'
                  : confirmAction.kind === 'check_in'
                    ? 'Yes, Mark Arrived'
                    : confirmAction.kind === 'check_out'
                      ? 'Yes, Complete'
                      : confirmAction.kind === 'no_show'
                        ? 'Record Missed'
                        : 'Yes, Cancel Booking'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
