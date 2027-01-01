/**
 * Calendar-date helpers for the clinic's own time zone.
 *
 * Uganda is UTC+3, so `toISOString().slice(0, 10)` returns yesterday's date between
 * midnight and 03:00. Sales, appointments and reports must use these helpers instead.
 * Safe to import from both server and browser code.
 */
export const CLINIC_TIME_ZONE = 'Africa/Kampala';

const isoDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: CLINIC_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Converts an instant to the clinic's calendar date as `YYYY-MM-DD`. */
export function toClinicDate(instant: Date | string | number): string {
  return isoDateFormat.format(new Date(instant));
}

/** Today's date at the clinic as `YYYY-MM-DD`. */
export function clinicToday(): string {
  return toClinicDate(Date.now());
}

/** Adds whole days to a `YYYY-MM-DD` date. */
export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** True when the value is a real calendar date written as `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
