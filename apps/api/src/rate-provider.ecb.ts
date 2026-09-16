import type { ReferenceRates } from '@zero/core';
import { RATE_CACHE_TTL_MS, type RateProvider } from './rate-provider.js';

/**
 * Les taux de référence quotidiens de la Banque centrale européenne.
 *
 * Gratuits, sans clé d'API, sans conditions d'utilisation commerciales, et
 * publiés par une institution publique — c'est ce qui les rend compatibles avec
 * un produit sans publicité et sans revente de données. Un fournisseur
 * commercial aurait demandé une clé, donc un compte, donc une dépendance de
 * plus sur un service qui peut fermer.
 *
 * **Ce sont des taux de référence, pas des taux de transaction.** Ils ne
 * tiennent compte d'aucune commission bancaire. C'est pour ça que le taux saisi
 * à la main l'emporte toujours : la banque a prélevé ce qu'elle a prélevé.
 */

/** L'historique glissant sur 90 jours, qui couvre aussi le jour courant. */
const ECB_90_DAYS_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml';

type Fetcher = typeof globalThis.fetch;

interface Snapshot {
  /** Les jours publiés, du plus récent au plus ancien. */
  readonly days: readonly ReferenceRates[];
  readonly fetchedAt: number;
}

/**
 * Extrait les taux du XML de la BCE.
 *
 * Une lecture par expression régulière plutôt qu'un analyseur XML : le format
 * est figé depuis vingt ans, tient en trois niveaux de balises, et ajouter une
 * dépendance d'analyse XML pour ça reviendrait à embarquer un moteur entier
 * pour lire trois attributs. En contrepartie, la fonction ne prétend rien
 * comprendre d'autre que cette structure précise, et renvoie une liste vide
 * plutôt que des chiffres inventés si elle ne la reconnaît pas.
 */
export function parseEcbRates(xml: string): ReferenceRates[] {
  const days: ReferenceRates[] = [];
  const dayPattern = /<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/g;

  for (const dayMatch of xml.matchAll(dayPattern)) {
    const asOf = dayMatch[1] as string;
    const body = dayMatch[2] as string;
    const rates = new Map<string, number>();

    const ratePattern = /<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"]([\d.]+)['"]\s*\/?>/g;
    for (const rateMatch of body.matchAll(ratePattern)) {
      const rate = Number.parseFloat(rateMatch[2] as string);
      if (Number.isFinite(rate) && rate > 0) rates.set(rateMatch[1] as string, rate);
    }

    if (rates.size > 0) days.push({ base: 'EUR', asOf, rates });
  }

  // Du plus récent au plus ancien, quoi qu'ait fait la source : tout le reste
  // du fichier repose sur cet ordre.
  return days.sort((a, b) => (a.asOf < b.asOf ? 1 : -1));
}

export function createEcbRateProvider(fetchImpl: Fetcher = globalThis.fetch): RateProvider {
  let snapshot: Snapshot | null = null;
  let inFlight: Promise<void> | null = null;

  async function refresh(): Promise<void> {
    try {
      const response = await fetchImpl(ECB_90_DAYS_URL, {
        headers: { accept: 'application/xml' },
      });
      if (!response.ok) return;
      const days = parseEcbRates(await response.text());
      if (days.length > 0) snapshot = { days, fetchedAt: Date.now() };
    } catch {
      // Source injoignable : on garde l'instantané précédent s'il existe, et on
      // répondra `null` sinon. Jamais d'exception vers l'appelant — l'absence de
      // taux est un cas de fonctionnement normal, pas une panne de l'API.
    }
  }

  /** Un seul appel réseau à la fois, même si dix requêtes arrivent ensemble. */
  async function ensureFresh(): Promise<void> {
    const fresh = snapshot !== null && Date.now() - snapshot.fetchedAt < RATE_CACHE_TTL_MS;
    if (fresh) return;
    inFlight ??= refresh().finally(() => {
      inFlight = null;
    });
    await inFlight;
  }

  return {
    async ratesOn(date: string): Promise<ReferenceRates | null> {
      await ensureFresh();
      if (!snapshot) return null;

      // Le jour demandé, ou la dernière publication avant lui : un samedi
      // renvoie les taux du vendredi, ce qui est la bonne réponse et non un
      // pis-aller — la BCE ne publie pas le week-end.
      const applicable = snapshot.days.find((day) => day.asOf <= date);
      return applicable ?? null;
    },
  };
}
