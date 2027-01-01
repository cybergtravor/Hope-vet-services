/** Security headers, request rate limits and the last-resort API error handler. */
import type { ErrorRequestHandler, Request, RequestHandler, Response } from 'express';
import { isProduction } from './config.ts';

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  "script-src 'self' https://apis.google.com https://maps.googleapis.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://*.googleapis.com https://*.gstatic.com",
  "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://www.google.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
].join('; ');

export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(self), payment=()');
  // Google sign-in opens a popup that must be able to report back to this window.
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  if (isProduction) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    // Vite's development server needs inline scripts, so the policy applies to builds only.
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  }
  next();
};

/**
 * Fixed-window limiter held in memory. This suits a single server process; running several
 * instances would need a shared store.
 */
export function rateLimit(options: {
  windowMs: number;
  max: number;
  message: string;
  skip?: (req: Request) => boolean;
}): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits) if (entry.resetAt <= now) hits.delete(key);
  }, options.windowMs);
  sweep.unref();

  return (req: Request, res: Response, next) => {
    if (options.skip?.(req)) return next();
    const key = req.ip ?? 'unknown';
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + options.windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > options.max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      res.status(429).json({ error: options.message, code: 'RATE_LIMITED' });
      return;
    }
    next();
  };
}

/** Catches anything a route did not handle, so clients never see a stack trace. */
export const apiErrorHandler: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number((err as { status?: number }).status) || 500;
  if (status === 413) {
    res.status(413).json({ error: 'That file or request is too large.' });
    return;
  }
  if (status >= 400 && status < 500) {
    res.status(status).json({ error: 'The request could not be read. Please check it and try again.' });
    return;
  }
  console.error(`Unhandled error on ${req.method} ${req.path}:`, err);
  res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
};
