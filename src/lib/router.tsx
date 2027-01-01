/**
 * @fileoverview Minimal client-side routing on the History API.
 *
 * `Link` renders a real anchor, so links can be opened in a new tab, copied, and read by
 * search engines and screen readers, while ordinary clicks stay inside the app.
 */
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';

const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener('popstate', notify);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener('popstate', notify);
  };
}

const currentLocation = () => window.location.pathname + window.location.search;

/** The current path and query string; the component re-renders when either changes. */
export function useLocation(): { pathname: string; search: string; params: URLSearchParams } {
  const location = useSyncExternalStore(subscribe, currentLocation);
  const queryStart = location.indexOf('?');
  const search = queryStart === -1 ? '' : location.slice(queryStart);
  return {
    pathname: queryStart === -1 ? location : location.slice(0, queryStart),
    search,
    params: new URLSearchParams(search),
  };
}

/** Moves to another page of the app without reloading. */
export function navigate(target: string, options: { replace?: boolean } = {}) {
  const from = window.location.pathname;
  if (currentLocation() !== target) {
    window.history[options.replace ? 'replaceState' : 'pushState']({}, '', target);
    notify();
  }
  if (window.location.pathname !== from) window.scrollTo({ top: 0, behavior: 'instant' });
}

export function Link({
  to,
  onClick,
  ...props
}: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string }) {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event);
    const opensElsewhere = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (event.defaultPrevented || event.button !== 0 || opensElsewhere) return;
    event.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={handleClick} {...props} />;
}
