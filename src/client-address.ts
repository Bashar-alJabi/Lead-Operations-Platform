import { isIP, isIPv4, isIPv6 } from 'node:net';
import type { FastifyRequest } from 'fastify';
import { sessionCookie } from './config.js';
import { sha256 } from './hash.js';

/**
 * The proxy in front of the server, from TRUSTED_PROXY: addresses or ranges, separated by commas. Empty means no proxy.
 * Forwarding headers count only when the connection itself comes from there. A setting that would let any computer
 * choose its own address stops the start.
 */
export function trustedProxy(value = process.env.TRUSTED_PROXY): string[] | false {
  const entries = (value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  if (!entries.length) return false;
  for (const entry of entries) {
    const [address = '', bits, rest] = entry.split('/');
    const family = isIP(address);
    const size = bits === undefined ? undefined : /^\d{1,3}$/.test(bits) ? Number(bits) : NaN;
    const smallest = family === 4 ? 8 : 16;
    if (!family || rest !== undefined || size !== undefined && !(size >= smallest && size <= (family === 4 ? 32 : 128)))
      throw new Error('TRUSTED_PROXY must list the addresses or ranges of your own proxy, such as 10.0.0.5 or 10.0.0.0/24');
  }
  return entries;
}

/** One subscriber owns a whole IPv6 /64, so those addresses count as one. */
export function clientAddress(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped && isIPv4(mapped)) return mapped;
  if (!isIPv6(ip)) return ip;
  const [head = '', tail = ''] = ip.toLowerCase().split('%')[0]!.split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const groups = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

const known = new Map<string, { userId: string; until: number }>();
const knownLimit = 5000;
const knownFor = 10 * 60_000;
const digest = (token: string) => sha256(token).toString('base64');

/** Called once the database has accepted a session. */
export function rememberSession(token: string, userId: string, now = Date.now()): void {
  const key = digest(token);
  known.delete(key);
  known.set(key, { userId, until: now + knownFor });
  if (known.size > knownLimit) known.delete(known.keys().next().value!);
}

/**
 * Who a request counts against. Colleagues in one office share an address, so each signed-in person has an own allowance.
 * An invented cookie was never accepted by the database and counts against the address like everyone else.
 */
export function requestLimitKey(request: Pick<FastifyRequest, 'ip' | 'cookies'>, now = Date.now()): string {
  const address = clientAddress(request.ip), token = request.cookies?.[sessionCookie];
  const session = token && token.length <= 128 ? known.get(digest(token)) : undefined;
  return session && session.until > now ? `${session.userId}@${address}` : address;
}
