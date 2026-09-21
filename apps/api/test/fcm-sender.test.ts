import { describe, expect, it } from 'vitest';
import { combinePushSenders, parseServiceAccountJson } from '../src/fcm-sender.js';
import type { PushMessage } from '../src/push-notifications.js';
import type { PushSender } from '../src/push-sender.js';

const MESSAGE: PushMessage = { memberId: 'alice', title: 't', body: 'b', path: '' };

function fakeSender(delivered: number): PushSender {
  return { send: async () => delivered };
}

describe('combinePushSenders', () => {
  it('additionne ce que chaque transport a réellement livré', async () => {
    const combined = combinePushSenders([fakeSender(2), fakeSender(0), fakeSender(3)]);
    expect(await combined.send('group', [MESSAGE])).toBe(5);
  });

  it('rend zéro sans aucun transport', async () => {
    const combined = combinePushSenders([]);
    expect(await combined.send('group', [MESSAGE])).toBe(0);
  });
});

describe('parseServiceAccountJson', () => {
  it('lit les trois champs utiles depuis le JSON téléchargé sur la console Firebase', () => {
    const account = parseServiceAccountJson(
      JSON.stringify({
        project_id: 'ardoise-1234',
        client_email: 'firebase-adminsdk@ardoise-1234.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
        // Champs réels présents dans le fichier téléchargé, ignorés ici.
        type: 'service_account',
        private_key_id: 'xyz',
      }),
    );
    expect(account).toEqual({
      projectId: 'ardoise-1234',
      clientEmail: 'firebase-adminsdk@ardoise-1234.iam.gserviceaccount.com',
      privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----\n',
    });
  });

  it('refuse un JSON auquel il manque un champ, plutôt que de démarrer à moitié configuré', () => {
    expect(() => parseServiceAccountJson(JSON.stringify({ project_id: 'ardoise-1234' }))).toThrow();
  });
});
