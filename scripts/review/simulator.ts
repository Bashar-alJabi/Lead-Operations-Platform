// The only thing the review environment talks to: simulated providers, a mailbox, a scanner and the Arabic review console.
// It listens on this computer only. See docs/review-environment.md.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Database } from '../../src/db.js';
import { consolePage } from './console-page.js';
import { mailServer as mailAddress } from './network.js';
import { mailServer } from './mail-server.js';
import { SimulatedProviders, SimulatorRefusal, type SendResult } from './providers.js';
import { sampleFiles } from './sample-files.js';
import { simulatedScanner } from './scanner.js';

export type Account = { role: string; name: string; email: string; password: string; branch: string | null; note: string };
/** One situation the sample data prepared for the reviewer: who looks at it, which customer, and where. */
export type PreparedCase = { role: 'AGENT' | 'MANAGER' | 'SUPER_ADMIN'; title: string; customer: string | null; look: string };
export type SimulatorOptions = {
  db: Database; folder: string; ports: { http: number; smtp: number; scanner: number };
  /** Where the platform listens, and the address it believes it has. */
  platform: string; publicOrigin: string;
  mail: { key: string; certificate: string; username: string; password: string };
  accounts: () => Promise<Account[]>; cases: () => Promise<PreparedCase[]>; statusDelay?: number; report?: (line: Record<string, unknown>) => void;
};

const sendResults: SendResult[] = ['REJECT', 'UNKNOWN', 'RATE_LIMIT', 'UNDELIVERED'];
const listen = (server: { listen(port: number, host: string, done: () => void): unknown; once(event: 'error', fail: (error: Error) => void): unknown; address(): unknown }, port: number) =>
  new Promise<number>((done, fail) => { server.once('error', fail); server.listen(port, '127.0.0.1', () => done((server.address() as AddressInfo).port)); });
async function received(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) { size += chunk.length; if (size > limit) throw new SimulatorRefusal('Too large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}

export async function startSimulator(options: SimulatorOptions) {
  const { db } = options;
  const providers = await new SimulatedProviders({ db, platform: options.platform, folder: options.folder, statusDelay: options.statusDelay ?? 1500, ...(options.report ? { report: options.report } : {}) }).open();

  /** Everything the console shows. Customers and requests come from the review database, the rest is what the providers received. */
  async function overview() {
    const [lines, customers, forms, bank, cards, accounts, cases] = await Promise.all([
      db`SELECT m.external_sender_id AS "phoneId",m.display_name AS name,b.name AS branch FROM messaging_sender m JOIN integration_connection c ON c.id=m.connection_id
        LEFT JOIN branch b ON b.id=c.branch_id WHERE m.active ORDER BY b.name NULLS FIRST,m.display_name`,
      db`SELECT c.name,substr(c.phone_normalized,2) AS phone,string_agg(DISTINCT b.name,'، ') AS branch,
        (SELECT m.external_sender_id FROM conversation v JOIN lead l2 ON l2.id=v.lead_id JOIN messaging_sender m ON m.id=v.sender_id WHERE l2.contact_id=c.id ORDER BY v.started_at DESC LIMIT 1) AS "phoneId"
        FROM contact c JOIN lead l ON l.contact_id=c.id JOIN branch b ON b.id=l.branch_id WHERE c.phone_normalized IS NOT NULL GROUP BY c.id ORDER BY c.name LIMIT 500`,
      db`SELECT c.id,c.name,b.name AS branch,r.questions,(SELECT string_agg(g.name||CASE WHEN g.status='ACTIVE' THEN '' ELSE ' (موقوفة)' END,'، ') FROM source_campaign_binding s JOIN campaign g ON g.id=s.campaign_id WHERE s.connection_id=c.id AND s.active) AS campaign
        FROM integration_connection c JOIN branch b ON b.id=c.branch_id JOIN source_resource r ON r.connection_id=c.id WHERE c.kind='GENERIC_SOURCE' ORDER BY b.name,c.name`,
      db`SELECT r.id,r.reference,r.amount,r.currency,r.mode,r.created_at AS at,c.name AS customer,b.name AS branch FROM bank_transfer_request r JOIN lead l ON l.id=r.lead_id JOIN contact c ON c.id=l.contact_id
        JOIN branch b ON b.id=r.branch_id JOIN bank_settlement_source s ON s.account_id=r.account_id AND s.active
        WHERE NOT EXISTS(SELECT 1 FROM bank_transfer_confirmation f WHERE f.request_id=r.id) ORDER BY r.created_at DESC LIMIT 50`,
      db`SELECT i.id,c.name AS customer FROM payment_link_intent i JOIN lead l ON l.id=i.lead_id JOIN contact c ON c.id=l.contact_id ORDER BY i.created_at DESC LIMIT 100`,
      options.accounts(), options.cases(),
    ]);
    return { lines, customers, forms: forms.map(({ questions, ...form }) => ({ ...form, fields: (questions as { key: string }[]).map(({ key }) => key) })), bank,
      cards: providers.checkouts.slice(0, 50).map((checkout) => ({ ...checkout, customer: cards.find(({ id }) => id === checkout.intent)?.customer ?? '' })),
      accounts, cases, mail: providers.mail.slice(0, 60).map((mail) => ({ ...mail, text: mail.text.replaceAll(options.publicOrigin, options.platform) })),
      sent: providers.sent.slice(0, 60), nextSends: providers.nextSends, files: Object.keys(sampleFiles) };
  }

  const text = (input: Record<string, unknown>, name: string): string => {
    const value = input[name];
    if (typeof value !== 'string' || !value.trim()) throw new SimulatorRefusal(`${name} is missing`);
    return value.trim();
  };
  const actions: Record<string, (input: Record<string, unknown>) => Promise<unknown>> = {
    message: async (input) => {
      const file = input.file ? sampleFiles[String(input.file)] : undefined;
      if (input.file && !file) throw new SimulatorRefusal('Unknown sample file');
      return providers.customerWrites({ phoneId: text(input, 'phoneId'), phone: text(input, 'phone').replace(/^\+/, ''), text: file ? String(input.text ?? '').trim() : text(input, 'text'),
        ...(input.name ? { name: String(input.name) } : {}), ...(file ? { file } : {}) });
    },
    preference: async (input) => providers.customerPreference({ phoneId: text(input, 'phoneId'), phone: text(input, 'phone').replace(/^\+/, ''), value: input.value === 'resume' ? 'resume' : 'stop' }),
    form: async (input) => providers.submitForm({ connectionId: text(input, 'connectionId'),
      fields: Object.fromEntries(Object.entries(input.fields as Record<string, unknown>).map(([key, value]) => [key, String(value)] as const).filter(([, value]) => value)) }),
    card: async (input) => providers.cardPage(text(input, 'id'), input.result === 'EXPIRED' ? 'EXPIRED' : 'PAID'),
    bank: async (input) => providers.bankNotice({ requestId: text(input, 'id'), ...(input.amount ? { amount: String(input.amount) } : {}), ...(input.settledAt ? { settledAt: String(input.settledAt) } : {}) }),
    'next-send': async (input) => providers.setNextSend(sendResults.find((result) => result === input.result) ?? null),
  };

  const json = (response: ServerResponse, status: number, body: unknown) => response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body));
  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const host = String(request.headers.host ?? ''), url = new URL(request.url ?? '/', `http://${host || 'localhost'}`);
    // Another website open in the same browser must not reach the console, not even through a name that points here.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return void json(response, 403, { error: 'Open the console through 127.0.0.1' });
    if (url.pathname.startsWith('/provider/')) {
      const [, , provider = '', ...rest] = url.pathname.split('/');
      const answer = await providers.answer(provider, request.method ?? 'GET', `/${rest.join('/')}`, url.searchParams, await received(request, 128 * 1024 * 1024), request.headers);
      if (answer === 'DROP') return void request.socket.destroy();
      if ('bytes' in answer) return void response.writeHead(200, { 'content-type': answer.mime, 'content-length': answer.bytes.length }).end(answer.bytes);
      return void response.writeHead(answer.status ?? 200, { 'content-type': 'application/json', ...answer.headers }).end(JSON.stringify(answer.body));
    }
    if (request.method === 'GET' && url.pathname === '/') return void response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" }).end(consolePage(options.platform));
    if (request.method === 'GET' && url.pathname === '/overview') return void json(response, 200, await overview());
    const action = request.method === 'POST' ? actions[url.pathname.replace('/do/', '')] : undefined;
    if (!action) return void json(response, 404, { error: 'Not found' });
    if (request.headers.origin !== `http://${host}` || !String(request.headers['content-type']).startsWith('application/json')) return void json(response, 403, { error: 'Use the console page' });
    await action(JSON.parse((await received(request, 65_536)).toString()) as Record<string, unknown>);
    json(response, 200, { ok: true });
  }

  const http = createServer((request, response) => void handle(request, response).catch((error: unknown) => {
    options.report?.({ event: 'simulator_error', path: String(request.url).split('?')[0], message: error instanceof Error ? error.message : 'unknown' });
    if (!response.headersSent) json(response, error instanceof SimulatorRefusal ? 409 : 500, { error: error instanceof Error ? error.message : 'Failed' });
  }));
  const smtp = mailServer({ host: mailAddress.host, ...options.mail, receive: (mail) => { void providers.receiveMail(mail); } });
  const scanner = simulatedScanner();
  const servers: { close(done: () => void): unknown }[] = [http, smtp, scanner];
  const [httpPort, smtpPort, scannerPort] = await Promise.all([listen(http, options.ports.http), listen(smtp, options.ports.smtp), listen(scanner, options.ports.scanner)]);
  return { providers, ports: { http: httpPort!, smtp: smtpPort!, scanner: scannerPort! },
    async close() {
      await providers.settle();
      (http as Server).closeAllConnections();
      await Promise.all(servers.map((server) => new Promise<void>((done) => server.close(() => done()))));
    } };
}
export type Simulator = Awaited<ReturnType<typeof startSimulator>>;
export const readList = async <T>(file: string): Promise<T[]> => { try { return JSON.parse(await readFile(file, 'utf8')) as T[]; } catch { return []; } };
