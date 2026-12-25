import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sealSecret } from '../src/credentials.js';
import { sha256 } from '../src/security.js';
import { ProviderSendError, type MessagingSendAdapter } from '../src/messaging/providers.js';

// Shared by the messaging fault and lock-order tests. The provider is always simulated; nothing leaves this process.
const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated TEST_DATABASE_URL required');
export const waba = '123456789'; const appSecret = 'synthetic-app-secret';
export const sign = (raw: string) => `sha256=${createHmac('sha256', appSecret).update(raw).digest('hex')}`;

// One branch, one connection and three senders, each serving its own customer.
export async function messagingFixture(t: TestContext) {
  process.env.APP_ORIGIN = 'http://127.0.0.1:5173'; process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  const db = createDatabase(url!); const app = await buildApp(db, { logger: false, globalRateLimitMax: 10000 });
  t.after(async () => { await app.close(); await db.end(); });
  await db.begin(async (tx) => { await tx`SET LOCAL client_min_messages TO warning`;
    await tx`TRUNCATE background_job CASCADE`; await tx`TRUNCATE organization CASCADE`; });
  const id = async (query: PromiseLike<readonly Record<string, unknown>[]>) => (await query)[0]!.id as string;
  const org = await id(db`INSERT INTO organization(name) VALUES('Faults') RETURNING id`);
  const branch = await id(db`INSERT INTO branch(organization_id,name) VALUES(${org},'A') RETURNING id`);
  const otherBranch = await id(db`INSERT INTO branch(organization_id,name) VALUES(${org},'B') RETURNING id`);
  const users: Record<string, { id: string; cookie: string }> = {};
  for (const [name, role, scope] of [['admin','SUPER_ADMIN',null],['manager','MANAGER',branch],['other','MANAGER',otherBranch],['agent','AGENT',branch]] as const) {
    const user = await id(db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash)
      VALUES(${org},${scope},${name},${role},${name + '@faults.test'},'fixture-not-a-login-hash') RETURNING id`);
    const token = randomBytes(32).toString('hex');
    await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${user},${sha256(token)},now()+interval '1 hour')`;
    users[name] = { id: user, cookie: `lop_session=${token}` };
  }
  const campaign = await id(db`INSERT INTO campaign(organization_id,branch_id,name,status,messaging_config)
    VALUES(${org},${branch},'Faults','ACTIVE','{"enabled":true}'::jsonb) RETURNING id`);
  const connection = await id(db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status,config)
    VALUES(${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Faults','CONNECTED',${db.json({ graphVersion: 'v25.0', wabaId: waba })}) RETURNING id`);
  const secret = sealSecret(connection, JSON.stringify({ accessToken: 'synthetic-token', appSecret, verifyToken: 'synthetic-verify' }));
  await db`INSERT INTO connection_secret(connection_id,ciphertext,nonce,auth_tag) VALUES(${connection},${secret.ciphertext},${secret.nonce},${secret.authTag})`;
  const lines: Record<"phone"|"external"|"sender"|"contact"|"lead"|"cv", string>[] = [];
  for (const n of [1, 2, 3]) {
    const phone = `+1555000222${n}`; const external = `1555000111${n}`;
    const sender = await id(db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities)
      VALUES(${org},${connection},${external},${'Sender ' + n},'HEALTHY',true,'{"text":true}'::jsonb) RETURNING id`);
    if (n === 1) await db`UPDATE branch SET default_sender_id=${sender} WHERE id=${branch}`;
    const contact = await id(db`INSERT INTO contact(organization_id,name,phone,phone_normalized) VALUES(${org},${'Customer ' + n},${phone},${phone}) RETURNING id`);
    await db`INSERT INTO messaging_consent(contact_id,channel,status,source) VALUES(${contact},'WHATSAPP','GRANTED','TEST')`;
    const lead = await id(db`INSERT INTO lead(organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id)
      VALUES(${org},${branch},${campaign},${contact},'MANUAL',${users.agent!.id}) RETURNING id`);
    const cv = await id(db`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state)
      VALUES(${lead},${connection},${sender},'WHATSAPP',${phone},'HUMAN',${users.agent!.id},'HUMAN_ACTIVE') RETURNING id`);
    await db`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at)
      VALUES(${cv},${connection},${sender},'INBOUND','CUSTOMER','Opens the reply window',${'wamid.open-' + n},'RECEIVED',now()-interval '1 second')`;
    lines.push({ phone, external, sender, contact, lead, cv });
  }
  let ip = 0; const address = () => `127.0.${Math.floor(++ip / 200)}.${ip % 200 + 1}`;
  const api = (method: 'GET'|'POST'|'PUT', path: string, name?: string, payload?: object) => app.inject({ method, url: path, payload, remoteAddress: address(),
    headers: { origin: process.env.APP_ORIGIN!, ...(name ? { cookie: users[name]!.cookie } : {}) } });
  const post = (raw: string, signature = sign(raw)) => app.inject({ method: 'POST',
    url: `/api/webhooks/messaging/meta/${connection}`, payload: raw, remoteAddress: address(),
    headers: { 'content-type': 'application/json', ...(signature ? { 'x-hub-signature-256': signature } : {}) } });
  const change = (value: object, field = 'messages', sender = lines[0]!.external) =>
    ({ field, value: { messaging_product: 'whatsapp', metadata: { phone_number_id: sender }, ...value } });
  const hook = (changes: unknown[], others: object[] = []) =>
    post(JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: waba, changes }, ...others] }));
  const now = () => String(Math.floor(Date.now() / 1000));
  const text = (extra: object = {}) => ({ id: 'wamid.' + randomUUID(), from: lines[0]!.phone.slice(1), timestamp: now(), type: 'text', text: { body: 'Hello' }, ...extra });
  const write = async (line: number, body = 'Staff reply') => {
    const response = await api('POST', `/api/conversations/${lines[line]!.cv}/messages`, 'agent', { body, idempotencyKey: randomUUID() });
    assert.equal(response.statusCode, 202, response.body); return response.json().id as string;
  };
  const message = async (messageId: string) => (await db`SELECT delivery_state,provider_message_id,last_error_code,attempt_count
    FROM conversation_message WHERE id=${messageId}`)[0]!;
  return { db, app, org, branch, users, campaign, connection, lines, api, post, hook, change, text, now, write, message };
}
export const answer = (work: (input: { body: string; callbackId?: string }) => { providerMessageId: string } | Promise<{ providerMessageId: string }>): MessagingSendAdapter =>
  ({ sendText: async (input) => work(input), sendTemplate: async () => { throw new Error('Not used'); } });
export const fail = (...args: ConstructorParameters<typeof ProviderSendError>) => answer(() => { throw new ProviderSendError(...args); });
export const unknown = () => fail('UNKNOWN', 'PROVIDER_SEND_OUTCOME_UNKNOWN');
export const accept = (seen?: string[]) => answer((input) => { seen?.push(input.body); return { providerMessageId: 'wamid.' + randomUUID() }; });
