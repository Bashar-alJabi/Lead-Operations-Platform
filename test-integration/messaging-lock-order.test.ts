import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { processOneInboundEvent } from '../src/messaging/inbound-events.js';
import { processOnePendingDeliveryEvent } from '../src/messaging/delivery-events.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';
import { answer, messagingFixture } from './messaging-fixture.js';

// These tests use only tables and routes that existed before the lock order changed, so they also run on older code.
test('an accepted answer is saved while an incoming message for the same sender waits on the same connection', { timeout: 60000 }, async (t) => {
  const f = await messagingFixture(t); const { db } = f; const id = await f.write(0); let calls = 0;
  await f.hook([f.change({ messages: [f.text()] })]);
  let answered = () => {}; const provider = new Promise<void>((r) => { answered = r; });
  let release = () => {}; const gate = new Promise<void>((r) => { release = r; }); let locked = () => {}; const holding = new Promise<void>((r) => { locked = r; });
  // An unrelated change holds the connection row, so both transactions line up behind it in a known order.
  const waiting = async (n: number) => { for (let i = 0; i < 200; i++) { await delay(25);
    if ((await db`SELECT count(*)::integer AS n FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'`)[0]!.n >= n) return; }
    assert.fail(`expected ${n} waiting transactions`); };
  let holder: Promise<unknown> = Promise.resolve();
  const send = processOneMessagingJob(db, answer(async () => { calls++;
    holder = db.begin(async (tx) => { await tx`SELECT 1 FROM integration_connection WHERE id=${f.connection} FOR UPDATE`; locked(); await gate; });
    await holding; answered(); return { providerMessageId: 'wamid.accepted' }; }));
  await provider; await waiting(1); const inbound = processOneInboundEvent(db); await waiting(2); release();
  const results = await Promise.allSettled([send, inbound, holder]);
  const message = await f.message(id);
  assert.deepEqual([calls, message.delivery_state, message.provider_message_id], [1, 'SENT', 'wamid.accepted'], JSON.stringify(results.map((r) => r.status)));
  assert.deepEqual((await db`SELECT a.outcome,a.error_code FROM integration_event_processing_attempt a JOIN integration_event e ON e.id=a.event_id
    WHERE e.event_kind='INBOUND_MESSAGE'`).map((r) => ({ ...r })), [{ outcome: 'PROCESSED', error_code: null }]);
});

test('sends, incoming messages, callbacks, reads and connection changes run together without a deadlock or a lost answer', { timeout: 150000 }, async (t) => {
  const f = await messagingFixture(t); const { db } = f; const started = Date.now();
  // At least nine seconds of load, and longer on a busy machine until enough sends reached the simulated provider.
  const running = () => { const spent = Date.now() - started; return spent < 9000 || (sent < 20 && spent < 90000); };
  const accepted = new Map<string, number>(); const errors: string[] = []; const queue: string[] = []; let sent = 0;
  const deadlocks = async () => { await db`SELECT pg_stat_force_next_flush()`; await db`SELECT pg_stat_clear_snapshot()`;
    return Number((await db`SELECT deadlocks FROM pg_stat_database WHERE datname=current_database()`)[0]!.deadlocks); };
  const before = await deadlocks(); const guard = async (name: string, work: () => Promise<unknown>) => { try { await work(); } catch (error) { errors.push(name + ':' + ((error as { code?: string }).code ?? String(error))); } };
  const provider = answer(async () => { const reference = 'wamid.' + randomUUID(); accepted.set(reference, (accepted.get(reference) ?? 0) + 1); sent++; await delay(5); queue.push(reference); return { providerMessageId: reference }; });
  const post = f.api;
  const loop = async (name: string, pause: number, work: (n: number) => Promise<unknown>) => { for (let n = 0; running(); n++) { await guard(name, () => work(n)); await delay(pause); } };
  await Promise.all([
    ...[0, 1, 2].map((line) => loop('staff', 60, () => f.write(line, 'Reply'))),
    ...[0, 1].map(() => loop('send', 10, () => processOneMessagingJob(db, provider))),
    ...[0, 1].map((n) => loop('customer', 30, (i) => f.hook([f.change({ messages: [f.text({ from: f.lines[(i + n) % 3]!.phone.slice(1) })] }, 'messages', f.lines[(i + n) % 3]!.external)]))),
    ...[0, 1].map(() => loop('inbound', 5, () => processOneInboundEvent(db))),
    loop('callback', 20, async () => { const reference = queue.shift(); if (!reference) return;
      const [m] = await db`SELECT participant_ref AS phone,s.external_sender_id AS external FROM conversation_message m JOIN conversation c ON c.id=m.conversation_id
        JOIN messaging_sender s ON s.id=m.sender_id WHERE m.provider_message_id=${reference}`; if (!m) { queue.push(reference); return; }
      await f.hook([f.change({ statuses: [{ id: reference, status: 'delivered', timestamp: f.now(), recipient_id: m.phone.slice(1) }] }, 'messages', m.external)]); }),
    loop('status', 5, () => processOnePendingDeliveryEvent(db)),
    loop('connection', 40, () => db`UPDATE integration_connection SET last_success_at=now() WHERE id=${f.connection}`),
    loop('sender', 40, (i) => db`UPDATE messaging_sender SET display_name=display_name WHERE id=${f.lines[i % 3]!.sender}`),
    loop('view', 50, (i) => post('GET', `/api/leads/${f.lines[i % 3]!.lead}/conversations`, 'agent')),
  ]);
  for (let i = 0; i < 400 && (await db`SELECT 1 FROM background_job WHERE status='RUNNING'`).length; i++) await delay(25);
  await delay(1200); const found = await deadlocks() - before;
  const saved = new Set((await db`SELECT provider_message_id AS id FROM conversation_message WHERE direction='OUTBOUND' AND provider_message_id IS NOT NULL`).map((r) => r.id as string));
  const lost = [...accepted.keys()].filter((reference) => !saved.has(reference));
  t.diagnostic(JSON.stringify({ sent, deadlocks: found, lost: lost.length, errors: [...new Set(errors)] }));
  assert.ok(sent >= 20, 'the load must really reach the simulated provider'); assert.ok([...accepted.values()].every((n) => n === 1));
  assert.deepEqual({ deadlocks: found, lost: lost.length, errors: [...new Set(errors)] }, { deadlocks: 0, lost: 0, errors: [] });
});
