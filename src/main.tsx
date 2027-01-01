/**
 * @fileoverview React SPA entry point.
 *
 * Registers a global listener for Google Maps Platform auth/quota failures and
 * dispatches the `gmp-quota-exceeded` window event so `App.tsx` can display a
 * graceful fallback banner without interrupting the rest of the application.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
}

class RootErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Unhandled application error:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-canvas px-6 py-16 text-center">
          <div className="max-w-md space-y-4 rounded-xl border border-sage-200 bg-white p-8 shadow-sm">
            <h1 className="font-display text-xl font-bold text-ink-900">
              Something went wrong
            </h1>
            <p className="text-sm text-ink-600">
              Hope Veterinary Services encountered an unexpected display error. Your locally saved offline records remain safe.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center rounded-md bg-forest-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-forest-900"
            >
              Reload Application
            </button>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}

// Tier 1: Global Google Maps Platform Demo Key auth & quota error trap
let gmpQuotaBannerFired = false;
function notifyGmpQuotaExceeded() {
  if (gmpQuotaBannerFired) return;
  gmpQuotaBannerFired = true;
  window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
}

const gmpWindow = window as unknown as { gm_authFailure?: () => void };
const prevAuthFailure = gmpWindow.gm_authFailure;
gmpWindow.gm_authFailure = () => {
  notifyGmpQuotaExceeded();
  if (typeof prevAuthFailure === 'function') prevAuthFailure();
};

const originalConsoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  try {
    const joined = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ');
    if (
      joined.includes('OverQuotaMapError') ||
      joined.includes('QuotaExceededError') ||
      joined.includes('RESOURCE_EXHAUSTED')
    ) {
      notifyGmpQuotaExceeded();
    }
  } catch {
    // Do not interrupt error logging
  }
  originalConsoleError(...args);
};

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>,
);
