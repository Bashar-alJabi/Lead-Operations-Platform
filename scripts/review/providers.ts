import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { openOpaque, openSecret } from '../../src/credentials.js';
import type { Database } from '../../src/db.js';
import type { Mail } from './mail-server.js';
import { simulatedAnswer } from './simulated-answers.js';

export type SendResult = 'REJECT' | 'UNKNOWN' | 'RATE_LIMIT' | 'UNDELIVERED';
type SentMessage = { id: string; at: string; phoneId: string; to: string; kind: string; text: string; status: string; callback?: string };
type Template = { id: string; name: string; language: string; status: string; category: string; components: unknown[] };
type Checkout = { id: string; intent: string; live: boolean; amount: number; currency: string; name: string; at: string; expiresAt: string;
  status: 'open' | 'complete' | 'expired'; paid: boolean; reference: string | null };
type State = { mail: Mail[]; sent: SentMessage[]; templates: Record<string, Template[]>; checkouts: Checkout[]; media: Record<string, string>; nextSends: SendResult[] };
type Outgoing = { to: string; type: string; biz_opaque_callback_data?: string; text?: { body: string };
  template?: { name: string; language: { code: string }; components?: { type: string; parameters?: { text?: string }[] }[] }; [kind: string]: unknown };
export type Answer = { status?: number; headers?: Record<string, string>; body: unknown } | { bytes: Buffer; mime: string } | 'DROP';
export class SimulatorRefusal extends Error {}

const kept = 500;
const digits = (text: string, size: number) => BigInt(`0x${createHash('sha256').update(text).digest('hex').slice(0, 24)}`).toString().slice(0, size);
const seconds = (date: Date | string) => Math.floor(new Date(date).getTime() / 1000);
const refused = (status: number, code: number, message: string): Answer => ({ status, body: { error: { message, code } } });
const sealed = (row: Record<string, unknown>) => ({ ciphertext: row.ciphertext as Buffer, nonce: row.nonce as Buffer, authTag: row.auth_tag as Buffer, keyVersion: row.key_version as number });

/** The two numbers every simulated WhatsApp account has. */
export const phoneIds = (account: string) => [`${account.slice(0, 20)}01`, `${account.slice(0, 20)}02`] as const;

/** Approved from the start in every simulated account, so nobody has to wait for a review to try templates. */
const startingTemplates: [string, string, string][] = [
  // Meta puts this one in every account. It has no variable part, which a connection test needs.
  ['hello_world', 'en_US', 'Hello World. This is a test message from the review environment.'],
  ['welcome', 'ar', 'مرحبًا {{1}}، شكرًا لاهتمامك بدوراتنا. كيف يمكننا مساعدتك؟'],
  ['welcome', 'en', 'Hello {{1}}, thank you for your interest in our courses. How can we help?'],
  ['welcome', 'fr', 'Bonjour {{1}}, merci pour votre intérêt pour nos formations. Comment pouvons-nous vous aider ?'],
  ['offer', 'ar', 'مرحبًا {{1}}، لدينا خصم 10% على الدورات القادمة حتى نهاية الشهر.'],
  ['offer', 'en', 'Hello {{1}}, we have 10% off the next courses until the end of the month.'],
  ['offer', 'fr', 'Bonjour {{1}}, profitez de 10 % de remise sur nos prochaines formations jusqu\'à la fin du mois.'],
  ['assistant_welcome', 'ar', 'مرحبًا {{1}}، معك المساعد الآلي للمركز. اسألني عن الدورات، ويمكنني تحويلك إلى موظف في أي وقت.'],
  ['assistant_welcome', 'en', 'Hello {{1}}, this is the automated assistant of the centre. Ask me about the courses, or ask for a colleague at any time.'],
  ['assistant_welcome', 'fr', 'Bonjour {{1}}, je suis l\'assistant automatique du centre. Posez vos questions sur les formations, ou demandez un conseiller à tout moment.'],
  ['continue_conversation', 'ar', 'مرحبًا {{1}}، نود متابعة محادثتنا السابقة. هل الوقت مناسب لك؟'],
  ['continue_conversation', 'en', 'Hello {{1}}, we would like to continue our conversation. Is this a good time?'],
  ['continue_conversation', 'fr', 'Bonjour {{1}}, nous aimerions reprendre notre échange. Est-ce un bon moment ?'],
];

/**
 * The other side of every connection of the review environment: WhatsApp, the AI provider, card payments and the bank.
 * It answers with the documented shapes, signs its callbacks with the credentials stored in the review database,
 * and never contacts anybody.
 */
export class SimulatedProviders {
  private state: State = { mail: [], sent: [], templates: {}, checkouts: [], media: {}, nextSends: [] };
  private readonly working = new Set<Promise<void>>();
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly options: { db: Database; platform: string; folder: string; statusDelay: number; report?: (line: Record<string, unknown>) => void }) {}

  async open(): Promise<this> {
    await mkdir(resolve(this.options.folder, 'media'), { recursive: true });
    try { this.state = JSON.parse(await readFile(resolve(this.options.folder, 'state.json'), 'utf8')) as State; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    return this;
  }
  private save(): Promise<void> {
    const text = JSON.stringify(this.state), file = resolve(this.options.folder, 'state.json');
    this.saving = this.saving.then(async () => { await writeFile(`${file}.new`, text); await rename(`${file}.new`, file); });
    return this.saving;
  }
  /** Waits for every callback still on its way. */
  async settle(): Promise<void> {
    while (this.working.size) await Promise.all(this.working);
    await this.saving;
  }
  /** Moves everything back in time together with the database, while past days are being prepared. */
  async shift(milliseconds: number): Promise<void> {
    const back = (date: string) => new Date(new Date(date).getTime() - milliseconds).toISOString();
    for (const item of [...this.state.mail, ...this.state.sent]) item.at = back(item.at);
    for (const checkout of this.state.checkouts) { checkout.at = back(checkout.at); checkout.expiresAt = back(checkout.expiresAt); }
    await this.save();
  }

  get mail(): readonly Mail[] { return this.state.mail; }
  get sent(): readonly SentMessage[] { return this.state.sent; }
  get checkouts(): readonly Checkout[] { return this.state.checkouts; }
  get nextSends(): readonly SendResult[] { return this.state.nextSends; }
  async receiveMail(mail: Mail): Promise<void> { this.state.mail = [mail, ...this.state.mail].slice(0, kept); await this.save(); }
  async setNextSend(result: SendResult | null): Promise<void> { if (result) this.state.nextSends.push(result); else this.state.nextSends = []; await this.save(); }

  async answer(host: string, method: string, path: string, query: URLSearchParams, body: Buffer, headers: Record<string, unknown>): Promise<Answer> {
    const token = String(headers.authorization ?? '').replace(/^\S+ /, '');
    if (!token) return refused(401, 190, 'Missing token');
    // Lets a reviewer see what a wrong credential looks like.
    if (/invalid/i.test(token)) return host === 'graph.facebook.com' ? refused(401, 190, 'Invalid token') : { status: 401, body: { error: { type: 'invalid_request_error', code: 'invalid_api_key' } } };
    if (host === 'graph.facebook.com') return this.whatsApp(method, path.replace(/^\/v\d+\.\d+\//, ''), query, body, headers);
    if (host === 'lookaside.fbsbx.com') return this.mediaFile(path.slice(1));
    if (host === 'api.openai.com') return this.assistant(method, path, body);
    if (host === 'api.stripe.com') return this.cards(method, path, body, token);
    return { status: 404, body: {} };
  }

  private async mediaFile(id: string): Promise<Answer> {
    const mime = this.state.media[id];
    return mime ? { bytes: await readFile(resolve(this.options.folder, 'media', id)), mime } : refused(404, 100, 'Unknown media');
  }
  private async storeMedia(bytes: Buffer, mime: string): Promise<string> {
    const id = digits(randomUUID(), 16);
    await writeFile(resolve(this.options.folder, 'media', id), bytes);
    this.state.media[id] = mime;
    await this.save();
    return id;
  }

  private async whatsApp(method: string, path: string, query: URLSearchParams, body: Buffer, headers: Record<string, unknown>): Promise<Answer> {
    if (path === 'app/uploads') return { body: { id: `upload:${randomBytes(12).toString('hex')}` } };
    if (path.startsWith('upload:')) return { body: { h: `4::${randomBytes(18).toString('hex')}` } };
    const [id = '', edge = ''] = path.split('/');
    if (method === 'GET' && edge === 'phone_numbers') return { body: { data: phoneIds(id).map((phone, index) => ({ id: phone,
      display_phone_number: `+33 1 99 00 ${digits(phone, 4).replace(/(..)(..)/, '$1 $2')}`, verified_name: index ? 'Reserve line' : 'Main line', quality_rating: 'GREEN' })) } };
    if (edge === 'message_templates') return this.templateCatalogue(method, id, body);
    if (method === 'POST' && edge === 'media') {
      const form = await new Response(new Uint8Array(body), { headers: { 'content-type': String(headers['content-type']) } }).formData();
      const file = form.get('file');
      return file instanceof Blob ? { body: { id: await this.storeMedia(Buffer.from(await file.arrayBuffer()), String(form.get('type'))) } } : refused(400, 100, 'File missing');
    }
    if (method === 'POST' && edge === 'messages') return this.acceptMessage(id, JSON.parse(body.toString()) as Outgoing);
    if (method === 'GET' && !edge && query.has('phone_number_id')) {
      const file = await this.mediaFile(id);
      return typeof file === 'object' && 'bytes' in file ? { body: { id, url: `https://lookaside.fbsbx.com/${id}`, mime_type: file.mime, file_size: file.bytes.length } } : file;
    }
    return refused(404, 100, 'Not simulated');
  }

  private async templateCatalogue(method: string, account: string, body: Buffer): Promise<Answer> {
    const templates = this.state.templates[account] ??= startingTemplates.map(([name, language, text]) => ({ id: digits(`${account}:${name}:${language}`, 15),
      name, language, status: 'APPROVED', category: name === 'offer' ? 'MARKETING' : 'UTILITY',
      components: [{ type: 'BODY', text, ...(text.includes('{{1}}') ? { example: { body_text: [['Sam']] } } : {}) }] }));
    if (method === 'GET') {
      // A template sent for approval is approved the next time the platform asks.
      const data = structuredClone(templates);
      for (const template of templates) if (template.status === 'PENDING') template.status = 'APPROVED';
      await this.save();
      return { body: { data } };
    }
    const input = JSON.parse(body.toString()) as Omit<Template, 'id' | 'status'>;
    if (templates.some(({ name, language }) => name === input.name && language === input.language)) return refused(400, 2388024, 'Template already exists');
    const template = { id: digits(randomUUID(), 15), name: input.name, language: input.language, status: 'PENDING', category: input.category, components: input.components };
    templates.push(template);
    await this.save();
    return { body: { id: template.id, status: template.status, category: template.category } };
  }

  private async acceptMessage(phoneId: string, input: Outgoing): Promise<Answer> {
    const next = this.state.nextSends.shift();
    if (next === 'REJECT') { await this.save(); return refused(400, 131026, 'Message undeliverable'); }
    if (next === 'RATE_LIMIT') { await this.save(); return { status: 429, headers: { 'retry-after': '20' }, body: { error: { code: 130429, message: 'Rate limit hit' } } }; }
    const media = input[input.type] as { caption?: string } | undefined;
    const text = input.type === 'text' ? input.text!.body : input.type === 'template'
      ? `${input.template!.name} (${input.template!.language.code}) ${(input.template!.components ?? []).flatMap(({ parameters }) => (parameters ?? []).map((item) => item.text ?? '')).filter(Boolean).join(' · ')}`.trim()
      : media?.caption ?? '';
    const message: SentMessage = { id: `wamid.${randomBytes(16).toString('hex')}`, at: new Date().toISOString(), phoneId, to: input.to, kind: input.type, text, status: 'accepted',
      ...(input.biz_opaque_callback_data ? { callback: input.biz_opaque_callback_data } : {}) };
    // Nobody can know from outside whether such a message left. Its delivery callbacks do not come either.
    if (next === 'UNKNOWN') message.status = 'unknown';
    this.state.sent = [message, ...this.state.sent].slice(0, kept);
    await this.save();
    if (next === 'UNKNOWN') return 'DROP';
    this.later(async () => {
      for (const status of next === 'UNDELIVERED' ? ['sent', 'failed'] : ['sent', 'delivered', 'read']) {
        await delay(this.options.statusDelay);
        await this.callback(phoneId, 'messages', { statuses: [{ id: message.id, status, timestamp: String(seconds(new Date())), recipient_id: message.to,
          ...(message.callback ? { biz_opaque_callback_data: message.callback } : {}), ...(status === 'failed' ? { errors: [{ code: 131026, title: 'Message undeliverable' }] } : {}) }] });
        message.status = status;
      }
      await this.save();
    });
    return { body: { messaging_product: 'whatsapp', contacts: [{ input: message.to, wa_id: message.to }], messages: [{ id: message.id }] } };
  }
  private later(run: () => Promise<void>): void {
    const work: Promise<void> = run().catch((error: unknown) => this.options.report?.({ event: 'callback_failed', message: error instanceof Error ? error.message : 'unknown' }))
      .finally(() => this.working.delete(work));
    this.working.add(work);
  }

  /** Signs and sends one WhatsApp callback, exactly as the provider does. */
  private async callback(phoneId: string, field: string, value: Record<string, unknown>): Promise<void> {
    const [line] = await this.options.db`SELECT c.id,c.config,s.* FROM messaging_sender m JOIN integration_connection c ON c.id=m.connection_id
      JOIN connection_secret s ON s.connection_id=c.id WHERE m.external_sender_id=${phoneId}`;
    if (!line) throw new SimulatorRefusal('This number is not connected to the platform');
    const { appSecret } = JSON.parse(openSecret(line.id as string, sealed(line))) as { appSecret: string };
    const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: line.config.wabaId, changes: [{ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: phoneId }, ...value } }] }] });
    await this.post(`/api/webhooks/messaging/meta/${line.id}`, raw, { 'x-hub-signature-256': `sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}` });
  }
  private async post(path: string, body: string, headers: Record<string, string>): Promise<void> {
    const response = await fetch(this.options.platform + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body });
    const answer = await response.text();
    if (!response.ok) throw new SimulatorRefusal(`${response.status} ${answer.slice(0, 200)}`);
  }

  /** A message the customer writes. `phone` has digits only, with the country code. */
  async customerWrites(input: { phoneId: string; phone: string; name?: string; text: string; file?: { bytes: Buffer; mime: string } }): Promise<string> {
    if (!/^[1-9]\d{7,14}$/.test(input.phone)) throw new SimulatorRefusal('The phone number needs its country code and digits only');
    const kind = input.file ? input.file.mime.startsWith('image/') ? 'image' : input.file.mime.startsWith('audio/') ? 'audio' : input.file.mime.startsWith('video/') ? 'video' : 'document' : 'text';
    const id = `wamid.${randomBytes(16).toString('hex')}`;
    const content = input.file ? { id: await this.storeMedia(input.file.bytes, input.file.mime), mime_type: input.file.mime,
      sha256: createHash('sha256').update(input.file.bytes).digest('hex'), ...(input.text && kind !== 'audio' ? { caption: input.text } : {}) } : { body: input.text };
    await this.callback(input.phoneId, 'messages', { contacts: [{ profile: { name: input.name ?? input.phone }, wa_id: input.phone }],
      messages: [{ id, from: input.phone, timestamp: String(seconds(new Date())), type: kind, [kind]: content }] });
    return id;
  }
  /** The official "stop promotions" control inside WhatsApp, not a written message. */
  async customerPreference(input: { phoneId: string; phone: string; value: 'stop' | 'resume' }): Promise<void> {
    await this.callback(input.phoneId, 'user_preferences', { user_preferences: [{ wa_id: input.phone, category: 'marketing_messages', value: input.value, timestamp: seconds(new Date()) }] });
  }

  async submitForm(input: { connectionId: string; fields: Record<string, string>; eventId?: string }): Promise<void> {
    const [form] = await this.options.db`SELECT s.* FROM connection_secret s JOIN integration_connection c ON c.id=s.connection_id WHERE c.id=${input.connectionId} AND c.kind='GENERIC_SOURCE'`;
    if (!form) throw new SimulatorRefusal('Unknown form');
    await this.signedForm(input.connectionId, openSecret(input.connectionId, sealed(form)), 'intake', { eventId: input.eventId ?? randomUUID(), fields: input.fields });
  }
  async signedForm(connectionId: string, secret: string, purpose: 'test' | 'intake', content: unknown): Promise<void> {
    const raw = JSON.stringify(content), at = String(seconds(new Date()));
    const signature = createHmac('sha256', Buffer.from(secret, 'hex')).update(`lead-operations.generic-source:${purpose}:v1\n${connectionId}\n${at}\n`).update(raw).digest('hex');
    await this.post(`/api/webhooks/sources/generic/${connectionId}/${purpose === 'test' ? 'test' : 'leads'}`, raw, { 'x-source-timestamp': at, 'x-source-signature': `v1=${signature}` });
  }

  private assistant(method: string, path: string, body: Buffer): Answer {
    if (method === 'GET' && path === '/v1/models') return { body: { object: 'list', data: ['review-assistant', 'review-assistant-small'].map((id) => ({ id, object: 'model', created: 1_700_000_000, owned_by: 'review' })) } };
    if (method !== 'POST' || path !== '/v1/responses') return { status: 404, body: { error: { code: 'not_found' } } };
    const request = JSON.parse(body.toString()) as { model: string; input: { content: string }[]; text: { format: { name: string } } };
    const text = JSON.stringify(simulatedAnswer(request.text.format.name, JSON.parse(request.input[1]!.content) as Parameters<typeof simulatedAnswer>[1]));
    return { body: { id: `resp_${randomBytes(12).toString('hex')}`, object: 'response', status: 'completed', model: request.model,
      output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }] } };
  }

  private async cards(method: string, path: string, body: Buffer, key: string): Promise<Answer> {
    const live = key.includes('_live_');
    if (path === '/v1/balance') return { body: { object: 'balance', livemode: live } };
    if (path === '/v1/account') return { body: { object: 'account', id: `acct_${digits(key, 16)}`, country: 'FR', default_currency: 'eur', charges_enabled: true, capabilities: { card_payments: 'active' } } };
    if (path.startsWith('/v1/country_specs/')) return { body: { object: 'country_spec', id: path.slice(18), supported_payment_currencies: ['eur', 'usd', 'aed', 'try'], supported_payment_methods: ['card'] } };
    if (path.startsWith('/v1/webhook_endpoints/')) {
      const id = path.slice(22), [endpoint] = await this.options.db`SELECT id,callback_url,last_signed_at,ciphertext,nonce,auth_tag,key_version FROM payment_webhook WHERE external_endpoint_id=${id} AND ciphertext IS NOT NULL`;
      // The platform trusts a callback address only after one signed event arrived there. This is the test event a provider sends on request.
      if (endpoint && !endpoint.last_signed_at) this.later(() => this.cardEvent(endpoint, `test:${id}`, 'customer.created', live, { object: 'customer', id: `cus_${digits(id, 14)}` }));
      return { body: { object: 'webhook_endpoint', id, livemode: live, url: endpoint?.callback_url ?? null, status: 'enabled', enabled_events: ['*'] } };
    }
    if (path === '/v1/checkout/sessions' && method === 'POST') {
      const form = new URLSearchParams(body.toString()), intent = form.get('client_reference_id')!;
      const existing = this.state.checkouts.find((checkout) => checkout.intent === intent);
      const checkout: Checkout = existing ?? { id: `cs_${live ? 'live' : 'test'}_${randomBytes(16).toString('hex')}`, intent, live, amount: Number(form.get('line_items[0][price_data][unit_amount]')),
        currency: form.get('line_items[0][price_data][currency]')!, name: form.get('line_items[0][price_data][product_data][name]')!, at: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(), status: 'open', paid: false, reference: null };
      if (!existing) { this.state.checkouts = [checkout, ...this.state.checkouts]; await this.save(); }
      return { body: this.session(checkout) };
    }
    const checkout = this.state.checkouts.find(({ id }) => path === `/v1/checkout/sessions/${id}`);
    return checkout ? { body: this.session(checkout) } : { status: 404, body: { error: { type: 'invalid_request_error', code: 'resource_missing' } } };
  }
  private session(checkout: Checkout) {
    return { object: 'checkout.session', id: checkout.id, mode: 'payment', livemode: checkout.live, status: checkout.status, payment_status: checkout.paid ? 'paid' : 'unpaid',
      amount_total: checkout.amount, currency: checkout.currency, client_reference_id: checkout.intent, metadata: { platform_intent_id: checkout.intent }, expires_at: seconds(checkout.expiresAt),
      payment_intent: checkout.reference, url: checkout.status === 'open' ? `https://checkout.stripe.com/c/pay/${checkout.id}` : null };
  }
  /** What the customer does on the card page. The platform hears of it only through the signed callback. */
  async cardPage(id: string, result: 'PAID' | 'EXPIRED'): Promise<void> {
    const checkout = this.state.checkouts.find((item) => item.id === id);
    if (!checkout) throw new SimulatorRefusal('Unknown payment page');
    if (checkout.status === 'open') Object.assign(checkout, result === 'PAID' ? { status: 'complete', paid: true, reference: `pi_${randomBytes(12).toString('hex')}` } : { status: 'expired' });
    else if (checkout.paid !== (result === 'PAID')) throw new SimulatorRefusal(`This payment page is already ${checkout.status}`);
    await this.save();
    const [webhook] = await this.options.db`SELECT w.id,w.ciphertext,w.nonce,w.auth_tag,w.key_version FROM payment_webhook w JOIN payment_link_intent i ON i.webhook_id=w.id WHERE i.id=${checkout.intent}`;
    if (!webhook?.ciphertext) throw new SimulatorRefusal('The payment connection has no callback');
    await this.cardEvent(webhook, `${id}:${result}`, result === 'PAID' ? 'checkout.session.completed' : 'checkout.session.expired', checkout.live, this.session(checkout));
  }
  private async cardEvent(webhook: Record<string, unknown>, seed: string, type: string, livemode: boolean, object: unknown): Promise<void> {
    const at = seconds(new Date()), raw = JSON.stringify({ object: 'event', id: `evt_${digits(seed, 20)}`, type, livemode, created: at, data: { object } });
    const signature = createHmac('sha256', openOpaque(`payment-webhook:${webhook.id}`, sealed(webhook))).update(`${at}.${raw}`).digest('hex');
    await this.post(`/api/webhooks/payments/stripe/${webhook.id}`, raw, { 'stripe-signature': `t=${at},v1=${signature}` });
  }

  /** A signed notice from the bank that money arrived. Amount and date may differ from the request, as in real life. */
  async bankNotice(input: { requestId: string; amount?: string; settledAt?: string; transactionId?: string }): Promise<void> {
    const [request] = await this.options.db`SELECT r.reference,r.amount,r.currency,r.mode,r.account_identifier,s.id AS source_id,s.ciphertext,s.nonce,s.auth_tag,s.key_version
      FROM bank_transfer_request r JOIN bank_settlement_source s ON s.account_id=r.account_id AND s.active WHERE r.id=${input.requestId}`;
    if (!request) throw new SimulatorRefusal('This account has no automatic bank notice');
    const transactionId = input.transactionId ?? `TX${digits(randomUUID(), 14)}`, at = seconds(new Date());
    const raw = JSON.stringify({ eventId: `EV${digits(randomUUID(), 14)}`, transactionId, mode: request.mode, accountIdentifier: request.account_identifier, reference: request.reference,
      amount: input.amount ?? request.amount, currency: request.currency, settledAt: new Date(input.settledAt ?? Date.now()).toISOString(), status: 'SETTLED' });
    const signature = createHmac('sha256', openOpaque(`bank-source:${request.source_id}`, sealed(request))).update(`${at}.${raw}`).digest('hex');
    await this.post(`/api/webhooks/bank-settlements/${request.source_id}`, raw, { 'x-bank-signature': `t=${at},v1=${signature}` });
  }
}
