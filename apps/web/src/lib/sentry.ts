import * as Sentry from '@sentry/browser';
import { PUBLIC_SENTRY_DSN } from '$env/static/public';

/**
 * No-ops until `PUBLIC_SENTRY_DSN` is set — nothing is sent anywhere by
 * default. `Sentry.init` also wires up global `window.onerror` /
 * `onunhandledrejection` handlers, so any truly uncaught error is reported
 * for free — this only needs calling once, from the root layout.
 */
export function initSentry(): void {
  if (!PUBLIC_SENTRY_DSN) return;
  Sentry.init({ dsn: PUBLIC_SENTRY_DSN, tracesSampleRate: 0 });
}

/**
 * For errors the app already caught and handled (shown to the user,
 * swallowed for offline tolerance, ...) — those never reach the global
 * handlers above, so reporting them is opt-in at the call site.
 */
export function captureError(error: unknown): void {
  Sentry.captureException(error);
}
