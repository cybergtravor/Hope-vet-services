/**
 * @fileoverview Shared lifecycle status helper for appointments and on-call veterinary requests.
 *
 * Ensures consistent, honest status labels across public booking forms, the customer portal,
 * and local offline-saved lists. In particular, an offline request is NEVER displayed as
 * "Confirmed" or "Accepted" before the server explicitly acknowledges it with that status.
 */

export type RequestSyncState = 'pending' | 'syncing' | 'synced' | 'conflict' | 'error';

export interface RequestLifecycleBadge {
  /** Short, user-facing lifecycle label matching clinic standards. */
  label:
    | 'Saved on this device'
    | 'Waiting for internet'
    | 'Submitted'
    | 'Received by clinic'
    | 'Accepted'
    | 'Declined'
    | 'Cancelled'
    | 'Missed / No-show'
    | 'Conflict — choose another time';
  /** Optional more specific server status detail (e.g., "Approved", "Confirmed", "In progress"). */
  detail?: string;
  /** Tailwind classes matching Hope Veterinary design tokens. */
  className: string;
  /** True only when the clinic server has acknowledged the record. */
  isServerAcknowledged: boolean;
}

const SERVER_STATUS_DETAILS: Record<string, string> = {
  pending: 'Awaiting clinic review',
  approved: 'Approved by clinic',
  confirmed: 'Confirmed',
  rescheduled: 'Rescheduled',
  in_progress: 'In progress',
  scheduled: 'Scheduled',
  accepted: 'Accepted by veterinarian',
  completed: 'Completed',
  cancelled: 'Cancelled',
  declined: 'Declined',
  no_show: 'Missed / No-show',
};

export function getRequestLifecycleBadge(params: {
  syncState?: RequestSyncState | null;
  isOnline?: boolean;
  serverStatus?: string | null;
  hasServerAck?: boolean;
}): RequestLifecycleBadge {
  const { syncState = 'synced', isOnline = true, serverStatus, hasServerAck = false } = params;

  if (syncState === 'conflict') {
    return {
      label: 'Conflict — choose another time',
      detail: 'Slot clash detected on server',
      className: 'bg-rose-50 text-rose-800 border-rose-200',
      isServerAcknowledged: false,
    };
  }

  if (syncState === 'syncing') {
    return {
      label: 'Submitted',
      detail: 'Sending to clinic…',
      className: 'bg-sky-50 text-sky-800 border-sky-200',
      isServerAcknowledged: false,
    };
  }

  if (syncState === 'pending' || syncState === 'error') {
    if (!isOnline) {
      return {
        label: 'Waiting for internet',
        detail: 'Saved on this device until connected',
        className: 'bg-amber-50 text-amber-800 border-amber-200',
        isServerAcknowledged: false,
      };
    }
    return {
      label: 'Saved on this device',
      detail: syncState === 'error' ? 'Will retry shortly' : 'Queued for clinic submission',
      className: 'bg-amber-50 text-amber-800 border-amber-200',
      isServerAcknowledged: false,
    };
  }

  // Only treat as acknowledged once syncState is synced (or explicitly acknowledged by server)
  const normalized = (serverStatus ?? 'pending').toLowerCase();
  const detail = SERVER_STATUS_DETAILS[normalized];

  if (!hasServerAck && !serverStatus) {
    return {
      label: 'Submitted',
      detail: 'Waiting for clinic confirmation',
      className: 'bg-sky-50 text-sky-800 border-sky-200',
      isServerAcknowledged: false,
    };
  }

  if (normalized === 'declined') {
    return {
      label: 'Declined',
      detail: detail ?? 'Declined',
      className: 'bg-rose-50 text-rose-800 border-rose-200',
      isServerAcknowledged: true,
    };
  }

  if (normalized === 'cancelled') {
    return {
      label: 'Cancelled',
      detail: detail ?? 'Cancelled',
      className: 'bg-ink-100 text-ink-600 border-ink-200',
      isServerAcknowledged: true,
    };
  }

  if (normalized === 'no_show') {
    return {
      label: 'Missed / No-show',
      detail: detail ?? 'Missed / No-show',
      className: 'bg-orange-50 text-orange-800 border-orange-200',
      isServerAcknowledged: true,
    };
  }

  if (
    normalized === 'approved' ||
    normalized === 'confirmed' ||
    normalized === 'accepted' ||
    normalized === 'scheduled' ||
    normalized === 'rescheduled' ||
    normalized === 'in_progress' ||
    normalized === 'completed'
  ) {
    const tone =
      normalized === 'completed'
        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
        : normalized === 'in_progress'
          ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
          : normalized === 'rescheduled'
            ? 'bg-violet-50 text-violet-800 border-violet-200'
            : 'bg-emerald-50 text-emerald-800 border-emerald-200';
    return {
      label: 'Accepted',
      detail,
      className: tone,
      isServerAcknowledged: true,
    };
  }

  return {
    label: 'Received by clinic',
    detail: detail ?? 'Pending review',
    className: 'bg-sky-50 text-sky-800 border-sky-200',
    isServerAcknowledged: true,
  };
}

export function getUrgencyBadgeClass(urgency?: string | null): string {
  switch (urgency) {
    case 'emergency':
      return 'bg-rose-600 text-white border-rose-700';
    case 'urgent':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'soon':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    default:
      return 'bg-sage-50 text-forest-800 border-sage-200';
  }
}

export function formatUrgencyLabel(urgency?: string | null): string {
  switch (urgency) {
    case 'emergency':
      return 'Emergency';
    case 'urgent':
      return 'Urgent';
    case 'soon':
      return 'Soon (24–48h)';
    default:
      return 'Routine';
  }
}
