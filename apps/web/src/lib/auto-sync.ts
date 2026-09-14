export type SyncFn = () => Promise<void>;

/**
 * "File d'attente persistante, relance à la reconnexion" (Lot 3) and
 * section 9.2's "synchronisation par lots, à l'ouverture de l'application
 * et au retour au premier plan": runs `sync` once immediately, then again
 * whenever the browser regains connectivity or the tab becomes visible
 * again. A failed attempt (offline, server rejection) is swallowed — the
 * next trigger, or a future page load, tries again; there is no backoff
 * state to manage here on purpose.
 *
 * Returns a cleanup function that removes the listeners.
 */
export function startAutoSync(sync: SyncFn): () => void {
  const run = (): void => {
    sync().catch(() => {
      // Intentionally silent — see the doc comment above.
    });
  };

  const handleVisibilityChange = (): void => {
    if (document.visibilityState === 'visible') run();
  };

  window.addEventListener('online', run);
  document.addEventListener('visibilitychange', handleVisibilityChange);

  run();

  return () => {
    window.removeEventListener('online', run);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
  };
}
