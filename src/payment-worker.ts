import {recordWorkerPulse} from './worker-health.js';
import {runWorkerSteps} from './worker-isolation.js';
import { createDatabase } from './db.js';
import { processOnePaymentDispatch } from './payments/dispatch-worker.js';
import { processOnePaymentReceipt } from './payments/confirmation-worker.js';
import { processOnePaymentCapture } from './payments/capture-worker.js';
import { processOneIndependentPaymentRead } from './payments/independent-read-worker.js';
import { processOneBankSettlement } from './payments/bank-worker.js';
const db=createDatabase();let running=false;let stopping=false;
async function tick() {
  if(running || stopping)return;running=true;
  try {
    const successful=await runWorkerSteps([['RECEIPT',()=>processOnePaymentReceipt(db)],['INDEPENDENT_READ',()=>processOneIndependentPaymentRead(db)],
      ['BANK_SETTLEMENT',()=>processOneBankSettlement(db)],['DISPATCH',()=>processOnePaymentDispatch(db)],['CAPTURE',()=>processOnePaymentCapture(db)]],10,()=>stopping);
    await recordWorkerPulse(db,'payment-worker',successful);
  }catch {
    await recordWorkerPulse(db,'payment-worker',false);
     process.stderr.write('Payment worker cycle failed; durable leases will recover.\n'); }
  finally { running=false; }
}
await tick();const timer=setInterval(()=>void tick(),2000);
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,async()=> {
  stopping=true;clearInterval(timer);while(running)await new Promise((resolve)=>setTimeout(resolve,50));await db.end();
});
