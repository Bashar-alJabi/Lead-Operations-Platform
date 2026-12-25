import {recordWorkerPulse} from './worker-health.js';
import {runWorkerSteps} from './worker-isolation.js';
import { setTimeout as delay } from 'node:timers/promises';
import { createDatabase } from './db.js';
import { processOnePendingDeliveryEvent } from './messaging/delivery-events.js';
import { processOneInboundEvent } from './messaging/inbound-events.js';
import { eventWorkerOptions } from './messaging/event-processing.js';
import { processOneContactPreference } from './messaging/marketing-stop.js';

const options = eventWorkerOptions(); const db = createDatabase(); let running = false; let stopping = false;
async function tick() {
  if (running || stopping) return;
  running = true;
  try {
    // Alternating queues keeps both inbound and callbacks progressing during a burst.
    const successful = await runWorkerSteps([['DELIVERY_STATUS', () => processOnePendingDeliveryEvent(db)],
      ['INBOUND_MESSAGE', () => processOneInboundEvent(db)], ['CONTACT_PREFERENCE', () => processOneContactPreference(db)]], options.batchSize, () => stopping);
    await recordWorkerPulse(db,'messaging-events-worker',successful);
  } catch {
    await recordWorkerPulse(db,'messaging-events-worker',false);

    process.stderr.write(JSON.stringify({ level: 'error', component: 'messaging-events-worker',
      code: 'EVENT_WORKER_CYCLE_FAILED', at: new Date().toISOString() }) + '\n');
  } finally { running = false; }
}
await tick(); const timer = setInterval(() => { void tick(); }, options.pollMs);
for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, async () => {
  stopping = true; clearInterval(timer); while (running) await delay(50); await db.end();
});
