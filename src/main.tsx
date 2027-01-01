/** @fileoverview Starts the web app and catches display errors that would leave a blank page. */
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

createRoot(document.getElementById('root')!).render(
  <RootErrorBoundary>
    <App />
  </RootErrorBoundary>,
);
