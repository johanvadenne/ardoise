import { sign, verify } from 'hono/jwt';

export interface DeviceTokenPayload {
  readonly sub: string;
  readonly groupId: string;
  readonly memberId: string;
  readonly type: 'device';
  [key: string]: unknown;
}

/**
 * Long-lived: exchanged once for an invite token, then stored locally on
 * the device per the sync model in the product doc (section 11).
 */
export async function signDeviceToken(
  payload: Omit<DeviceTokenPayload, 'type'>,
  secret: string,
): Promise<string> {
  return sign({ ...payload, type: 'device' }, secret);
}

export async function verifyDeviceToken(
  token: string,
  secret: string,
): Promise<DeviceTokenPayload> {
  const decoded = await verify(token, secret, 'HS256');
  if (decoded['type'] !== 'device') {
    throw new Error('Not a device token');
  }
  return decoded as DeviceTokenPayload;
}
