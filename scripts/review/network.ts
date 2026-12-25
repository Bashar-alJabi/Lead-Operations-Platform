// Loaded first into every process of the review environment (node --import). Nothing reaches the internet:
// calls to the known providers are answered by the simulator on this computer, everything else is refused.
// The platform itself runs unchanged; only the edge of the process is different. See docs/review-environment.md.
import { syncBuiltinESMExports } from 'node:module';
import dgram from 'node:dgram';
import dns from 'node:dns';
import net from 'node:net';

export const providerHosts = ['graph.facebook.com', 'lookaside.fbsbx.com', 'api.openai.com', 'api.stripe.com'] as const;
/** The only e-mail server of the environment. The address is not assigned to anybody; the connection never leaves this computer. */
export const mailServer = { host: 'mail.review.example', port: 587, address: '2000::25' } as const;

const local = (host: string) => /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(host);
export class ReviewNetworkBlocked extends Error {
  readonly code = 'REVIEW_NETWORK_BLOCKED';
  constructor(host: string) { super(`The review environment does not connect to ${host}`); }
}

export function isolateNetwork(simulator: { http: string; smtpPort: number }): void {
  if (!local(new URL(simulator.http).hostname)) throw new Error('The review simulator must run on this computer');
  const request = globalThis.fetch;
  globalThis.fetch = async (target, init) => {
    const url = new URL(target instanceof Request ? target.url : String(target));
    if (local(url.hostname)) return request(target, init);
    if (url.protocol !== 'https:' || url.port || !(providerHosts as readonly string[]).includes(url.hostname)) throw new ReviewNetworkBlocked(url.hostname);
    return request(`${simulator.http}/provider/${url.hostname}${url.pathname}${url.search}`, target instanceof Request ? new Request(target, init) : init);
  };

  // Every TCP connection of Node, TLS and HTTP included, passes through this method.
  const connect = net.Socket.prototype.connect as (...args: unknown[]) => net.Socket;
  net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
    const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
    const options = (typeof first === 'object' && first ? first : { port: first, host: args[1] }) as { path?: unknown; host?: unknown; port?: unknown };
    const pipe = typeof options.path === 'string' || (typeof first === 'string' && !/^\d+$/.test(first));
    const host = typeof options.host === 'string' && options.host ? options.host : 'localhost';
    if (pipe || local(host)) return connect.apply(this, args);
    if (host === mailServer.address && Number(options.port) === mailServer.port) {
      options.host = '127.0.0.1'; options.port = simulator.smtpPort;
      return connect.apply(this, args);
    }
    process.nextTick(() => this.destroy(new ReviewNetworkBlocked(host)));
    return this;
  } as typeof net.Socket.prototype.connect;

  dgram.Socket.prototype.send = function () { throw new ReviewNetworkBlocked('a UDP address'); } as typeof dgram.Socket.prototype.send;
  dgram.Socket.prototype.connect = function () { throw new ReviewNetworkBlocked('a UDP address'); } as typeof dgram.Socket.prototype.connect;

  // Names are never looked up outside. Node resolves without a JavaScript socket, so this needs its own guard.
  const answer = (name: string, family: 4 | 6): string[] => {
    if (name.replace(/\.$/, '').toLowerCase() === mailServer.host) {
      if (family === 6) return [mailServer.address];
      throw Object.assign(new Error('no IPv4 address'), { code: 'ENODATA' });
    }
    throw new ReviewNetworkBlocked(name);
  };
  const lookup = dns.lookup, lookupPromise = dns.promises.lookup;
  dns.lookup = ((name: string, ...rest: unknown[]) => {
    if (local(name) || net.isIP(name)) return (lookup as (...args: unknown[]) => void)(name, ...rest);
    process.nextTick(rest.at(-1) as (error: Error) => void, new ReviewNetworkBlocked(name));
  }) as typeof dns.lookup;
  dns.promises.lookup = (async (name: string, options: dns.LookupOptions) => {
    if (local(name) || net.isIP(name)) return lookupPromise(name, options);
    throw new ReviewNetworkBlocked(name);
  }) as typeof dns.promises.lookup;
  const refuse = (...args: unknown[]) => { (args.at(-1) as (error: Error) => void)(new ReviewNetworkBlocked(String(args[0]))); };
  const refusePromise = async (name: unknown): Promise<never> => { throw new ReviewNetworkBlocked(String(name)); };
  for (const [target, denied] of [[dns, refuse], [dns.Resolver.prototype, refuse], [dns.promises, refusePromise], [dns.promises.Resolver.prototype, refusePromise]] as const)
    for (const name of ['resolve', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNs', 'resolveTxt', 'resolveSrv', 'resolveSoa', 'resolvePtr', 'resolveNaptr', 'resolveCaa', 'reverse', 'resolve4', 'resolve6'])
      if (name in target) Object.assign(target, { [name]: denied });
  for (const target of [dns.promises, dns.promises.Resolver.prototype])
    Object.assign(target, { resolve4: async (name: string) => answer(name, 4), resolve6: async (name: string) => answer(name, 6) });
  syncBuiltinESMExports();
}

if (process.env.REVIEW_SIMULATOR) isolateNetwork({ http: process.env.REVIEW_SIMULATOR, smtpPort: Number(process.env.REVIEW_SMTP_PORT) });
