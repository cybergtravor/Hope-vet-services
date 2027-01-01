/**
 * @fileoverview Turns Firebase sign-in failures into messages people can act on.
 */
const MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'The email or password is not correct. Check both and try again.',
  'auth/wrong-password': 'The email or password is not correct. Check both and try again.',
  'auth/user-not-found': 'The email or password is not correct. Check both and try again.',
  'auth/invalid-email': 'Enter a complete email address, such as name@example.com.',
  'auth/email-already-in-use': 'An account already uses this email. Sign in instead, or reset the password.',
  'auth/weak-password': 'Choose a longer password, at least 8 characters.',
  'auth/too-many-requests': 'Too many attempts. Wait a few minutes, or reset your password.',
  'auth/user-disabled': 'This account has been disabled. Contact the clinic.',
  'auth/network-request-failed': 'No internet connection. Connect and try again.',
  'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site and try again.',
  'auth/popup-closed-by-user': 'Google sign-in was closed before it finished.',
  'auth/cancelled-popup-request': 'Google sign-in was closed before it finished.',
  'auth/operation-not-allowed': 'This sign-in method is not switched on yet. Contact the clinic.',
  'auth/unauthorized-domain': 'Google sign-in is not set up for this web address yet. Contact the clinic.',
};

export function authErrorMessage(error: unknown, fallback: string): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && code.startsWith('auth/')) return MESSAGES[code] ?? fallback;
  return error instanceof Error && error.message ? error.message : fallback;
}
