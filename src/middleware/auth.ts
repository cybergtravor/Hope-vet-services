/**
 * @fileoverview Express authentication, device tracking, session revocation, and
 * RBAC authorization middleware.
 *
 * Security invariants (do not bypass):
 * - Every protected `/api/*` route MUST verify a real Firebase ID token via `requireAuth`.
 * - Deactivated accounts (`users.is_active = false`) and blocked devices
 *   (`user_devices.is_blocked = true`) are rejected with HTTP 403.
 * - Remotely revoked sessions return HTTP 401 with `code: 'SESSION_REVOKED'` so the
 *   frontend clears cached clinical data (while preserving unsynced offline queues).
 */
import type { Request, Response, NextFunction } from 'express';
import { and, eq } from 'drizzle-orm';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { userDevices, userSessions } from '../db/schema.ts';
import { getOrCreateUser, resolveRolePermissions, type AppRole } from '../db/users.ts';

/** Resolved PostgreSQL user profile and RBAC permissions attached to `req.appUser`. */
export interface AuthUserRecord {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  role: AppRole;
  roleSlug: string;
  roleName: string;
  jobTitle: string;
  isStaff: boolean;
  permissions: string[];
  isActive: boolean;
  deviceId: string;
}

/** Express Request extended with the verified Firebase token and PostgreSQL user record. */
export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  appUser?: AuthUserRecord;
}

/** Parses a raw User-Agent header into friendly platform/browser labels for the device list. */
function summarizeUserAgent(ua: string): { platform: string; browser: string; label: string } {
  const platform = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iOS/i.test(ua)
      ? 'iOS'
      : /Mac/i.test(ua)
        ? 'macOS'
        : /Windows/i.test(ua)
          ? 'Windows'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Web';
  const browser = /Edg/i.test(ua)
    ? 'Edge'
    : /Chrome/i.test(ua)
      ? 'Chrome'
      : /Firefox/i.test(ua)
        ? 'Firefox'
        : /Safari/i.test(ua)
          ? 'Safari'
          : 'Browser';
  return { platform, browser, label: `${browser} on ${platform}` };
}

/**
 * Authenticates incoming requests via `Authorization: Bearer <Firebase ID token>`.
 *
 * Steps:
 * 1. Extract and cryptographically verify the Firebase ID token using `adminAuth`.
 * 2. Upsert/load the PostgreSQL `users` record and reject deactivated accounts.
 * 3. Enforce blocked-device checks and update `user_devices` / `user_sessions`
 *    (throttled to one write per minute to minimize database load).
 * 4. Reject remotely revoked sessions unless the client is performing a fresh login
 *    handshake (`GET /api/auth/me` with `X-Session-Fresh: 1`) or logging out.
 * 5. Resolve live permissions from `rbac_roles` and attach `req.appUser`.
 */
export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    const appUser = await getOrCreateUser(
      decoded.uid,
      decoded.email ?? '',
      typeof decoded.name === 'string' ? decoded.name : undefined,
      Boolean(decoded.email_verified),
    );
    if (!appUser.isActive) {
      res.status(403).json({
        error: 'Your account has been deactivated. Contact the administrator.',
      });
      return;
    }

    const rawDeviceId = req.headers['x-device-id'];
    const deviceId =
      typeof rawDeviceId === 'string' && rawDeviceId.trim().length > 0
        ? rawDeviceId.trim().slice(0, 80)
        : 'web-client';
    const ua = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 300) : '';
    const ip =
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0]?.trim()
        : req.ip) ?? '';
    const deviceInfo = summarizeUserAgent(ua);

    // Check blocked device & track active device/session (best-effort without breaking requests on transient error)
    try {
      const existingDevice = await db
        .select()
        .from(userDevices)
        .where(and(eq(userDevices.userId, appUser.id), eq(userDevices.deviceId, deviceId)))
        .limit(1);

      if (existingDevice.length > 0 && existingDevice[0].isBlocked) {
        res.status(403).json({ error: 'This device has been blocked by an administrator.' });
        return;
      }

      if (existingDevice.length > 0) {
        // Keep lastSeenAt reasonably fresh without writing on every API call
        const ageMs = Date.now() - new Date(existingDevice[0].lastSeenAt).getTime();
        if (ageMs > 60_000) {
          await db
            .update(userDevices)
            .set({ lastSeenAt: new Date() })
            .where(eq(userDevices.id, existingDevice[0].id));
        }
      } else {
        await db
          .insert(userDevices)
          .values({
            userId: appUser.id,
            deviceId,
            deviceLabel: deviceInfo.label,
            platform: deviceInfo.platform,
            browser: deviceInfo.browser,
            lastSeenAt: new Date(),
          })
          .onConflictDoNothing();
      }

      const activeSessions = await db
        .select()
        .from(userSessions)
        .where(
          and(
            eq(userSessions.userId, appUser.id),
            eq(userSessions.deviceId, deviceId),
            eq(userSessions.isRevoked, false),
          ),
        )
        .limit(1);

      if (activeSessions.length === 0) {
        const cleanPath = (req.originalUrl || req.path || '').split('?')[0];
        const isAuthMe = cleanPath === '/api/auth/me' || req.path === '/auth/me';
        const isAuthLogout = cleanPath === '/api/auth/logout' || req.path === '/auth/logout';
        const isSessionPing = cleanPath === '/api/auth/session/ping' || req.path === '/auth/session/ping';
        const isFreshHandshake = isAuthMe && req.headers['x-session-fresh'] === '1';

        if (!isFreshHandshake) {
          const revokedSessions = await db
            .select({ id: userSessions.id })
            .from(userSessions)
            .where(
              and(
                eq(userSessions.userId, appUser.id),
                eq(userSessions.deviceId, deviceId),
                eq(userSessions.isRevoked, true),
              ),
            )
            .limit(1);

          if (revokedSessions.length > 0 && !isAuthLogout) {
            res.status(401).json({
              error: 'Your session on this device was remotely revoked. Please sign in again.',
              code: 'SESSION_REVOKED',
            });
            return;
          }
        }

        if (isAuthMe || isSessionPing) {
          await db.insert(userSessions).values({
            userId: appUser.id,
            deviceId,
            deviceLabel: deviceInfo.label,
            userAgent: ua,
            ipAddress: ip.slice(0, 80),
            isRevoked: false,
            lastSeenAt: new Date(),
          });
        }
      } else {
        const ageMs = Date.now() - new Date(activeSessions[0].lastSeenAt).getTime();
        if (ageMs > 60_000) {
          await db
            .update(userSessions)
            .set({ lastSeenAt: new Date(), ipAddress: ip.slice(0, 80) })
            .where(eq(userSessions.id, activeSessions[0].id));
        }
      }
    } catch (trackErr) {
      console.error('Device/session tracking skipped:', trackErr);
    }

    const roleRecord = await resolveRolePermissions(appUser.roleSlug, appUser.role);
    const permissions = Array.isArray(roleRecord?.permissions) ? roleRecord.permissions : [];

    req.appUser = {
      id: appUser.id,
      uid: appUser.uid,
      email: appUser.email,
      fullName: appUser.fullName,
      phone: appUser.phone,
      role: appUser.role,
      roleSlug: roleRecord?.slug ?? appUser.roleSlug ?? appUser.role,
      roleName: roleRecord?.name ?? appUser.role,
      jobTitle: appUser.jobTitle ?? '',
      isStaff: roleRecord ? roleRecord.isStaff : appUser.role !== 'customer',
      permissions,
      isActive: appUser.isActive,
      deviceId,
    };
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid token' });
  }
};

/**
 * Restricts a route to specific legacy `AppRole` enum values.
 * The `'admin'` `roleSlug` is always permitted. Prefer `requirePermission()` for new routes.
 */
export const requireRole = (allowedRoles: AppRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.appUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (
      req.appUser.roleSlug === 'admin' ||
      allowedRoles.includes(req.appUser.role)
    ) {
      next();
      return;
    }
    res.status(403).json({ error: 'Forbidden: Insufficient role permissions' });
  };
};

/**
 * Restricts a route to users whose active `rbac_roles` record grants at least one of
 * the specified permission keys. The `'admin'` `roleSlug` is always permitted.
 */
export const requirePermission = (permission: string | string[]) => {
  const required = Array.isArray(permission) ? permission : [permission];
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.appUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (req.appUser.roleSlug === 'admin') {
      next();
      return;
    }
    const allowed = required.some((perm) => req.appUser!.permissions.includes(perm));
    if (!allowed) {
      res.status(403).json({ error: 'Forbidden: You do not have permission for this action.' });
      return;
    }
    next();
  };
};
