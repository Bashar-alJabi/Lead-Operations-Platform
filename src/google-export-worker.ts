import {recordWorkerPulse} from './worker-health.js';
import {runWorkerSteps} from './worker-isolation.js';
import {createDatabase} from './db.js';import {processOneGoogleExportPreparation} from './google/export-preparation.js';
import {processOneGoogleExportDelivery} from './google/export-delivery-worker.js';
const batch=Number(process.env.GOOGLE_EXPORT_BATCH??2),poll=Number(process.env.GOOGLE_EXPORT_POLL_MS??2000),once=process.env.GOOGLE_EXPORT_ONCE==='1';
if(!Number.isInteger(batch)||batch<1||batch>20||!Number.isInteger(poll)||poll<250||poll>60000)throw Error('Invalid Google export capacity');
const db=createDatabase();let running=false,stopping=false;
async function tick(){if(running||stopping)return;running=true;try{const successful=await runWorkerSteps([['PREPARATION',()=>processOneGoogleExportPreparation(db)],['DELIVERY',()=>processOneGoogleExportDelivery(db)]],batch,()=>stopping);
    await recordWorkerPulse(db,'google-export-worker',successful);
  }
 catch{
    await recordWorkerPulse(db,'google-export-worker',false);
    process.stderr.write(JSON.stringify({level:'error',event:'google_export_cycle_failed'})+'\n');}finally{running=false;}}
await tick();if(once)await db.end();else{process.stdout.write(JSON.stringify({level:'info',event:'google_export_worker_started',batch,poll})+'\n');const timer=setInterval(()=>void tick(),poll);
 for(const signal of ['SIGTERM','SIGINT'] as const)process.once(signal,async()=>{stopping=true;clearInterval(timer);while(running)await new Promise(r=>setTimeout(r,50));await db.end();});}
