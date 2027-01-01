/**
 * @fileoverview React Authentication & Authorization context.
 *
 * Bridges Firebase Authentication (`onAuthStateChanged`) with the backend PostgreSQL
 * profile (`GET /api/auth/me`) and offline IndexedDB fallback (`authorizedUsers` table).
 * Also manages:
 * - Remote session revocation (`hvs-session-revoked` window event).
 * - Automatic inactivity portal locking (`SessionLockOverlay`).
 * - Offline session expiry enforcement.
 * - Frontend RBAC helpers (`isStaff`, `hasPermission`). Note: UI checks are for UX only;
 *   all security is enforced server-side by Express middleware.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  authFetch,
  logOut,
  registerWithEmail,
  requestEmailVerification,
  requestPasswordReset,
  signInWithEmail,
  signInWithGoogle,
} from '@/src/lib/firebase.ts';
import {
  clearSensitiveOfflineCache,
  getDeviceId,
  offlineDb,
} from '@/src/lib/offline-db.ts';
import {
  extendOfflineSessionExpiry,
  getAppLockedState,
  getAutoLockMinutes,
  getLastActivityTimestamp,
  isOfflineSessionExpired,
  recordActivityTimestamp,
  setAppLockedState,
} from '@/src/lib/offline-security.ts';
import { isOnlineNow } from '@/src/lib/connectivity.ts';
import { authErrorMessage } from '@/src/lib/auth-errors.ts';
import type { AppRole } from '@/src/types/domain.ts';

export interface AppUserProfile {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  phone: string;
  role: AppRole;
  roleSlug?: string;
  roleName?: string;
  jobTitle?: string;
  isStaff?: boolean;
  permissions?: string[];
  isActive: boolean;
  deviceId?: string;
}

interface AuthContextValue {
  firebaseUser: User | null;
  profile: AppUserProfile | null;
  loading: boolean;
  error: string | null;
  isLocked: boolean;
  sessionExpired: boolean;
  lockNow: () => Promise<void>;
  unlockNow: () => Promise<void>;
  signIn: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (email: string, password: string, fullName: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  /** True when a staff member must confirm their email address before staff access opens. */
  needsEmailVerification: boolean;
  sendVerificationEmail: () => Promise<void>;
  signOutUser: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  isStaff: boolean;
  hasPermission: (permission: string | string[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const LEGACY_STAFF_ROLES: AppRole[] = [
  'admin',
  'veterinarian',
  'pharmacist',
  'receptionist',
  'field_officer',
];

/** Provides auth state, sign-in/out actions, lock controls, and permission helpers to the app tree. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<AppUserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  const lockNow = useCallback(async () => {
    setIsLocked(true);
    await setAppLockedState(true);
  }, []);

  const unlockNow = useCallback(async () => {
    const expired = await isOfflineSessionExpired();
    if (expired && !isOnlineNow()) {
      setSessionExpired(true);
      setIsLocked(true);
      return;
    }
    setIsLocked(false);
    setSessionExpired(false);
    await setAppLockedState(false);
    await recordActivityTimestamp();
  }, []);

  const loadProfile = useCallback(async (user: User | null, freshHandshake = false) => {
    if (!user) {
      setProfile(null);
      setError(null);
      setIsLocked(false);
      setSessionExpired(false);
      return;
    }
    let serverAnswered = false;
    try {
      setError(null);
      setNeedsEmailVerification(false);
      const res = await authFetch('/api/auth/me', {
        headers: freshHandshake ? { 'X-Session-Fresh': '1' } : undefined,
      });
      serverAnswered = res.status < 500;
      if (res.status === 401) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        if (data.code === 'SESSION_REVOKED') {
          await clearSensitiveOfflineCache({ preservePendingQueue: true, uid: user.uid });
          await logOut();
          setProfile(null);
          setError(data.error ?? 'Session was remotely revoked. Please sign in again.');
          return;
        }
        throw new Error(data.error ?? 'Session expired. Please sign in again.');
      }
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
        if (data.code === 'EMAIL_UNVERIFIED') setNeedsEmailVerification(true);
        throw new Error(data.error ?? 'Failed to load account profile.');
      }
      const data = (await res.json()) as { user: AppUserProfile };
      const sessionExpiresAt = await extendOfflineSessionExpiry();
      await recordActivityTimestamp();
      setSessionExpired(false);
      setProfile(data.user);
      try {
        await offlineDb.authorizedUsers.put({
          uid: user.uid,
          id: data.user.id,
          email: data.user.email,
          fullName: data.user.fullName,
          phone: data.user.phone,
          role: data.user.role,
          roleSlug: data.user.roleSlug ?? data.user.role,
          roleName: data.user.roleName ?? data.user.role,
          jobTitle: data.user.jobTitle ?? '',
          isStaff: Boolean(data.user.isStaff),
          permissions: data.user.permissions ?? [],
          isActive: data.user.isActive,
          deviceId: data.user.deviceId ?? getDeviceId(),
          sessionExpiresAt,
          cachedAt: new Date().toISOString(),
        });
        await offlineDb.dashboardCache.put({
          key: `profile:${user.uid}`,
          payload: data.user,
          cachedAt: new Date().toISOString(),
        });
      } catch {
        // Non-critical cache write
      }
    } catch (err) {
      // Offline fallback: restore last verified authorized profile for this exact Firebase UID
      if (!serverAnswered) {
        try {
          const authRecord = await offlineDb.authorizedUsers.get(user.uid);
          if (authRecord && !authRecord.isActive) {
            setProfile(null);
            setError('Your account has been deactivated. Contact the administrator.');
            return;
          }
          if (authRecord && authRecord.isActive) {
            const expired = Date.now() > new Date(authRecord.sessionExpiresAt).getTime();
            const wasLocked = await getAppLockedState();
            setProfile({
              id: authRecord.id,
              uid: authRecord.uid,
              email: authRecord.email,
              fullName: authRecord.fullName,
              phone: authRecord.phone,
              role: authRecord.role as AppRole,
              roleSlug: authRecord.roleSlug,
              roleName: authRecord.roleName,
              jobTitle: authRecord.jobTitle,
              isStaff: authRecord.isStaff,
              permissions: authRecord.permissions,
              isActive: authRecord.isActive,
              deviceId: authRecord.deviceId,
            });
            setSessionExpired(expired);
            setIsLocked(expired || wasLocked);
            return;
          }
          const cached = await offlineDb.dashboardCache.get(`profile:${user.uid}`);
          if (cached?.payload) {
            const fallbackProfile = cached.payload as AppUserProfile;
            if (!fallbackProfile.isActive) {
              setProfile(null);
              setError('Your account has been deactivated. Contact the administrator.');
              return;
            }
            const expired = await isOfflineSessionExpired();
            const wasLocked = await getAppLockedState();
            setProfile(fallbackProfile);
            setSessionExpired(expired);
            setIsLocked(expired || wasLocked);
            return;
          }
        } catch {
          // Continue to surface error
        }
      }
      setError(
        serverAnswered
          ? authErrorMessage(err, 'Unable to verify account.')
          : 'The clinic server cannot be reached. Check your internet connection and try again.',
      );
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      void loadProfile(user, false).finally(() => setLoading(false));
    });
    return () => unsubscribe();
  }, [loadProfile]);

  // Listen for remote session revocation events fired during API/sync calls
  useEffect(() => {
    const onRevoked = (ev: Event) => {
      const msg = (ev as CustomEvent<string>).detail;
      const uid = auth.currentUser?.uid;
      void clearSensitiveOfflineCache({ preservePendingQueue: true, uid })
        .then(() => logOut())
        .then(() => {
          setProfile(null);
          setIsLocked(false);
          setError(msg || 'Your session on this device was remotely revoked. Please sign in again.');
        });
    };
    window.addEventListener('hvs-session-revoked', onRevoked);
    return () => window.removeEventListener('hvs-session-revoked', onRevoked);
  }, []);

  // Automatic inactivity lock & session expiry monitor for signed-in staff users
  useEffect(() => {
    if (!firebaseUser || !profile) return;

    let lastWrite = 0;
    const bumpActivity = () => {
      if (isLocked) return;
      const now = Date.now();
      if (now - lastWrite > 30_000) {
        lastWrite = now;
        void recordActivityTimestamp();
      }
    };

    window.addEventListener('pointerdown', bumpActivity, { passive: true });
    window.addEventListener('keydown', bumpActivity, { passive: true });

    const interval = window.setInterval(async () => {
      const expired = await isOfflineSessionExpired();
      if (expired) {
        setSessionExpired(true);
        await lockNow();
        return;
      }
      const timeoutMin = await getAutoLockMinutes();
      const lastAct = await getLastActivityTimestamp();
      if (lastAct && Date.now() - new Date(lastAct).getTime() > timeoutMin * 60_000) {
        await lockNow();
      }
    }, 30_000);

    return () => {
      window.removeEventListener('pointerdown', bumpActivity);
      window.removeEventListener('keydown', bumpActivity);
      window.clearInterval(interval);
    };
  }, [firebaseUser, profile, isLocked, lockNow]);

  const signIn = async () => {
    setError(null);
    try {
      const cred = await signInWithGoogle();
      await loadProfile(cred.user, true);
    } catch (err) {
      const message = authErrorMessage(err, 'Sign-in could not be completed.');
      setError(message);
      throw new Error(message);
    }
  };

  const signInEmail = async (email: string, password: string) => {
    setError(null);
    try {
      const cred = await signInWithEmail(email, password);
      await loadProfile(cred.user, true);
    } catch (err) {
      const message = authErrorMessage(err, 'Sign-in could not be completed.');
      setError(message);
      throw new Error(message);
    }
  };

  const registerEmail = async (email: string, password: string, fullName: string) => {
    setError(null);
    try {
      const cred = await registerWithEmail(email, password, fullName);
      await loadProfile(cred.user, true);
    } catch (err) {
      const message = authErrorMessage(err, 'The account could not be created.');
      setError(message);
      throw new Error(message);
    }
  };

  const sendPasswordReset = async (email: string) => {
    setError(null);
    try {
      await requestPasswordReset(email);
    } catch (err) {
      throw new Error(authErrorMessage(err, 'The reset email could not be sent.'));
    }
  };

  const sendVerificationEmail = async () => {
    try {
      await requestEmailVerification();
    } catch (err) {
      throw new Error(authErrorMessage(err, 'The confirmation email could not be sent.'));
    }
  };

  const signOutUser = async () => {
    const uid = auth.currentUser?.uid;
    try {
      if (auth.currentUser && isOnlineNow()) {
        await authFetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
      }
      await clearSensitiveOfflineCache({ preservePendingQueue: true, uid });
      await setAppLockedState(false);
    } finally {
      await logOut();
      setProfile(null);
      setIsLocked(false);
      setSessionExpired(false);
    }
  };

  const refreshProfile = async () => {
    // Read the live session: straight after sign-up this component has not re-rendered yet.
    // A confirmed email shows up only in a newly issued token.
    if (needsEmailVerification) await auth.currentUser?.getIdToken(true);
    await loadProfile(auth.currentUser, false);
  };

  const isStaff = profile
    ? profile.isStaff !== undefined
      ? profile.isStaff
      : LEGACY_STAFF_ROLES.includes(profile.role)
    : false;

  const hasPermission = (permission: string | string[]): boolean => {
    if (!profile) return false;
    if (profile.roleSlug === 'admin' || profile.role === 'admin') return true;
    const perms = profile.permissions ?? [];
    const list = Array.isArray(permission) ? permission : [permission];
    return list.some((p) => perms.includes(p));
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        error,
        isLocked,
        sessionExpired,
        lockNow,
        unlockNow,
        signIn,
        signInEmail,
        registerEmail,
        sendPasswordReset,
        needsEmailVerification,
        sendVerificationEmail,
        signOutUser,
        refreshProfile,
        isStaff,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

/** Hook for accessing the active authentication session and RBAC helper functions. */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
