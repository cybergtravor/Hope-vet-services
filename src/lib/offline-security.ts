/**
 * @fileoverview Local device security helpers for offline portal protection.
 *
 * Implements:
 * - Optional 4–8 digit Quick-Unlock PIN hashed with Web Crypto PBKDF2-SHA256 (100,000 iterations)
 *   and a random 16-byte salt. The plaintext PIN is never stored on disk.
 * - Constant-time hash comparison to avoid timing side-channels.
 * - Configurable inactivity auto-lock timeout (1–240 minutes, default 15 minutes).
 * - Offline session expiry window (default 12 hours since last online verification).
 */
import { getOfflineMeta, setOfflineMeta } from './offline-db.ts';

const PIN_HASH_KEY = 'security_pin_hash_v1';
const PIN_SALT_KEY = 'security_pin_salt_v1';
const AUTO_LOCK_MIN_KEY = 'security_auto_lock_minutes';
const SESSION_EXPIRY_KEY = 'security_session_expires_at';
const LAST_ACTIVITY_KEY = 'security_last_activity_at';
const LOCKED_STATE_KEY = 'security_is_locked';

export const DEFAULT_AUTO_LOCK_MINUTES = 15;
export const DEFAULT_SESSION_LIFETIME_HOURS = 12;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/** Derives a 256-bit PBKDF2-SHA256 hex digest for a numeric PIN and salt. */
async function derivePinHash(pin: string, salt: Uint8Array): Promise<string> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );
  return toHex(new Uint8Array(derived));
}

/** Validates (4–8 digits), salts, hashes, and persists a device-local Quick-Unlock PIN. */
export async function setOfflineUnlockPin(pin: string): Promise<void> {
  const trimmed = pin.trim();
  if (!/^\d{4,8}$/.test(trimmed)) {
    throw new Error('Quick-unlock PIN must be 4 to 8 digits.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(trimmed, salt);
  await setOfflineMeta(PIN_SALT_KEY, toHex(salt));
  await setOfflineMeta(PIN_HASH_KEY, hash);
}

export async function hasOfflineUnlockPin(): Promise<boolean> {
  const hash = await getOfflineMeta(PIN_HASH_KEY);
  const salt = await getOfflineMeta(PIN_SALT_KEY);
  return Boolean(hash && salt);
}

export async function clearOfflineUnlockPin(): Promise<void> {
  await setOfflineMeta(PIN_HASH_KEY, '');
  await setOfflineMeta(PIN_SALT_KEY, '');
}

/** Verifies a user-entered PIN against the stored PBKDF2 digest using constant-time XOR comparison. */
export async function verifyOfflineUnlockPin(pin: string): Promise<boolean> {
  const expectedHash = await getOfflineMeta(PIN_HASH_KEY);
  const saltHex = await getOfflineMeta(PIN_SALT_KEY);
  if (!expectedHash || !saltHex) return false;
  const actualHash = await derivePinHash(pin.trim(), fromHex(saltHex));
  // Constant-time comparison
  if (actualHash.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHash.length; i += 1) {
    diff |= actualHash.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}

export async function getAutoLockMinutes(): Promise<number> {
  const val = await getOfflineMeta(AUTO_LOCK_MIN_KEY);
  const parsed = Number(val);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 240) {
    return DEFAULT_AUTO_LOCK_MINUTES;
  }
  return Math.round(parsed);
}

export async function setAutoLockMinutes(minutes: number): Promise<void> {
  const clamped = Math.min(240, Math.max(1, Math.round(minutes)));
  await setOfflineMeta(AUTO_LOCK_MIN_KEY, String(clamped));
}

export async function extendOfflineSessionExpiry(hours = DEFAULT_SESSION_LIFETIME_HOURS): Promise<string> {
  const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  await setOfflineMeta(SESSION_EXPIRY_KEY, expiresAt);
  return expiresAt;
}

export async function getOfflineSessionExpiry(): Promise<string | null> {
  return getOfflineMeta(SESSION_EXPIRY_KEY);
}

export async function isOfflineSessionExpired(): Promise<boolean> {
  const exp = await getOfflineMeta(SESSION_EXPIRY_KEY);
  if (!exp) return false;
  return Date.now() > new Date(exp).getTime();
}

export async function recordActivityTimestamp(): Promise<void> {
  await setOfflineMeta(LAST_ACTIVITY_KEY, new Date().toISOString());
}

export async function getLastActivityTimestamp(): Promise<string | null> {
  return getOfflineMeta(LAST_ACTIVITY_KEY);
}

export async function setAppLockedState(locked: boolean): Promise<void> {
  await setOfflineMeta(LOCKED_STATE_KEY, locked ? '1' : '0');
}

export async function getAppLockedState(): Promise<boolean> {
  const v = await getOfflineMeta(LOCKED_STATE_KEY);
  return v === '1';
}
