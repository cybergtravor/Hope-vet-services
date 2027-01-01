/**
 * @fileoverview Whether the clinic server can actually be reached.
 *
 * `navigator.onLine` only says the device has a network. On a phone with Wi-Fi but no data,
 * or during a server outage, it stays true, and the app would offer online actions that
 * fail. Requests report their result here; after a failure the server is checked until it
 * answers, and the rest of the app treats that time as offline.
 */
const RECHECK_MS = 15_000;

let serverReachable = true;
let recheckTimer: number | undefined;
const listeners = new Set<() => void>();

function setReachable(next: boolean) {
  if (next === serverReachable) return;
  serverReachable = next;
  for (const listener of listeners) listener();
}

/** Asks the server directly. */
export async function checkServer(): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    const res = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    setReachable(res.ok);
    return res.ok;
  } catch {
    setReachable(false);
    return false;
  }
}

/** Called when a request could not reach the server at all. */
export function reportUnreachable() {
  setReachable(false);
  if (recheckTimer !== undefined) return;
  recheckTimer = window.setInterval(() => {
    void checkServer().then((ok) => {
      if (!ok) return;
      window.clearInterval(recheckTimer);
      recheckTimer = undefined;
    });
  }, RECHECK_MS);
}

export function reportReachable() {
  setReachable(true);
}

export function isOnlineNow(): boolean {
  return navigator.onLine && serverReachable;
}

export function subscribeToConnectivity(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('online', listener);
    window.removeEventListener('offline', listener);
  };
}
