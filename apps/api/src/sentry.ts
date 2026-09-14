import * as Sentry from '@sentry/node';

/**
 * No-ops until `SENTRY_DSN` is set — nothing is sent anywhere by default.
 * Only called from `server.ts` (the real deployment entrypoint), never
 * from `dev-server.ts` (local/in-memory dev has nothing worth reporting).
 */
export function initSentry(): void {
  const dsn = process.env['SENTRY_DSN'];
  if (!dsn) return;
  Sentry.init({ dsn, tracesSampleRate: 0 });
}

/** Safe to call even when Sentry was never initialized — the SDK no-ops. */
export function captureError(error: unknown): void {
  Sentry.captureException(error);
}
