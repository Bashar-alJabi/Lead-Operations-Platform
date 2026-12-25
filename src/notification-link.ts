import { credentialKeys, sealOpaque, openOpaque } from './credentials.js';

const linkLifetime = 7 * 24 * 60 * 60 * 1000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const context = (userId: string) => 'staff-notification-link:' + userId;

export function notificationLinkTemplateUrl(origin = process.env.APP_ORIGIN): string | null {
  if (!origin) return null;
  try {
    const url = new URL(origin);
    return url.protocol==='https:' && url.origin===origin ? origin+'/#notice={{1}}' : null;
  } catch { return null; }
}

export function notificationLinkButton(components: unknown, eventId: string, userId: string,
  origin = process.env.APP_ORIGIN, now = Date.now()): { index: number; suffix: string } | null {
  if (!Array.isArray(components) || components.length !== 2 || !origin) return null;
  const buttons = components[1];
  if (typeof buttons?.type !== 'string' || buttons.type.toUpperCase() !== 'BUTTONS' ||
      !Array.isArray(buttons.buttons) || buttons.buttons.length !== 1) return null;
  const button = buttons.buttons[0];
  try {
    const templateUrl = notificationLinkTemplateUrl(origin);
    if (!templateUrl || button?.type !== 'URL' || button.url !== templateUrl || !uuid.test(eventId) || !uuid.test(userId)) return null;
    const data = sealOpaque(context(userId), eventId + ':' + (now + linkLifetime));
    return { index: 0, suffix: Buffer.concat([data.nonce, data.authTag, data.ciphertext]).toString('base64url') };
  } catch { return null; }
}

export function notificationLinkEvent(token: string, userId: string, now = Date.now()): string | null {
  if (!/^[\w-]{100,115}$/.test(token) || !uuid.test(userId)) return null;
  try {
    const packed = Buffer.from(token, 'base64url');
    if (packed.toString('base64url') !== token) return null;
    // The link has no room for a version, and one sent before the key changed must still open.
    for (const keyVersion of credentialKeys().keys()) {
      let value: string;
      try {
        value = openOpaque(context(userId), {
          nonce: packed.subarray(0, 12), authTag: packed.subarray(12, 28), ciphertext: packed.subarray(28), keyVersion,
        });
      } catch { continue; }
      const [eventId, expiry] = value.split(':');
      return eventId && expiry && uuid.test(eventId) && Number(expiry) > now ? eventId : null;
    }
    return null;
  } catch { return null; }
}
