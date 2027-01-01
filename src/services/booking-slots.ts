/**
 * @fileoverview Shared rules for appointment slots.
 *
 * Every path that books or moves an appointment (public form, customer portal, reception
 * desk, offline sync) checks the slot through here. The transaction-scoped advisory lock
 * makes two simultaneous requests for one slot queue up, so the second one sees the
 * first booking instead of both passing the check.
 */
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import type { db } from '../db/index.ts';
import { appointments } from '../db/schema.ts';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const ACTIVE_BOOKING_STATUSES = [
  'pending',
  'approved',
  'confirmed',
  'rescheduled',
  'in_progress',
] as const;

/** Locks a slot for this transaction and returns the booking already holding it, if any. */
export async function claimSlot(
  tx: Tx,
  slot: { date: string; time: string; ignoreAppointmentId?: number },
): Promise<{ id: number; bookingRef: string } | null> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('appointment-slot'), hashtext(${`${slot.date} ${slot.time}`}))`,
  );
  const [holder] = await tx
    .select({ id: appointments.id, bookingRef: appointments.bookingRef })
    .from(appointments)
    .where(
      and(
        eq(appointments.appointmentDate, slot.date),
        eq(appointments.appointmentTime, slot.time),
        inArray(appointments.status, [...ACTIVE_BOOKING_STATUSES]),
        slot.ignoreAppointmentId ? ne(appointments.id, slot.ignoreAppointmentId) : undefined,
      ),
    )
    .limit(1);
  return holder ?? null;
}
