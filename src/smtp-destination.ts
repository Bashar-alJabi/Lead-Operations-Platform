import { Resolver } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type { Database } from './db.js';
import { HttpError } from './security.js';

type Destination = { host: string; port: number; secure: boolean };

// Public SMTP relays may not use IANA special-purpose, multicast, or reserved ranges.
const denied = new BlockList();
const reservedIPv4 = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.31.196.0', 24], ['192.52.193.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['192.175.48.0', 24], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const;
for (const [address, prefix] of reservedIPv4) denied.addSubnet(address, prefix, 'ipv4');
const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');
const reservedIPv6 = [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['2620:4f:8000::', 48], ['3fff::', 20]] as const;
for (const [address, prefix] of reservedIPv6) denied.addSubnet(address, prefix, 'ipv6');

function publicAddress(address: string): boolean {
  if (isIP(address) === 4) return !denied.check(address, 'ipv4');
  return isIP(address) === 6 && !address.includes('%') && globalIPv6.check(address, 'ipv6') && !denied.check(address, 'ipv6');
}

function destinationDenied(): never {
  throw new HttpError(409, 'SMTP_DESTINATION_NOT_APPROVED');
}

export function approvedSmtpHost(settings: Destination, allowed = process.env.SMTP_ALLOWED_DESTINATIONS, synthetic = false): string {
  const hostname = settings.host.toLowerCase().replace(/\.$/, '');
  const labels = hostname.split('.');
  if (hostname.length > 253 || labels.length < 2 || isIP(hostname) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      !/^[a-z]/.test(labels.at(-1)!)) destinationDenied();
  if (!(settings.port === 465 && settings.secure === true || settings.port === 587 && settings.secure === false)) destinationDenied();
  const configured = allowed?.split(',').map(entry => entry.trim().toLowerCase());
  if (synthetic && process.env.NODE_ENV !== 'production' && hostname.endsWith('.example.test')) return hostname;
  if (!configured?.includes(`${hostname}:${settings.port}`)) destinationDenied();
  return hostname;
}

async function resolveAddresses(hostname: string): Promise<string[]> {
  const resolver = new Resolver({ timeout: 4000, tries: 1 });
  const results = await Promise.allSettled([resolver.resolve4(hostname + '.'), resolver.resolve6(hostname + '.')]);
  return results.flatMap(result => {
    if (result.status === 'fulfilled') return result.value;
    if (result.reason?.code === 'ENODATA') return [];
    throw new HttpError(409, 'SMTP_DESTINATION_DNS_UNAVAILABLE');
  });
}

export async function resolveSmtpDestination(settings: Destination, resolve = resolveAddresses, allowed?: string) {
  const hostname = approvedSmtpHost(settings, allowed);
  const addresses = await resolve(hostname);
  if (addresses.length === 0 || addresses.some(address => !publicAddress(address))) destinationDenied();
  // Connect to a checked address directly. Retain the configured DNS name for SNI and certificate verification.
  return { address: addresses[0]!, hostname };
}

export async function requireIsolatedSmtpTestAdapter(db: Database): Promise<void> {
  if (process.env.NODE_ENV === 'production' ||
      (await db`SELECT current_database() AS name`)[0]?.name !== 'lead_operations_test') {
    throw new Error('SMTP_TEST_ADAPTER_REQUIRES_ISOLATED_DATABASE');
  }
}
