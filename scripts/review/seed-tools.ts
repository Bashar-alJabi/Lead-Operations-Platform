// What the sample data is made with: signed-in people, the background work, and a clock that can move the past back.
import { randomBytes } from 'node:crypto';
import type { Database } from '../../src/db.js';
import { processOneAutomationExecution, processOneAutomationMatch } from '../../src/automation.js';
import { processOneAICustomerProposal } from '../../src/ai/customer-worker.js';
import { processOneAICustomerSend } from '../../src/ai/customer-send.js';
import { processOneAIFollowupFinalization, processOneAIFollowupSchedule } from '../../src/ai/followup-schedule.js';
import { processOneAIFollowupSend } from '../../src/ai/followup-send.js';
import { processOneAIHandoffSummary } from '../../src/ai/handoff-summary.js';
import { processOneAIHumanHandoff } from '../../src/ai/customer-handoff.js';
import { processOneAIInitialContact } from '../../src/ai/initial-contact.js';
import { processOneAIQualificationAction } from '../../src/ai/customer-qualification.js';
import { configuredAIRuntime } from '../../src/ai/runtime-authorization.js';
import { processOneConversationAttentionNotification } from '../../src/conversation-attention-notifications.js';
import { processOneFollowUpNotification } from '../../src/follow-up-notifications.js';
import { processOneIdentityEmailJob, sendNotificationSmtp } from '../../src/identity-email.js';
import { processOneLeadAttentionNotification } from '../../src/lead-attention-notifications.js';
import { processOneInboundAttachment } from '../../src/media/inbound-worker.js';
import { processOnePendingDeliveryEvent } from '../../src/messaging/delivery-events.js';
import { processOneInboundEvent } from '../../src/messaging/inbound-events.js';
import { processOneContactPreference } from '../../src/messaging/marketing-stop.js';
import { processOneMessagingJob } from '../../src/messaging/send-worker.js';
import { processOneNotificationEmail } from '../../src/notification-email-dispatch.js';
import { processOneEmailPublication } from '../../src/notification-email-outbox.js';
import { processOneOperationalNotification } from '../../src/operational-notifications.js';
import { processOneBankSettlement } from '../../src/payments/bank-worker.js';
import { processOnePaymentReceipt } from '../../src/payments/confirmation-worker.js';
import { processOnePaymentDispatch } from '../../src/payments/dispatch-worker.js';
import { processOneIndependentPaymentRead } from '../../src/payments/independent-read-worker.js';
import { processOneSourceEvaluation } from '../../src/sources/evaluation.js';
import { processOneSourceIntake } from '../../src/sources/intake.js';
import type { SimulatedProviders } from './providers.js';

type Answer = Record<string, any>;

/** Somebody who works in the platform and does everything through its own addresses, with the same checks as in a browser. */
export class Person {
  id = '';
  private cookie = '';
  readonly password = `Review-${randomBytes(9).toString('base64url')}`;
  constructor(private readonly platform: string, private readonly origin: string, readonly name: string, readonly email: string) {}
  async ask(method: string, path: string, body?: unknown): Promise<{ status: number; body: Answer }> {
    const answer = await fetch(`${this.platform}${path}`, { method, headers: { origin: this.origin, cookie: this.cookie, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const cookie = answer.headers.getSetCookie()[0];
    if (cookie) this.cookie = cookie.split(';')[0]!;
    const text = await answer.text();
    return { status: answer.status, body: (text ? JSON.parse(text) : {}) as Answer };
  }
  /** The sample data stops at the first refusal nobody planned, instead of leaving a gap that looks like a fault later. */
  async does(method: string, path: string, body?: unknown): Promise<Answer> {
    const { status, body: answer } = await this.ask(method, path, body);
    if (status >= 300) throw new Error(`${this.email} ${method} ${path} was refused: ${status} ${JSON.stringify(answer).slice(0, 300)}`);
    return answer;
  }
  async signIn(): Promise<void> { this.cookie = ''; await this.does('POST', '/api/auth/login', { email: this.email, password: this.password }); }
}

/** Does all the background work there is, in the order the real workers would find it. */
export async function finishWork(db: Database, providers: SimulatedProviders): Promise<void> {
  const runtime = await configuredAIRuntime(db);
  const steps: (() => Promise<unknown>)[] = [
    () => processOneIdentityEmailJob(db), () => processOneSourceEvaluation(db), () => processOneSourceIntake(db),
    () => processOneInboundEvent(db), () => processOnePendingDeliveryEvent(db), () => processOneContactPreference(db), () => processOneInboundAttachment(db),
    () => processOneAIInitialContact(db, runtime), () => processOneAICustomerProposal(db, { runtime }), () => processOneAIQualificationAction(db, runtime),
    () => processOneAIHumanHandoff(db, runtime), () => processOneAICustomerSend(db, runtime), () => processOneAIFollowupSchedule(db),
    () => processOneAIFollowupSend(db, runtime), () => processOneAIFollowupFinalization(db), () => processOneAIHandoffSummary(db, { runtime }),
    () => processOneMessagingJob(db), () => processOnePaymentDispatch(db), () => processOnePaymentReceipt(db), () => processOneIndependentPaymentRead(db), () => processOneBankSettlement(db),
    () => processOneAutomationMatch(db), () => processOneAutomationExecution(db),
    () => processOneConversationAttentionNotification(db), () => processOneFollowUpNotification(db), () => processOneLeadAttentionNotification(db), () => processOneOperationalNotification(db),
    () => processOneEmailPublication(db), () => processOneNotificationEmail(db, sendNotificationSmtp)];
  for (let round = 0, busy = true; busy; round += 1) {
    if (round > 500) throw new Error('The background work does not end');
    busy = false;
    for (const step of steps) if (await step()) busy = true;
    await providers.settle();
  }
}

/**
 * Lets time pass: everything recorded so far becomes older by the given minutes.
 * Only the owner of a database can do this, and the review database is the only one this file is ever given.
 */
export async function letTimePass(db: Database, providers: SimulatedProviders, minutes: number): Promise<void> {
  const tables = await db`SELECT c.table_name AS name,string_agg(format('%1$I=%1$I-$1::interval',c.column_name),',') AS changes FROM information_schema.columns c
    JOIN information_schema.tables t USING(table_schema,table_name) WHERE c.table_schema='public' AND t.table_type='BASE TABLE' AND c.data_type='timestamp with time zone'
      AND c.is_generated='NEVER' AND c.table_name<>'schema_migration' GROUP BY c.table_name`;
  await db.begin(async (tx) => {
    await tx`SET LOCAL session_replication_role=replica`;
    for (const { name, changes } of tables) await tx.unsafe(`UPDATE "${name as string}" SET ${changes as string}`, [`${minutes} minutes`]);
  });
  await providers.shift(minutes * 60_000);
}
