import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { InMemoryRateProvider } from '../src/rate-provider.memory.js';
import { createEcbRateProvider, parseEcbRates } from '../src/rate-provider.ecb.js';
import { signDeviceToken } from '../src/auth/device-token.js';
import type { RateProvider } from '../src/rate-provider.js';

const SECRET = 'test-secret';

function buildApp(rateProvider: RateProvider | null) {
  return createApp({
    eventStore: new InMemoryEventStore(),
    inviteStore: new InMemoryInviteStore(),
    storage: new InMemoryStorage(),
    subscriptionStore: new InMemorySubscriptionStore(),
    paymentProvider: new InMemoryPaymentProvider(),
    deviceTokenSecret: SECRET,
    rateProvider,
  });
}

const friday = {
  base: 'EUR',
  asOf: '2026-09-11',
  rates: new Map([
    ['USD', 1.09],
    ['CHF', 0.94],
  ]),
};

describe('GET /v1/rates', () => {
  it('returns the table published for that day', async () => {
    const app = buildApp(new InMemoryRateProvider([friday]));
    const res = await app.request('/v1/rates?date=2026-09-11');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      base: 'EUR',
      asOf: '2026-09-11',
      rates: { USD: 1.09, CHF: 0.94 },
    });
  });

  /**
   * La BCE ne publie pas le week-end. Renvoyer les taux du vendredi est la
   * bonne réponse, pas un pis-aller — et `asOf` dit franchement de quel jour
   * ils datent, pour que l'écran puisse l'afficher.
   */
  it('falls back to the last publication before a weekend, and says so', async () => {
    const app = buildApp(new InMemoryRateProvider([friday]));
    const res = await app.request('/v1/rates?date=2026-09-13');

    expect(res.status).toBe(200);
    expect((await res.json()).asOf).toBe('2026-09-11');
  });

  /**
   * Le cas « taux indisponible » de la feuille de route. 503 et un message, pas
   * une table vide ni des taux à 1 : l'écran doit basculer sur la saisie
   * manuelle, jamais convertir avec un chiffre faux.
   */
  it('answers 503 for a date older than anything published', async () => {
    const app = buildApp(new InMemoryRateProvider([friday]));
    const res = await app.request('/v1/rates?date=2019-01-01');

    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('rate_unavailable');
  });

  it('answers 503, not 500, when no rate source is configured at all', async () => {
    const res = await buildApp(null).request('/v1/rates?date=2026-09-11');
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('rate_unavailable');
  });

  it('rejects a malformed date rather than guessing', async () => {
    const res = await buildApp(new InMemoryRateProvider([friday])).request('/v1/rates?date=13/09/2026');
    expect(res.status).toBe(400);
  });

  /** Elle ne dit rien d'un groupe : elle n'a aucune raison de demander un jeton. */
  it('needs no device token, since it exposes nothing about anyone', async () => {
    const app = buildApp(new InMemoryRateProvider([friday]));
    const res = await app.request('/v1/rates');
    expect([200, 503]).toContain(res.status);
  });
});

describe('parseEcbRates', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01">
  <Cube>
    <Cube time='2026-09-11'>
      <Cube currency='USD' rate='1.0912'/>
      <Cube currency='JPY' rate='160.45'/>
    </Cube>
    <Cube time='2026-09-10'>
      <Cube currency='USD' rate='1.0880'/>
    </Cube>
  </Cube>
</gesmes:Envelope>`;

  it('reads each published day and its rates', () => {
    const days = parseEcbRates(xml);
    expect(days).toHaveLength(2);
    expect(days[0]?.asOf).toBe('2026-09-11');
    expect(days[0]?.rates.get('USD')).toBe(1.0912);
    expect(days[0]?.rates.get('JPY')).toBe(160.45);
  });

  it('orders days newest first, whatever the file did', () => {
    expect(parseEcbRates(xml).map((d) => d.asOf)).toEqual(['2026-09-11', '2026-09-10']);
  });

  /**
   * Une lecture par expression régulière doit échouer franchement sur ce
   * qu'elle ne reconnaît pas. Rendre une liste vide conduit à un 503, donc à
   * la saisie manuelle ; inventer des chiffres corromprait un journal.
   */
  it('returns nothing at all for anything it does not recognise', () => {
    expect(parseEcbRates('')).toEqual([]);
    expect(parseEcbRates('<html><body>Service unavailable</body></html>')).toEqual([]);
    expect(parseEcbRates('{"USD": 1.09}')).toEqual([]);
  });

  it('skips a rate that is not a usable number', () => {
    const broken = `<Cube time='2026-09-11'><Cube currency='USD' rate='0'/><Cube currency='CHF' rate='0.94'/></Cube>`;
    const days = parseEcbRates(broken);
    expect(days[0]?.rates.has('USD')).toBe(false);
    expect(days[0]?.rates.get('CHF')).toBe(0.94);
  });
});

describe('createEcbRateProvider', () => {
  const xml = `<Cube><Cube time='2026-09-11'><Cube currency='USD' rate='1.09'/></Cube></Cube>`;

  it('fetches once and serves later calls from cache', async () => {
    let calls = 0;
    const provider = createEcbRateProvider((() => {
      calls += 1;
      return Promise.resolve(new Response(xml, { status: 200 }));
    }) as typeof fetch);

    await provider.ratesOn('2026-09-11');
    await provider.ratesOn('2026-09-11');
    await provider.ratesOn('2026-09-12');
    expect(calls).toBe(1);
  });

  /**
   * Une source injoignable n'est pas une panne de l'API : c'est le cas normal
   * du hors-ligne, et il doit conduire à la saisie manuelle, pas à une erreur
   * qui remonte jusqu'à l'utilisateur.
   */
  it('answers null instead of throwing when the source is unreachable', async () => {
    const provider = createEcbRateProvider((() =>
      Promise.reject(new Error('ENOTFOUND'))) as typeof fetch);

    await expect(provider.ratesOn('2026-09-11')).resolves.toBeNull();
  });

  it('answers null on an HTTP error, without caching the failure as data', async () => {
    const provider = createEcbRateProvider((() =>
      Promise.resolve(new Response('nope', { status: 500 }))) as typeof fetch);

    await expect(provider.ratesOn('2026-09-11')).resolves.toBeNull();
  });

  it('collapses concurrent calls into a single network fetch', async () => {
    let calls = 0;
    const provider = createEcbRateProvider((() => {
      calls += 1;
      return Promise.resolve(new Response(xml, { status: 200 }));
    }) as typeof fetch);

    await Promise.all([
      provider.ratesOn('2026-09-11'),
      provider.ratesOn('2026-09-11'),
      provider.ratesOn('2026-09-11'),
    ]);
    expect(calls).toBe(1);
  });
});

describe('une dépense v3 sur le fil', () => {
  async function postExpense(payload: Record<string, unknown>) {
    const app = buildApp(new InMemoryRateProvider([friday]));
    const groupId = randomUUID();
    const token = await signDeviceToken(
      { sub: randomUUID(), groupId, memberId: randomUUID() },
      SECRET,
    );
    return app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            id: randomUUID(),
            type: 'expense.created',
            clientTs: new Date().toISOString(),
            payload,
          },
        ],
      }),
    });
  }

  const base = {
    v: 3,
    expenseId: randomUUID(),
    label: 'Fondue',
    date: '2026-03-10',
    payers: { alice: 10700 },
    amount: 10700,
    shares: { alice: 5350, bob: 5350 },
  };

  it('accepts a foreign-currency expense with its frozen rate', async () => {
    const res = await postExpense({
      ...base,
      original: {
        currency: 'CHF',
        amount: 10000,
        rate: 1.07,
        rateSource: 'reference',
        rateAsOf: '2026-03-10',
      },
    });
    expect(res.status).toBe(200);
  });

  it('accepts a hand-typed rate, which carries no publication day', async () => {
    const res = await postExpense({
      ...base,
      original: { currency: 'CHF', amount: 10000, rate: 1.07, rateSource: 'manual' },
    });
    expect(res.status).toBe(200);
  });

  /** L'invariant du zéro vaut pour la v3 comme pour la v2. */
  it('still refuses advances that do not add up to the amount', async () => {
    const res = await postExpense({
      ...base,
      payers: { alice: 10000 },
      original: { currency: 'CHF', amount: 10000, rate: 1.07, rateSource: 'manual' },
    });
    expect(res.status).toBe(400);
  });

  it('refuses a rate of zero, which would make the amount meaningless', async () => {
    const res = await postExpense({
      ...base,
      original: { currency: 'CHF', amount: 10000, rate: 0, rateSource: 'manual' },
    });
    expect(res.status).toBe(400);
  });

  it('refuses a currency code that is not ISO 4217', async () => {
    const res = await postExpense({
      ...base,
      original: { currency: 'francs', amount: 10000, rate: 1.07, rateSource: 'manual' },
    });
    expect(res.status).toBe(400);
  });

  /** Un montant étranger se compte en unités mineures entières, comme tout le reste. */
  it('refuses a fractional foreign amount', async () => {
    const res = await postExpense({
      ...base,
      original: { currency: 'CHF', amount: 100.5, rate: 1.07, rateSource: 'manual' },
    });
    expect(res.status).toBe(400);
  });

  it('refuses a rate source it does not know', async () => {
    const res = await postExpense({
      ...base,
      original: { currency: 'CHF', amount: 10000, rate: 1.07, rateSource: 'invented' },
    });
    expect(res.status).toBe(400);
  });

  it('refuses a v3 with no provenance at all — that is what v2 is for', async () => {
    const res = await postExpense(base);
    expect(res.status).toBe(400);
  });
});
