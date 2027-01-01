/**
 * @fileoverview Client-side Firebase Authentication helpers and authenticated fetch wrapper.
 *
 * This application uses **Firebase Authentication** (not Supabase Auth) for user identity.
 * Public Web configuration is loaded from `firebase-applet-config.json` (which contains
 * safe client-side identifiers, never server secrets). Role-based permissions are NOT
 * trusted from the client; they are resolved on the backend in PostgreSQL via `/api/auth/me`.
 */
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { reportReachable, reportUnreachable } from './connectivity.ts';
import { getDeviceId } from './offline-db.ts';

// Guard against duplicate initialization during module re-evaluation.
const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

/** Shared Firebase Auth client instance. */
export const auth = getAuth(app);

// Opt-in for local development and automated tests only. Never set this variable in production.
const authEmulatorUrl = import.meta.env['VITE_FIREBASE_AUTH_EMULATOR_URL'] as string | undefined;
if (authEmulatorUrl && !auth.emulatorConfig) {
  connectAuthEmulator(auth, authEmulatorUrl, { disableWarnings: true });
}

/** Google OAuth provider used for popup-based sign-in. */
export const googleAuthProvider = new GoogleAuthProvider();

/** Opens the Google Sign-In popup flow. */
export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

/** Signs an existing user in with email and password. */
export const signInWithEmail = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email, password);

/**
 * Registers a new Firebase email/password account and sets the user's display name
 * so the backend can populate `users.full_name` on the first `/api/auth/me` call.
 */
export const registerWithEmail = async (email: string, password: string, fullName: string) => {
  const cred = await createUserWithEmailAndPassword(auth, email, password);
  if (fullName.trim()) {
    await updateProfile(cred.user, { displayName: fullName.trim() });
  }
  return cred;
};

/** Sends a Firebase password reset email to the given address. */
export const requestPasswordReset = (email: string) => sendPasswordResetEmail(auth, email);

/** Emails the signed-in user a link that proves the address is theirs. */
export const requestEmailVerification = async () => {
  if (auth.currentUser) await sendEmailVerification(auth.currentUser);
};

/** Signs the current user out of Firebase Auth on this browser. */
export const logOut = () => signOut(auth);

/**
 * Wrapper around `fetch()` for protected `/api/*` endpoints.
 *
 * Automatically:
 * 1. Waits for Firebase Auth to restore any persisted session on page load.
 * 2. Attaches a fresh short-lived Firebase ID token in `Authorization: Bearer <token>`.
 * 3. Attaches the persistent device identifier in `X-Device-Id` so the backend can
 *    track sessions, enforce blocked-device rules, and support remote session revocation.
 * 4. Sets `Content-Type: application/json` when sending a string body without a header.
 *
 * @throws {Error} When no authenticated user is signed in.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('X-Device-Id', getDeviceId());
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  try {
    const res = await fetch(input, { ...init, headers });
    reportReachable();
    return res;
  } catch (error) {
    if (!init.signal?.aborted) reportUnreachable();
    throw error;
  }
}
