// The sample company of the review environment: three branches, their staff, their campaigns and about three weeks of work.
// Everything is done through the platform's own addresses and its own background work, so every record is one the platform would make.
// Runs once, before the environment is ready. All names, numbers and amounts are invented.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { emptyAIBehaviorPolicy } from '../../src/ai/behavior-policy.js';
import { emptyKnowledge } from '../../src/ai/knowledge.js';
import { emptyAIOperationalConfig } from '../../src/ai/operational-config.js';
import { emptyQualification } from '../../src/ai/qualification.js';
import { createDatabase } from '../../src/db.js';
import { mailServer } from './network.js';
import { phoneIds } from './providers.js';
import { sampleFiles } from './sample-files.js';
import { finishWork, letTimePass, Person } from './seed-tools.js';
import { reviewServer } from './server.js';
import { publicOrigin, reviewFiles, reviewMailbox, reviewSettings } from './settings.js';
import { startSimulator, type Account, type PreparedCase } from './simulator.js';

const hour = 60, day = 24 * hour;
const settings = reviewSettings(), platform = `http://127.0.0.1:${settings.ports.app}`;
// Known to this process only: the running environment has no way to create a second organization.
process.env.BOOTSTRAP_TOKEN = settings.bootstrapToken;
const db = createDatabase();
await mkdir(reviewFiles.media, { recursive: true });
const simulator = await startSimulator({ db, folder: reviewFiles.simulator, ports: { http: settings.ports.http, smtp: settings.ports.smtp, scanner: settings.ports.scanner }, platform, publicOrigin,
  mail: reviewMailbox(settings), accounts: async () => [], cases: async () => [], statusDelay: 0 });
const { providers } = simulator;
// The request limits protect real people from floods. This one process does weeks of work in minutes, so it gets a limit of its own.
const server = await reviewServer(db, settings.ports.app, { logger: false, globalRateLimitMax: 1_000_000, rateLimitKeyGenerator: () => randomUUID() });
await server.listen({ host: '127.0.0.1', port: settings.ports.app });

const work = () => finishWork(db, providers);
const people: Person[] = [];
/** Sign-ins last twelve hours, so after a longer time everybody signs in again. */
async function later(minutes: number): Promise<void> {
  await work();
  await letTimePass(db, providers, minutes);
  if (minutes >= 6 * hour) for (const person of people) await person.signIn();
}
const step = (name: string) => process.stdout.write(`${JSON.stringify({ at: new Date().toISOString(), event: 'preparing', step: name })}\n`);

// ---------------------------------------------------------------------------------------------- the organization and its people

const accounts: Account[] = [], cases: PreparedCase[] = [];
step('organization');
const admin = new Person(platform, publicOrigin, 'نادر الخطيب', 'admin@review.example');
await admin.does('POST', '/api/setup/bootstrap', { token: settings.bootstrapToken, organizationName: 'مركز الأفق للتدريب (بيانات تجريبية)', name: admin.name, email: admin.email, password: admin.password });
await admin.signIn();
people.push(admin);
accounts.push({ role: 'SUPER_ADMIN', name: admin.name, email: admin.email, password: admin.password, branch: null, note: 'يرى كل الفروع' });
await admin.does('PUT', '/api/identity/email', { name: 'بريد المركز', host: mailServer.host, port: mailServer.port, secure: false, username: 'review', password: settings.mailPassword, fromAddress: 'noreply@review.example' });
await admin.does('POST', '/api/identity/email/test');

async function invited(by: Person, role: 'MANAGER' | 'AGENT', name: string, mailbox: string, branch: { id: string; name: string }, note: string, capacity?: number): Promise<Person> {
  const person = new Person(platform, publicOrigin, name, `${mailbox}@review.example`);
  person.id = (await by.does('POST', '/api/users', { branchId: branch.id, role, name, email: person.email, ...(capacity ? { capacity } : {}) })).id as string;
  await work();
  const link = providers.mail.find((mail) => mail.to === person.email && mail.text.includes('invite='));
  const token = /invite=([A-Za-z0-9_-]+)/.exec(link?.text ?? '')?.[1];
  if (!token) throw new Error(`No invitation reached ${person.email}`);
  await person.does('POST', '/api/auth/invitations/accept', { token, password: person.password });
  await person.signIn();
  people.push(person);
  accounts.push({ role, name, email: person.email, password: person.password, branch: branch.name, note });
  return person;
}
type Branch = { id: string; name: string; manager: Person; phoneId: string; senderId: string; templates: Record<string, string> };
async function branch(name: string, timezone: string, managerName: string, mailbox: string, waba: string, note: string): Promise<Branch> {
  const id = (await admin.does('POST', '/api/branches', { name, timezone })).id as string;
  const manager = await invited(admin, 'MANAGER', managerName, mailbox, { id, name }, note);
  const connection = (await manager.does('POST', '/api/messaging/connections', { name: `واتساب ${name}`, branchId: id, config: { wabaId: waba, graphVersion: 'v25.0' },
    credentials: { accessToken: `review-token-${waba}`, appSecret: randomBytes(16).toString('hex'), verifyToken: randomBytes(16).toString('hex') } })).id as string;
  await manager.does('POST', `/api/messaging/connections/${connection}/test`);
  await manager.does('POST', `/api/messaging/connections/${connection}/templates/sync`);
  const templates = Object.fromEntries(((await manager.does('GET', `/api/messaging/connections/${connection}/templates?limit=100`)).items as { id: string; name: string; language: string }[])
    .map((template) => [`${template.name}:${template.language}`, template.id]));
  const [phoneId] = phoneIds(waba);
  const sender = async () => ((await admin.does('GET', `/api/messaging/connections/${connection}/senders`)).items as { id: string; version: number; external_sender_id: string }[]).find((item) => item.external_sender_id === phoneId)!;
  const { id: senderId } = await sender();
  await manager.does('POST', `/api/messaging/connections/${connection}/test-send`, { senderId, templateId: templates['hello_world:en_US'], recipient: '+33700000001', recipientConfirmed: true, idempotencyKey: randomUUID() });
  await work();
  await manager.does('PATCH', `/api/messaging/senders/${senderId}`, { version: (await sender()).version, operatorEnabled: true });
  await manager.does('PUT', `/api/messaging/branches/${id}/default-sender`, { version: (await manager.does('GET', `/api/messaging/branches/${id}/default-sender`)).sender_version, senderId });
  return { id, name, manager, phoneId, senderId, templates };
}

step('branches and staff');
const paris = await branch('فرع باريس', 'Europe/Paris', 'ليلى منصور', 'paris.manager', '100200300400', 'ابدأ مراجعة دور المدير هنا');
const dubai = await branch('فرع دبي', 'Asia/Dubai', 'عمر الشامي', 'dubai.manager', '200300400500', 'لا يرى بيانات باريس');
const istanbul = await branch('فرع إسطنبول', 'Europe/Istanbul', 'دينا قاسم', 'istanbul.manager', '300400500600', 'فرع صغير بأوقات إرسال محددة');
const karim = await invited(paris.manager, 'AGENT', 'كريم عوض', 'paris.agent', paris, 'ابدأ مراجعة دور الموظف هنا', 60);
const huda = await invited(paris.manager, 'AGENT', 'هدى سالم', 'paris.agent2', paris, 'موظف ثانٍ في الفرع نفسه', 60);
const rana = await invited(paris.manager, 'AGENT', 'رنا فهد', 'paris.agent3', paris, 'لديه عمل مفتوح، لتجربة مغادرة موظف', 60);
const samir = await invited(paris.manager, 'AGENT', 'سمير حداد', 'paris.former', paris, 'حساب موقوف. لا يستطيع الدخول', 60);
const mona = await invited(dubai.manager, 'AGENT', 'منى زيدان', 'dubai.agent', dubai, 'توزيع حسب الأداء', 60);
const tariq = await invited(dubai.manager, 'AGENT', 'طارق نصار', 'dubai.agent2', dubai, 'توزيع حسب الأداء', 60);
const bilal = await invited(istanbul.manager, 'AGENT', 'بلال أمين', 'istanbul.agent', istanbul, 'توزيع بالتناوب', 40);

// ----------------------------------------------------------------------------------------------------------------- payments

type Method = { id: string; account: string; accountId: string };
async function bankAccount(at: Branch, currencies: string[], identifier: string, notices: boolean): Promise<Method> {
  const { manager } = at, account = await manager.does('POST', '/api/payments/bank-accounts', { name: `حساب ${at.name}`, branchId: at.id, mode: 'LIVE', beneficiary: 'مركز الأفق للتدريب (تجريبي)', accountIdentifier: identifier,
    bankName: 'بنك تجريبي', instructions: 'اكتب المرجع في خانة البيان', currencies, active: true, reason: 'حساب استقبال الفرع' });
  if (notices) await manager.does('POST', `/api/payments/bank-accounts/${account.id}/sources`, { description: 'إشعارات البنك التجريبي', secret: randomBytes(32).toString('hex'), trustedSourceApproved: true });
  const method = await manager.does('POST', '/api/payments/methods', { name: 'تحويل بنكي', branchId: at.id, connectionId: account.id, currencies, active: true, agents: { mode: 'ALL', ids: [] }, campaigns: { mode: 'ALL', ids: [] }, reason: 'طريقة دفع الفرع' });
  return { id: method.id as string, account: identifier, accountId: account.id as string };
}
step('payment methods');
const parisBank = await bankAccount(paris, ['EUR'], 'FR00 REVIEW 0001', true), dubaiBank = await bankAccount(dubai, ['AED', 'EUR'], 'AE00 REVIEW 0002', false);
const cards = await paris.manager.does('POST', '/api/payments/connections', { name: 'بطاقات باريس', provider: 'STRIPE', branchId: paris.id, config: { mode: 'LIVE' }, credentials: { apiKey: `sk_live_${randomBytes(18).toString('hex')}` } });
await paris.manager.does('POST', `/api/payments/connections/${cards.id}/test`, { version: 1, inspectOptions: true });
{
  const root = `/api/payments/connections/${cards.id}/webhooks`, version = async () => (await paris.manager.does('GET', root)).items as { id: string; version: number; connection_version?: number }[];
  const [{ version: connectionVersion }] = await db`SELECT version FROM integration_connection WHERE id=${cards.id as string}` as unknown as [{ version: number }];
  const webhook = await paris.manager.does('POST', root, { connectionVersion, reason: 'استقبال نتائج الدفع' });
  await paris.manager.does('POST', `${root}/${webhook.id}/configure`, { version: webhook.version, endpointId: `we_${randomBytes(12).toString('hex')}`, signingSecret: `whsec_${randomBytes(24).toString('hex')}`, reason: 'استقبال نتائج الدفع' });
  await paris.manager.does('POST', `${root}/${webhook.id}/test`, { version: (await version()).find(({ id }) => id === webhook.id)!.version, connectionVersion });
  await work();
}
const parisCards = (await paris.manager.does('POST', '/api/payments/methods', { name: 'بطاقة بنكية', branchId: paris.id, connectionId: cards.id, currencies: ['EUR'], active: true, agents: { mode: 'ALL', ids: [] }, campaigns: { mode: 'ALL', ids: [] }, reason: 'طريقة دفع الفرع' })).id as string;

// ---------------------------------------------------------------------------------------------------------------- campaigns

type Campaign = { id: string; branch: Branch; name: string };
async function campaign(at: Branch, name: string, sourceKind: string, routingMethod: string, agents: Person[], options: { ai?: boolean; draft?: boolean; payments?: 'TEST' | 'LIVE'; before?: (id: string) => Promise<void> } = {}): Promise<Campaign> {
  const { manager } = at, id = (await manager.does('POST', '/api/campaigns', { branchId: at.id, name, sourceKind, routingMethod })).id as string;
  for (const agent of agents) await manager.does('PUT', `/api/campaigns/${id}/agents`, { agentId: agent.id });
  const { version } = (await manager.does('GET', `/api/campaigns/${id}`)).campaign;
  await manager.does('PATCH', `/api/campaigns/${id}`, { version, name, sourceKind, routingMethod, messagingEnabled: true, aiEnabled: options.ai ?? false, ...(options.payments ? { paymentWorkflow: options.payments } : {}),
    conversion: { type: 'PAYMENT_CONFIRMED' } });
  for (const language of ['ar', 'en', 'fr']) for (const template of ['welcome', 'continue_conversation', 'offer', ...options.ai ? ['assistant_welcome'] : []])
    await manager.does('PUT', `/api/messaging/campaigns/${id}/templates/${at.templates[`${template}:${language}`]}`, { version: 0, bound: true });
  await options.before?.(id);
  if (!options.draft) await manager.does('POST', `/api/campaigns/${id}/activate`);
  return { id, branch: at, name };
}
/** A website form that signs what it sends, connected to one campaign, with the customer's own permission answers. */
async function websiteForm(at: Branch, name: string, campaignId: string): Promise<string> {
  const { manager } = at, root = `/api/sources/campaigns/${campaignId}`;
  const form = await manager.does('POST', '/api/sources/generic/connections', { branchId: at.id, name, reason: 'نموذج الموقع' });
  await providers.signedForm(form.id as string, form.signingSecret as string, 'test', { testId: randomUUID() });
  const keys = ['name', 'phone', 'email', 'contact_permission', 'marketing_permission'];
  await manager.does('PUT', `/api/sources/generic/connections/${form.id}/schema`, { version: 0, connectionVersion: 1, keys, reason: 'حقول النموذج' });
  const [resource] = await db`SELECT id FROM source_resource WHERE connection_id=${form.id as string}`;
  const binding = await manager.does('POST', `${root}/bindings`, { connectionId: form.id, formId: resource!.id, requestId: randomUUID(), connectionVersion: 1, active: true,
    externalCampaignId: null, externalAdSetId: null, externalAdId: null, reason: 'ربط النموذج بالحملة' });
  const yes = [{ source: 'yes', target: 'GRANTED' }, { source: 'no', target: 'REVOKED' }];
  await manager.does('PUT', `${root}/bindings/${binding.id}/mapping`, { bindingVersion: 1, connectionVersion: 1, resourceVersion: 1, version: 0, status: 'PUBLISHED', reason: 'مطابقة الحقول', entries: [
    { sourceKey: 'name', kind: 'CONTACT_NAME', transform: 'TEXT', optionMap: [] }, { sourceKey: 'phone', kind: 'CONTACT_PHONE', transform: 'TEXT', optionMap: [] }, { sourceKey: 'email', kind: 'CONTACT_EMAIL', transform: 'TEXT', optionMap: [] },
    { sourceKey: 'contact_permission', kind: 'REPLY_PERMISSION', transform: 'TEXT', optionMap: yes }, { sourceKey: 'marketing_permission', kind: 'MARKETING_PERMISSION', transform: 'TEXT', optionMap: yes }] });
  return form.id as string;
}

step('campaigns');
let parisForm = '', summerForm = '';
await campaign(paris, 'دورة اللغة الفرنسية - نموذج الموقع', 'GENERIC_SOURCE', 'ROUND_ROBIN', [karim, huda, samir], { before: async (id) => { parisForm = await websiteForm(paris, 'نموذج موقع باريس', id); } });
const summer = await campaign(paris, 'مخيم الصيف - موقوفة مؤقتًا', 'GENERIC_SOURCE', 'MANUAL', [karim, huda], { before: async (id) => { summerForm = await websiteForm(paris, 'نموذج مخيم الصيف', id); } });
const [level, goal] = await Promise.all((['المستوى الحالي', 'الهدف من الدورة'] as const).map(async (label, at) => (await admin.does('POST', '/api/fields', { scope: 'GLOBAL', key: ['level', 'goal'][at], label, fieldType: at ? 'TEXT' : 'SINGLE_SELECT',
  valueMode: 'MANUAL', options: at ? [] : [['beginner', 'مبتدئ'], ['middle', 'متوسط'], ['advanced', 'متقدم']].map(([value, name]) => ({ value, label: name, active: true })), validation: {} })).id as string));
const desk = await campaign(paris, 'التحضير للجامعة - إدخال يدوي', 'MANUAL', 'MANUAL', [karim, huda, rana, samir], { payments: 'LIVE', before: async (id) => {
  for (const [position, field] of [level, goal].entries()) await paris.manager.does('PUT', `/api/campaigns/${id}/fields/${field}`, { active: true, position, requiredStage: 'NONE', visibleToAgent: true, editableByAgent: true,
    visibleToManager: true, editableByManager: true, showInTable: true, showInDetails: true, filterable: true, usableByAutomation: true, usableByAi: true });
  await paris.manager.does('PUT', `/api/ai/campaigns/${id}/qualification`, { version: 0, reason: 'أسئلة التأهيل', definition: { ...emptyQualification(), enabled: true, questions: [
    { id: randomUUID(), prompt: 'ما مستواك الحالي؟', fieldId: level, required: true }, { id: randomUUID(), prompt: 'ما هدفك من الدورة؟', fieldId: goal, required: true }] } });
} });
await campaign(paris, 'حملة الخريف - مسودة', 'MANUAL', 'MANUAL', [], { draft: true });
const business = await campaign(dubai, 'دورات الأعمال', 'MANUAL', 'PERFORMANCE', [mona, tariq], { payments: 'LIVE', before: async (id) => { await dubai.manager.does('PUT', `/api/campaigns/${id}/performance-routing`,
  { version: 0, lookbackDays: 30, minimumSamples: 2, responseWeight: 70, followUpWeight: 30, fallbackMethod: 'ROUND_ROBIN', reason: 'التوزيع حسب سرعة الرد والمتابعة' }); } });
const design = await campaign(istanbul, 'دورات التصميم', 'MANUAL', 'ROUND_ROBIN', [bilal]);

// ------------------------------------------------------------------------------------------------- what people do every day

type Lead = { id: string; name: string; phone: string; at: Branch };
let numbers = 0;
const nextPhone = () => `3375550${String(numbers += 1).padStart(4, '0')}`;
const agreed = { reply: true, marketing: false, evidence: 'وافق العميل على التواصل خلال زيارة الفرع' };
async function entered(to: Campaign, name: string, options: { agent?: Person; phone?: string; email?: string; permission?: typeof agreed | null; by?: Person } = {}): Promise<Lead> {
  const manager = options.by ?? to.branch.manager, phone = options.phone ?? nextPhone(), permission = options.permission === undefined ? agreed : options.permission;
  const lead = await manager.does('POST', '/api/leads', { requestId: randomUUID(), branchId: to.branch.id, campaignId: to.id, contact: { name, phone: `+${phone}`, ...(options.email ? { email: options.email } : {}) }, ...(permission ? { permission } : {}) });
  if (!lead.id) throw new Error(`No file was opened for ${name}: ${JSON.stringify(lead)}`);
  if (options.agent) await assigned(manager, lead.id as string, options.agent);
  return { id: lead.id as string, name, phone, at: to.branch };
}
async function assigned(manager: Person, id: string, agent: Person): Promise<void> {
  const [lead] = await db`SELECT version FROM lead WHERE id=${id}`;
  await manager.does('POST', `/api/leads/${id}/assignment`, { version: lead!.version, agentId: agent.id, reason: 'توزيع العمل' });
}
async function submitted(form: string, at: Branch, name: string, options: { phone?: string; email?: string; contact?: 'yes' | 'no'; marketing?: 'yes' | 'no' } = {}): Promise<Lead | null> {
  const phone = options.phone ?? nextPhone();
  await providers.submitForm({ connectionId: form, fields: { name, phone: `+${phone}`, email: options.email ?? `client${phone.slice(-4)}@example.com`, ...(options.contact ? { contact_permission: options.contact } : {}), ...(options.marketing ? { marketing_permission: options.marketing } : {}) } });
  await work();
  const [lead] = await db`SELECT l.id FROM lead l JOIN contact c ON c.id=l.contact_id WHERE c.phone_normalized=${`+${phone}`} AND l.branch_id=${at.id} ORDER BY l.created_at DESC LIMIT 1`;
  return lead ? { id: lead.id as string, name, phone, at } : null;
}
const ownerOf = async (lead: Lead): Promise<Person> => { const [row] = await db`SELECT assigned_agent_id AS id FROM lead WHERE id=${lead.id}`; return people.find(({ id }) => id === row!.id) ?? lead.at.manager; };
async function talk(lead: Lead, by?: Person): Promise<string> {
  const [open] = await db`SELECT id FROM conversation WHERE lead_id=${lead.id} AND state<>'CLOSED' ORDER BY started_at DESC LIMIT 1`;
  return (open?.id ?? (await (by ?? await ownerOf(lead)).does('POST', `/api/leads/${lead.id}/conversations`)).id) as string;
}
async function says(lead: Lead, text: string, options: { file?: string } = {}): Promise<void> {
  await providers.customerWrites({ phoneId: lead.at.phoneId, phone: lead.phone, name: lead.name, text, ...(options.file ? { file: sampleFiles[options.file]! } : {}) });
  await work();
}
async function replies(lead: Lead, text: string, by?: Person): Promise<void> {
  const person = by ?? await ownerOf(lead);
  await person.does('POST', `/api/conversations/${await talk(lead, person)}/messages`, { body: text, idempotencyKey: randomUUID() });
  await work();
}
async function welcomes(lead: Lead, by?: Person, template = 'welcome:ar'): Promise<void> {
  const person = by ?? await ownerOf(lead);
  await person.does('POST', `/api/conversations/${await talk(lead, person)}/messages`, { templateId: lead.at.templates[template], templateParameters: [lead.name.split(' ')[0]], idempotencyKey: randomUUID() });
  await work();
}
async function followsUp(lead: Lead, minutes: number, note: string, priority: 'LOW' | 'NORMAL' | 'HIGH' = 'NORMAL'): Promise<string> {
  return (await (await ownerOf(lead)).does('POST', `/api/leads/${lead.id}/followups`, { dueAt: new Date(Date.now() + minutes * 60_000).toISOString(), note, priority })).id as string;
}
async function completes(followUp: string, by: Person, outcome: string): Promise<void> {
  const [row] = await db`SELECT version FROM follow_up WHERE id=${followUp}`;
  await by.does('PATCH', `/api/followups/${followUp}`, { version: row!.version, status: 'COMPLETED', outcome });
}
async function asksForTransfer(lead: Lead, method: Method, amount: string, currency: string, acknowledged?: string[]): Promise<string> {
  return (await (await ownerOf(lead)).does('POST', `/api/leads/${lead.id}/bank-transfers`, { requestId: randomUUID(), methodId: method.id, methodVersion: 1, amount, currency, ...(acknowledged ? { acknowledged } : {}) })).id as string;
}
async function confirms(lead: Lead, request: string, method: Method): Promise<void> {
  const [row] = await db`SELECT reference,amount::text,currency FROM bank_transfer_request WHERE id=${request}`;
  await lead.at.manager.does('POST', `/api/leads/${lead.id}/bank-transfers/${request}/confirm`, { transactionId: `TX-${randomUUID().slice(0, 12)}`, accountIdentifier: method.account, reference: row!.reference, amount: row!.amount, currency: row!.currency,
    settledAt: new Date().toISOString(), reason: 'ظهر المبلغ في كشف الحساب', bankVerified: true });
  await work();
}
async function asksForCard(lead: Lead, amount: string): Promise<string> {
  const id = (await (await ownerOf(lead)).does('POST', `/api/leads/${lead.id}/payment-link-requests`, { requestId: randomUUID(), methodId: parisCards, methodVersion: 1, amount, currency: 'EUR' })).id as string;
  await work();
  return id;
}
async function paysByCard(intent: string): Promise<void> { await providers.cardPage(providers.checkouts.find((checkout) => checkout.intent === intent)!.id, 'PAID'); await work(); }
const lifecycle = async (lead: Lead, state: 'OPEN' | 'CLOSED' | 'ARCHIVED') => { await lead.at.manager.does('POST', `/api/leads/${lead.id}/lifecycle`, { lifecycle: state }); };
async function sendingHours(at: Branch, sendingWindow: { start: string; end: string } | null): Promise<void> {
  const path = `/api/messaging/branches/${at.id}/policy`;
  await at.manager.does('PUT', path, { version: (await at.manager.does('GET', path)).version, sendingWindow });
}
/** One ordinary enquiry: a question, an answer after some minutes, sometimes more. */
async function enquiry(lead: Lead, lines: [question: string, waitMinutes: number, answer: string][]): Promise<void> {
  for (const [question, wait, answer] of lines) { await says(lead, question); await later(wait); await replies(lead, answer); await later(7); }
}

// --------------------------------------------------------------------------------------------------------- three weeks ago

step('three weeks ago');
const price: [string, number, string] = ['مرحبًا، كم سعر الدورة؟', 6, 'أهلًا بك. سعر الدورة 450 يورو وتشمل المواد.'];
const start: [string, number, string] = ['متى تبدأ الدورة القادمة؟', 12, 'تبدأ يوم الاثنين القادم، والدوام مساءً.'];
{
  const old = [await entered(desk, 'سامي الأشقر', { agent: samir }), await entered(desk, 'هالة النجار', { agent: karim }), await entered(desk, 'جورج خوري', { agent: huda })];
  await enquiry(old[0]!, [price]); await enquiry(old[1]!, [price, start]); await enquiry(old[2]!, [start]);
  const paid = await asksForTransfer(old[1]!, parisBank, '450.00', 'EUR');
  await later(2 * hour);
  await confirms(old[1]!, paid, parisBank);
  const card = await asksForCard(old[2]!, '450.00');
  await later(40);
  await paysByCard(card);
}
// This customer paid in Dubai long ago and is moved to Paris later. Paris must be warned without seeing the amount.
const first = await entered(business, 'نور البيطار', { agent: mona }), known = nextPhone();
{
  await enquiry(first, [['أريد التسجيل في دورة الإدارة', 9, 'أهلًا بك. الرسوم 1800 درهم.']]);
  const paid = await asksForTransfer(first, dubaiBank, '1800.00', 'AED');
  await later(3 * hour);
  await confirms(first, paid, dubaiBank);
  await lifecycle(first, 'CLOSED');
  for (const [name, agent, wait] of [['فادي سرور', mona, 5], ['لمى حيدر', tariq, 48], ['وليد جابر', mona, 8], ['سارة عيسى', tariq, 65]] as const) {
    const lead = await entered(business, name, { agent, ...(name === 'فادي سرور' ? { phone: known } : {}) });
    await enquiry(lead, [['هل توجد دورة مسائية؟', wait, 'نعم، أيام الأحد والثلاثاء.']]);
    await completes(await followsUp(lead, wait > 20 ? 60 : 300, 'تأكيد الموعد'), agent, 'أكد العميل الموعد');
  }
}
await later(8 * day);

// ------------------------------------------------------------------------------------------------------------ last two weeks

step('two weeks ago');
const formLeads: Lead[] = [];
for (const [name, marketing] of [['ماري دوبوا', 'yes'], ['خالد زهران', 'no'], ['ريم الصباغ', 'yes'], ['أنطوان لوران', 'no'], ['دانة الراشد', 'no'], ['مازن شاهين', 'no']] as const)
  formLeads.push((await submitted(parisForm, paris, name, { contact: 'yes', marketing }))!);
for (const [at, lead] of formLeads.entries()) { await welcomes(lead); await later(9); if (at < 4) await enquiry(lead, [at % 2 ? start : price]); }
for (const name of ['إلياس فرح', 'جنى مراد', 'تالا سعد']) await enquiry(await entered(design, name), [['ما مدة الدورة؟', 15, 'ثمانية أسابيع، مرتين في الأسبوع.']]);

// One of the staff leaves. Their open work goes to a review list or to somebody else, and the history stays.
{
  const left = await entered(desk, 'بشار الدالي', { agent: samir });
  await enquiry(left, [price]);
  const preview = await paris.manager.does('GET', `/api/users/${samir.id}/deactivation`);
  await paris.manager.does('PATCH', `/api/users/${samir.id}/status`, { active: false, workPlan: { strategy: 'TARGET', targetId: huda.id, reason: 'انتهى عقد العمل', scopeVersion: preview.scopeVersion } });
  people.splice(people.indexOf(samir), 1);
}
const former = await entered(desk, 'غسان نعمة', { agent: karim });
await enquiry(former, [price]);
await lifecycle(former, 'CLOSED');
await later(6 * day);

// ----------------------------------------------------------------------------------------------------------------- last week

step('last week');
await paris.manager.does('POST', `/api/campaigns/${summer.id}/deactivate`);
for (const name of ['زياد حمدان', 'كلير مارتان', 'أمل درويش']) await submitted(summerForm, paris, name, { contact: 'yes' });

const refused = await entered(desk, 'منير الحلبي', { agent: karim });
await enquiry(refused, [price]);
await says(refused, 'من فضلكم توقفوا عن مراسلتي نهائيًا');
const lifted = await entered(desk, 'سوسن عبود', { agent: huda });
await enquiry(lifted, [start]);
await entered(business, lifted.name, { agent: tariq, phone: lifted.phone, by: admin }); // both branches know this customer
await says(lifted, 'لا أريد أي رسائل منكم بعد الآن');

const delayed = await entered(desk, 'إيهاب فارس', { agent: karim });
await enquiry(delayed, [price]);
const quiet = await entered(desk, 'لين قباني', { agent: karim });
await enquiry(quiet, [price, start]);
const overdue = await entered(desk, 'باسل العلي', { agent: karim });
await enquiry(overdue, [start]);
await later(3 * day);

// ------------------------------------------------------------------------------------------------------- yesterday and before

step('the last two days');
await followsUp(overdue, 5 * hour, 'الاتصال لتأكيد التسجيل', 'HIGH');
await says(quiet, 'هل ما زال هناك مكان؟');
const early = await entered(desk, 'عبير منصور', { agent: huda });
await enquiry(early, [price]);
// Written yesterday while the provider was limiting traffic, and still waiting when the sending hours ended. It is never sent by itself the next day.
await says(delayed, 'هل يمكن الدفع على دفعتين؟');
await providers.setNextSend('RATE_LIMIT');
await replies(delayed, 'نعم، يمكن الدفع على دفعتين.');
{
  const time = Number(new Date().toLocaleString('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit' }));
  await sendingHours(paris, time >= 12 && time < 17 ? { start: '02:00', end: '03:00' } : { start: '14:00', end: '15:00' });
  await later(20);
  await work();
  await sendingHours(paris, null);
}
await later(30 * hour);

step('today');
const today: Record<string, Lead> = {};
async function prepared(role: PreparedCase['role'], title: string, customer: Lead | string | null, look: string): Promise<void> {
  cases.push({ role, title, customer: customer && typeof customer === 'object' ? customer.name : customer, look });
}

// For the agent.
const waiting = formLeads.find((_, at) => at === 0)!;
for (const lead of formLeads.slice(0, 2)) await assigned(paris.manager, lead.id, karim).catch((error: unknown) => { if (!String(error).includes('409')) throw error; });
await says(waiting, 'شكرًا. هل يمكنني زيارة الفرع غدًا؟');
await prepared('AGENT', 'عميل ينتظر ردك', waiting, '«لوحة العمل»، ثم «محادثات تحتاج موظفًا». يظهر وقت الانتظار، والأقدم أولًا');
await prepared('AGENT', 'عميل ينتظر منذ أكثر من 24 ساعة', quiet, 'يوضح مربع الكتابة أن الرد يحتاج قالبًا معتمدًا');
await prepared('AGENT', 'رسالة تأخرت حتى انتهت ساعات الإرسال', delayed, 'لم تُرسل أمس، والنص محفوظ مع السبب. أنت تقرر ما يلي');
await prepared('AGENT', 'عميل طلب عدم التواصل', refused, 'لا يمكن الإرسال، والسبب ظاهر قبل الكتابة');
const unknownPermission = await entered(desk, 'رامي توما', { agent: karim, permission: null });
await prepared('AGENT', 'لا إذن مسجل بالتواصل', unknownPermission, 'السبب ظاهر، ومن يستطيع تسجيل الإذن');
await prepared('AGENT', 'متابعة متأخرة', overdue, '«مهامي»، ثم «متأخرة». أكملها أو غيّر موعدها');
today.future = await entered(desk, 'ندى سليمان', { agent: karim });
await enquiry(today.future, [price]);
await followsUp(today.future, 3 * hour, 'إرسال تفاصيل المواعيد');
await prepared('AGENT', 'متابعة قريبة، وأسئلة تأهيل لم تُجب', today.future, 'ملف العميل، ثم «التأهيل»');

today.failed = await entered(desk, 'هشام عزام', { agent: karim });
await says(today.failed, 'أرسلوا لي العنوان من فضلكم');
await providers.setNextSend('REJECT');
await replies(today.failed, 'العنوان: 12 شارع التجربة، باريس.');
await prepared('AGENT', 'رسالة رفضها واتساب', today.failed, 'السبب ظاهر على الرسالة، ويمكن الإرسال من جديد');
today.unknown = await entered(desk, 'عادل بركات', { agent: karim });
await says(today.unknown, 'هل استلمتم أوراقي؟');
await providers.setNextSend('UNKNOWN');
await replies(today.unknown, 'نعم، وصلت الأوراق كاملة.');
await prepared('AGENT', 'رسالة نتيجتها غير معروفة', today.unknown, 'لا تُعاد تلقائيًا، حتى لا تصل للعميل مرتين. يراجعها المدير');
today.media = await entered(desk, 'جمانة رزق', { agent: karim });
await says(today.media, 'هذه صورة الهوية', { file: 'صورة' });
await says(today.media, '', { file: 'ملف PDF' });
await says(today.media, 'وهذا ملف آخر', { file: 'ملف PDF مصاب (تجريبي)' });
await prepared('AGENT', 'صورة وملفات من العميل', today.media, 'يُفتح الملف السليم، ويُمنع الملف المصاب');

today.open = await entered(desk, 'فراس كنعان', { agent: karim });
await says(today.open, 'أرسلوا لي بيانات التحويل');
await asksForTransfer(today.open, parisBank, '450.00', 'EUR');
await prepared('AGENT', 'طلب دفع مفتوح بالمبلغ نفسه', today.open, 'ملف العميل، ثم «الدفع والتسجيل». أنشئ طلبًا آخر بمبلغ 450 يورو. يظهر تنبيه، ويمكنك المتابعة');
await lifecycle(first, 'OPEN');
{
  const [file] = await db`SELECT version FROM lead WHERE id=${first.id}`;
  await admin.does('POST', `/api/leads/${first.id}/branch-transfers`, { version: file!.version, branchId: paris.id, campaignId: desk.id, agentId: karim.id, reason: 'انتقل العميل إلى باريس' });
}
today.returning = { ...first, at: paris };
await says(today.returning, 'انتقلت إلى باريس وأريد التسجيل هنا');
await prepared('AGENT', 'عميل منقول له سجل مالي في فرع آخر', today.returning, 'ملف العميل، ثم «الدفع والتسجيل». أنشئ طلب دفع. يظهر تنبيه دون مبلغ أو اسم الفرع');

// For the manager.
await providers.customerWrites({ phoneId: paris.phoneId, phone: nextPhone(), name: 'رقم جديد', text: 'مرحبًا، رأيت إعلانكم وأريد معلومات' });
await work();
await prepared('MANAGER', 'رسالة من رقم غير معروف', 'رقم جديد', '«لوحة الفرع»، ثم «رسائل تنتظر الربط بعميل»');
await says(former, 'مرحبًا، أريد العودة إلى الدورة');
await prepared('MANAGER', 'رسالة من عميل أُغلق ملفه', former, '«رسائل تنتظر الربط بعميل». تفتح خطوة واحدة الملف وتلحق الرسالة به');
today.ambiguous = await entered(desk, 'نسرين غانم', { agent: huda });
await enquiry(today.ambiguous, [price]);
await says(today.ambiguous, 'ممكن توقفوا الرسائل شوي؟ أنا بالعمل');
await prepared('MANAGER', 'طلب إيقاف غير واضح', today.ambiguous, 'ملف العميل، ثم «المحادثات». يتوقف الإرسال الآلي حتى تقرر: كل الرسائل، أو التسويق فقط، أو لم يطلب التوقف');
await prepared('MANAGER', 'تسجيل إذن التواصل', unknownPermission, 'ملف العميل، ثم «المحادثات»، ثم «تعديل الإذن». الدليل والمصدر مطلوبان');
for (const name of ['سعاد حرب', 'أيمن قدور', 'لورا بونيه', 'حسام ناصيف']) await entered(desk, name);
await prepared('MANAGER', 'عملاء بلا موظف', 'سعاد حرب وثلاثة غيره', '«العملاء المحتملون». اختر الأربعة ووزعهم معًا. تظهر نتيجة كل عميل');
for (const name of ['مروان عطا', 'شيرين جاد', 'أنور صقر']) { const lead = await entered(desk, name, { agent: rana }); await says(lead, 'أريد معرفة المواعيد'); await followsUp(lead, day, 'إرسال المواعيد'); }
await prepared('MANAGER', 'مغادرة موظف لديه عمل مفتوح', 'رنا فهد', '«الفريق»، ثم إيقاف الحساب. اختر من يستلم العمل');
today.transfer = await entered(desk, 'تمارا يونس', { agent: huda });
await says(today.transfer, 'حولت المبلغ اليوم');
await asksForTransfer(today.transfer, parisBank, '900.00', 'EUR');
await prepared('MANAGER', 'تحويل ينتظر التأكيد', today.transfer, 'ملف العميل، ثم «الدفع والتسجيل». طابقه مع كشف البنك ثم أكده، أو أرسل إشعار البنك من هذه الصفحة');
{
  const wrong = await asksForTransfer(early, parisBank, '450.00', 'EUR');
  await later(5);
  await providers.bankNotice({ requestId: wrong, amount: '400.00' });
  await work();
  today.late = await entered(desk, 'يزن الأتاسي', { agent: huda });
  await says(today.late, 'دفعت قبل أن ترسلوا الطلب');
  const before = await asksForTransfer(today.late, parisBank, '450.00', 'EUR');
  await providers.bankNotice({ requestId: before, settledAt: new Date(Date.now() - 2 * 86_400_000).toISOString() });
  await work();
}
await prepared('MANAGER', 'تحويل بمبلغ مختلف', early, '«التحليلات»، ثم «مراجعة التحويلات البنكية». يظهر المبلغ الحقيقي ولا يُسجل دفعًا');
await prepared('MANAGER', 'تحويل أقدم من الطلب', today.late!, '«التحليلات»، ثم «مراجعة التحويلات البنكية». يظهر التاريخ الحقيقي ولا يُسجل دفعًا');
await prepared('MANAGER', 'طلبات أثناء إيقاف الحملة', 'زياد حمدان واثنان غيره', '«الحملات»، ثم «مخيم الصيف». فعّلها ثم تابع الطلبات المنتظرة');
{
  const phone = nextPhone();
  await entered(desk, 'شادي مطر', { agent: karim, phone, email: 'shadi@example.com' });
  await entered(desk, 'لبنى مطر', { agent: karim, email: 'lubna@example.com' });
  await submitted(parisForm, paris, 'مطر', { phone, email: 'lubna@example.com', contact: 'yes' });
}
await prepared('MANAGER', 'هوية تحتاج مراجعة', 'مطر', '«لوحة الفرع»، ثم «طلبات لم تصبح عملاء بعد». الهاتف لعميل والبريد لعميل آخر، ولا يدمجهما النظام');
today.closing = await entered(desk, 'أسيل حجازي', { agent: huda });
await enquiry(today.closing, [price]);
await followsUp(today.closing, 2 * day, 'السؤال عن القرار');
await prepared('MANAGER', 'إغلاق ملف له محادثة ومتابعة', today.closing, 'قبل الإغلاق تظهر المحادثات والمتابعات التي ستنتهي');

// The assistant answers from published knowledge only, says what it is, and hands over to a person.
step('assistant');
const aiConnection = (await admin.does('POST', '/api/ai/connections', { name: 'المساعد الآلي (محاكاة)', branchId: paris.id, provider: 'OPENAI', credential: `review_${randomBytes(18).toString('hex')}`, reason: 'مساعد فرع باريس' })).id as string;
await admin.does('POST', `/api/ai/connections/${aiConnection}/test`, { version: 1 });
const profiles: Record<string, string> = {};
for (const [task, name] of [['CONVERSATION', 'محادثة العملاء'], ['SUMMARIZATION', 'تلخيص المحادثات'], ['CLASSIFICATION', 'تصنيف الرسائل'], ['ANALYSIS', 'أسئلة التشغيل']] as const)
  profiles[task] = (await admin.does('POST', '/api/ai/profiles', { connectionId: aiConnection, name, task, modelId: 'review-assistant', maxOutputTokens: 1000, active: true, reason: 'إعداد المساعد' })).id as string;
const disclosure = 'معك المساعد الآلي للمركز';
const assistant = await campaign(paris, 'دورة الإنجليزية - مساعد آلي', 'MANUAL', 'ROUND_ROBIN', [karim], { ai: true, before: async (id) => {
  const root = `/api/ai/campaigns/${id}`, { manager } = paris, reason = 'إعداد المساعد', knowledge = emptyKnowledge();
  knowledge.sections.description = 'دورة لغة إنجليزية عامة للكبار، حضوريًا في فرع باريس.';
  knowledge.sections.prices = 'سعر الدورة 390 يورو، ويشمل المواد والاختبار النهائي.';
  knowledge.sections.schedules = 'تبدأ الدورة يوم الاثنين الأول من كل شهر. المواعيد من السادسة إلى الثامنة مساءً.';
  knowledge.sections.registration = 'يتم التسجيل في الفرع أو عبر موظف خدمة العملاء.';
  knowledge.faqs = [{ question: 'هل توجد شهادة؟', answer: 'نعم، يحصل كل متدرب على شهادة حضور.' }];
  await manager.does('PUT', `${root}/knowledge/draft`, { version: 0, content: knowledge, reason });
  await manager.does('POST', `${root}/knowledge/publish`, { version: 1, requestId: randomUUID(), reason });
  await manager.does('PUT', `${root}/configuration`, { version: 0, reason, definition: { ...emptyAIOperationalConfig(), profiles, language: { supported: ['ar', 'en', 'fr'], preferred: 'ar', detect: true }, tone: 'ودود ومختصر', handoffTargetId: karim.id, handoffSlaMinutes: 30 } });
  await manager.does('PUT', `${root}/behavior-policy`, { version: 0, reason, definition: { ...emptyAIBehaviorPolicy(), formality: 'مهذب', disclosure: { mode: 'FIRST_AI_MESSAGE', text: disclosure },
    handoff: { initialContactWithoutAgent: true, transitionMessage: 'سأحولك الآن إلى أحد الزملاء.', misunderstandingLimit: 2 }, returningContact: { closedConversation: 'REOPEN_EXISTING', closedLead: 'REVIEW' } } });
  await manager.does('PUT', `${root}/tool-policy`, { version: 0, reason, definition: { allowedTools: ['sendConversationMessage', 'requestHumanHandoff'] } });
  await manager.does('PUT', `${root}/initial-message`, { version: 0, reason, definition: { templateId: paris.templates['assistant_welcome:ar'], bodyParameters: ['بك'], headerParameter: null, urlParameter: null } });
} });
for (const capability of ['CUSTOMER_INFERENCE', 'CUSTOMER_DISPATCH', 'COPILOT', 'SIMULATION']) {
  const { contextHash } = await admin.does('GET', `/api/ai/campaigns/${assistant.id}/runtime`);
  await admin.does('PUT', `/api/ai/campaigns/${assistant.id}/runtime/${capability}`, { version: 0, enabled: true, contextHash, expiresAt: new Date(Date.now() + 25 * 86_400_000).toISOString(), requestsPerHour: 500, tokensPerHour: 1_000_000, concurrency: 2, reason: 'موافقة للمراجعة بمزود محاكى' });
}
today.assistant = await entered(assistant, 'سليم داود');
await work();
await says(today.assistant, 'كم سعر الدورة؟');
await says(today.assistant, 'ومتى تبدأ؟');
await prepared('AGENT', 'محادثة يجيب عنها المساعد', today.assistant, 'أجاب من المعرفة المنشورة. يمكنك استلام المحادثة منه');
today.handoff = await entered(assistant, 'وفاء كرم');
await work();
await says(today.handoff, 'أريد التحدث مع موظف');
await prepared('AGENT', 'تسليم من المساعد إلى موظف', today.handoff, 'يظهر سبب التسليم والمهلة');

// For the Super Admin.
// A branch cannot open a file for somebody only another branch knows. It is told that a check is needed, and nothing about the other branch.
await paris.manager.does('POST', '/api/leads', { requestId: randomUUID(), branchId: paris.id, campaignId: desk.id, contact: { name: 'فادي سرور', phone: `+${known}` }, permission: agreed });
await prepared('SUPER_ADMIN', 'عميل يعرفه فرع آخر', 'فادي سرور', '«العمليات»، ثم «مراجعة المطابقة». القرار لك لأن العميل مسجل في فرع دبي');
await prepared('SUPER_ADMIN', 'متابعة التحويلات البنكية', null, '«التحليلات»، ثم «مراجعة التحويلات البنكية». قارن مع كشف البنك ونزّل القائمة');
await prepared('SUPER_ADMIN', 'رفع رفض التواصل', lifted, 'لا يستطيعه المدير. يحتاج موافقة جديدة موثقة');
await prepared('SUPER_ADMIN', 'موافقات تشغيل المساعد', assistant.name, '«العمليات»، ثم «الحملات». أربع قدرات موافق عليها واثنتان لا');
await prepared('SUPER_ADMIN', 'سجل التدقيق', 'سمير حداد', '«سجل التدقيق». ابحث عن إيقاف الحساب ونقل العمل');
await prepared('SUPER_ADMIN', 'أداء الفروع والموظفين', business.name, '«التحليلات». سرعة رد الموظف تُحسب من استلامه، وانتظار العميل مقياس منفصل');
const broken = (await admin.does('POST', '/api/messaging/connections', { name: 'واتساب المركز - رمز منتهٍ', config: { wabaId: '900800700600', graphVersion: 'v25.0' }, credentials: { accessToken: 'review-invalid-token', appSecret: randomBytes(16).toString('hex'), verifyToken: randomBytes(16).toString('hex') } })).id as string;
await admin.ask('POST', `/api/messaging/connections/${broken}/test`);
await prepared('SUPER_ADMIN', 'ربط متعطل', 'واتساب المركز - رمز منتهٍ', '«التكاملات»، ثم «الاتصالات التي عليها تنبيه». السبب والخطوة المطلوبة ظاهران');
await admin.does('POST', '/api/users', { branchId: istanbul.id, role: 'AGENT', name: 'سلمى رائد', email: 'istanbul.agent2@review.example', capacity: 40 });
await prepared('SUPER_ADMIN', 'دعوة لم تُقبل بعد', 'سلمى رائد', '«الفروع والفريق»، ثم «المستخدمون». افتح رابط الدعوة من «البريد الوارد» في هذه الصفحة');
await work();

// Set last, so the sample data is the same at any time of day.
await sendingHours(istanbul, { start: '09:00', end: '20:00' });
await prepared('MANAGER', 'أوقات إرسال محددة', istanbul.name, 'الرسائل التلقائية تنتظر الوقت المسموح في هذا الفرع');

await writeFile(reviewFiles.accounts, JSON.stringify(accounts, null, 1));
await writeFile(reviewFiles.cases, JSON.stringify(cases, null, 1));
step('done');
await server.close();
await simulator.close();
await db.end();
