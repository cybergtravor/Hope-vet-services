/**
 * @fileoverview Shared frontend utility helpers for class names, currency formatting,
 * and idempotent offline mutation IDs.
 */
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

/**
 * Merges conditional Tailwind CSS class names and resolves conflicting utility classes
 * (e.g., `px-4` overridden by `px-2`).
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Formats a numeric or string monetary value in Ugandan Shillings (UGX) with no decimals.
 * Invalid values safely fall back to `'UGX 0'` instead of displaying `NaN`.
 */
export function formatUgx(amount: number | string): string {
  const num = typeof amount === 'string' ? Number(amount) : amount;
  if (Number.isNaN(num)) return 'UGX 0';
  return new Intl.NumberFormat('en-UG', {
    style: 'currency',
    currency: 'UGX',
    maximumFractionDigits: 0,
  }).format(num);
}

/**
 * Generates a unique client mutation identifier (`clientMutationId`) used by the
 * offline-first sync engine to guarantee idempotency and prevent duplicate records
 * when queued transactions are retried or replayed.
 *
 * Uses `crypto.randomUUID()` when available, with a timestamp + random fallback for
 * older WebViews or non-secure test contexts.
 */
export function createMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `mut-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
