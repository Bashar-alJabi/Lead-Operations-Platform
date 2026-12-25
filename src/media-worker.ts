import {recordWorkerPulse} from './worker-health.js';
import {runWorkerSteps} from './worker-isolation.js';
import { createDatabase } from './db.js';
import { processOneInboundAttachment } from './media/inbound-worker.js';
import { processOneTemplateSample } from './media/template-sample-worker.js';
import { processOneKnowledgeAsset } from './ai/knowledge-asset-worker.js';
const db = createDatabase();
let running = false; let stopping = false;
async function tick() {
  if (running || stopping) return;
  running = true;
  try {
    const successful=await runWorkerSteps([['INBOUND_ATTACHMENT',()=>processOneInboundAttachment(db)],
      ['TEMPLATE_SAMPLE',()=>processOneTemplateSample(db)],['KNOWLEDGE_ASSET',()=>processOneKnowledgeAsset(db)]],5,()=>stopping);
    await recordWorkerPulse(db,'media-worker',successful);
  }
  catch {
    await recordWorkerPulse(db,'media-worker',false);
     process.stderr.write('Media worker cycle failed; retrying.\n'); }
  finally { running = false; }
}
await tick();
const timer = setInterval(() => { void tick(); }, 2000);
for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, async () => {
  stopping = true; clearInterval(timer);
  while (running) await new Promise((resolve) => setTimeout(resolve, 50));
  await db.end();
});
