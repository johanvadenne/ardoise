import type { MiddlewareHandler } from 'hono';
import { verifyDeviceToken, type DeviceTokenPayload } from './device-token.js';

export interface AuthVariables {
  device: DeviceTokenPayload;
}

/**
 * Verifies the bearer device token and that it belongs to the group in the URL.
 *
 * `isRevoked` (V2, lot B5) est consulté à chaque requête authentifiée. C'est le
 * prix à payer pour qu'une révocation révoque vraiment : un jeton d'appareil
 * est un JWT signé, donc valable jusqu'à son expiration, et rien dans sa
 * signature ne change quand on le révoque. Sans cette consultation, le bouton
 * « révoquer » ne ferait que masquer une ligne dans une liste.
 *
 * Absent, rien n'est révoqué — le comportement d'avant ce lot, à l'identique.
 */
export function deviceAuth(
  secret: string,
  isRevoked?: (deviceId: string) => Promise<boolean>,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const header = c.req.header('Authorization');
    if (!header?.startsWith('Bearer ')) {
      return c.json({ error: 'missing_token' }, 401);
    }

    let device: DeviceTokenPayload;
    try {
      device = await verifyDeviceToken(header.slice('Bearer '.length), secret);
    } catch {
      return c.json({ error: 'invalid_token' }, 401);
    }

    if (device.groupId !== c.req.param('id')) {
      return c.json({ error: 'forbidden' }, 403);
    }

    // 401 et non 403 : le jeton lui-même n'est plus valable. Le client doit
    // repasser par une invitation, pas réessayer la même requête.
    if (isRevoked && (await isRevoked(device.sub))) {
      return c.json(
        {
          error: 'device_revoked',
          message: 'Cet appareil a été révoqué. Demandez une nouvelle invitation.',
        },
        401,
      );
    }

    c.set('device', device);
    await next();
  };
}
