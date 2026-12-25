import {recordWorkerPulse} from './worker-health.js';
import {runWorkerSteps} from './worker-isolation.js';
import {createDatabase} from './db.js';
import {processOneFollowUpNotification} from './follow-up-notifications.js';
import {processOneConversationAttentionNotification} from './conversation-attention-notifications.js';
import {processOneLeadAttentionNotification} from './lead-attention-notifications.js';
import {processOneOperationalNotification} from './operational-notifications.js';
import {processOneStaffMessagingPublication} from './staff-messaging-outbox.js';
import {processOneStaffMessagingDispatch,type StaffMessagingTransports} from './staff-messaging-dispatch.js';
import {metaWhatsAppSendAdapter} from './messaging/providers.js';
const db=createDatabase();let running=false,stopping=false;
const batch=Number(process.env.NOTIFICATION_WORKER_BATCH??25),poll=Number(process.env.NOTIFICATION_WORKER_POLL_MS??2000);
if(!Number.isInteger(batch)||batch<1||batch>100||!Number.isInteger(poll)||poll<250||poll>60000)throw new Error('Invalid notification worker capacity settings');
const staffTransports:StaffMessagingTransports|null=process.env.STAFF_MESSAGING_TRANSPORT_ENABLED==='1'
 ? {META_WHATSAPP_CLOUD:input=>metaWhatsAppSendAdapter.sendTemplate!(input)}:null;
const processors=[processOneConversationAttentionNotification,processOneFollowUpNotification,processOneLeadAttentionNotification,processOneOperationalNotification,
 processOneStaffMessagingPublication,(database:typeof db)=>processOneStaffMessagingDispatch(database,staffTransports)];
let next=0;
async function tick(){if(running||stopping)return;running=true;
 let successful=true;const failed=new Set<number>();
 try{for(let n=0;n<batch&&!stopping;n++){
  const start=next;
  let handled=false;
  for(let step=0;step<processors.length;step++){
   const index=(start+step)%processors.length;
   if(failed.has(index))continue;
   let worked=false;
   // A failing notification type sits out the rest of this cycle; the other types continue.
   if(!await runWorkerSteps([['NOTIFICATION_'+index,async()=>worked=await processors[index]!(db)]],1,()=>stopping)){successful=false;failed.add(index);}
   if(worked){next=(index+1)%processors.length;handled=true;break;}
  }
  if(!handled)break;
 }
    await recordWorkerPulse(db,'notification-worker',successful);
  }
 catch{
    await recordWorkerPulse(db,'notification-worker',false);
    process.stderr.write(JSON.stringify({level:'error',event:'notification_worker_cycle_failed'})+'\n');}
 finally{running=false;}}
await tick();process.stdout.write(JSON.stringify({level:'info',event:'notification_worker_started',batch,poll})+'\n');const timer=setInterval(()=>void tick(),poll);
for(const signal of ['SIGINT','SIGTERM'] as const)process.once(signal,async()=>{stopping=true;clearInterval(timer);while(running)await new Promise(resolve=>setTimeout(resolve,50));await db.end();});
