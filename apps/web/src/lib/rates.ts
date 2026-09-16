import { crossRate, type ReferenceRates } from '@zero/core';
import { PUBLIC_API_BASE_URL } from '$env/static/public';
import { db } from './db.js';

/**
 * Les taux de référence, côté client (V2, lot B2).
 *
 * Deux règles portent tout ce fichier :
 *
 * 1. **Un taux absent n'est jamais un échec.** Hors ligne, source muette,
 *    devise exotique : on renvoie `null`, l'écran demande le taux à la main, et
 *    la saisie continue. Rien ne se bloque, et surtout rien ne se convertit
 *    avec un chiffre inventé.
 * 2. **Les taux d'un jour passé ne changent plus.** Une fois lus, ils restent
 *    valables pour toujours, ce qui permet de saisir hors ligne une dépense
 *    datée d'hier. Seuls ceux du jour courant se rafraîchissent.
 */

/** Les taux du jour même peuvent encore être republiés : on les relit après ça. */
const TODAY_TTL_MS = 3 * 60 * 60 * 1000;

interface RatesResponse {
  readonly base: string;
  readonly asOf: string;
  readonly rates: Record<string, number>;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

async function readCache(date: string): Promise<ReferenceRates | null> {
  try {
    const row = await db.rateCache.get(date);
    if (!row) return null;
    // Un jour passé est définitif ; le jour courant, non.
    const stale = date >= today() && Date.now() - row.fetchedAt > TODAY_TTL_MS;
    if (stale) return null;
    return { base: row.base, asOf: row.asOf, rates: new Map(Object.entries(row.rates)) };
  } catch {
    // IndexedDB indisponible (navigation privée, quota) : on se passe du cache
    // plutôt que de faire échouer la saisie.
    return null;
  }
}

/**
 * La table de taux applicable à cette date, ou `null` si personne ne peut la
 * fournir. Ne lève jamais : l'absence de taux est un cas de fonctionnement
 * normal, pas une erreur à remonter.
 */
export async function fetchReferenceRates(date: string): Promise<ReferenceRates | null> {
  const cached = await readCache(date);
  if (cached) return cached;

  try {
    const response = await fetch(`${PUBLIC_API_BASE_URL}/v1/rates?date=${encodeURIComponent(date)}`);
    if (!response.ok) return null;
    const body = (await response.json()) as RatesResponse;
    if (!body.rates || Object.keys(body.rates).length === 0) return null;

    await db.rateCache
      .put({ date, base: body.base, asOf: body.asOf, rates: body.rates, fetchedAt: Date.now() })
      .catch(() => {
        // Écrire le cache est un confort, pas une condition.
      });

    return { base: body.base, asOf: body.asOf, rates: new Map(Object.entries(body.rates)) };
  } catch {
    // Hors ligne : c'est précisément le cas pour lequel la saisie manuelle
    // existe, et un cache périmé du jour vaut mieux que rien.
    return readStaleCache(date);
  }
}

/** Le cache même périmé, en dernier recours hors ligne. */
async function readStaleCache(date: string): Promise<ReferenceRates | null> {
  try {
    const row = await db.rateCache.get(date);
    if (!row) return null;
    return { base: row.base, asOf: row.asOf, rates: new Map(Object.entries(row.rates)) };
  } catch {
    return null;
  }
}

export interface ResolvedReferenceRate {
  /** Une unité de `from` vaut `rate` unités de `to`. */
  readonly rate: number;
  /** Le jour de la publication utilisée — pas forcément celui demandé. */
  readonly asOf: string;
}

/**
 * Le taux de référence entre deux devises à une date donnée.
 *
 * `null` dès qu'une des deux manque à la table publiée : mieux vaut demander le
 * taux que d'en supposer un. Une devise identique donne 1 sans aucun appel
 * réseau — le cas de l'immense majorité des dépenses.
 */
export async function referenceRateFor(
  from: string,
  to: string,
  date: string,
): Promise<ResolvedReferenceRate | null> {
  if (from === to) return { rate: 1, asOf: date };

  const table = await fetchReferenceRates(date);
  if (!table) return null;

  const rate = crossRate(table, from, to);
  return rate === null ? null : { rate, asOf: table.asOf };
}
