import type { MiddlewareHandler } from 'hono';
import { verifyDeviceToken, type DeviceTokenPayload } from './device-token.js';

export interface AuthVariables {
  device: DeviceTokenPayload;
}

/** Verifies the bearer device token and that it belongs to the group in the URL. */
export function deviceAuth(secret: string): MiddlewareHandler<{ Variables: AuthVariables }> {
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

    c.set('device', device);
    await next();
  };
}
