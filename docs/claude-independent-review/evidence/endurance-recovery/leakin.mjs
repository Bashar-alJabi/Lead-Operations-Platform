// Independent Claude Review evidence. Memory of the receiving worker over 4,000 messages.
// Findings: no finding (held). Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {PG_CTL} from './review-guard.mjs';
import {spawnSync} from 'node:child_process';import {readFileSync} from 'node:fs';import {resolve} from 'node:path';import postgres from 'postgres';
const bin=PG_CTL,d=resolve('../pg/dl-after');const port=readFileSync(d+'/postgresql.conf','utf8').match(/\nport=(\d+)/g).pop().trim().slice(5);spawnSync(bin,['start','-w','-D',d,'-l',resolve('../out/leakin-pg.log')],{stdio:'ignore',windowsHide:true});
process.env.NODE_ENV='test';process.env.DATABASE_URL=`postgres://lead_operations_test:x@127.0.0.1:${port}/lead_operations_test`;process.env.CREDENTIAL_ENCRYPTION_KEY='0'.repeat(64);
try{const {processOneInboundEvent}=await import('./dist/src/messaging/inbound-events.js');const db=postgres(process.env.DATABASE_URL,{max:3,onnotice(){}});
const cols=(await db`SELECT column_name c FROM information_schema.columns WHERE table_name='integration_event' AND is_generated='NEVER'`).map(r=>r.c);console.log(cols.join(','));
const mb=()=>{global.gc();global.gc();const m=process.memoryUsage();return `heap ${(m.heapUsed/1048576).toFixed(1)} rss ${(m.rss/1048576).toFixed(0)}`;};let n=0;const t0=Date.now();console.log('start',mb());
for(let k=0;k<8;k++){const ins=await db`INSERT INTO integration_event(connection_id,provider_event_id,event_kind,sender_id,participant_ref,payload,state) SELECT connection_id,'leak-'||${k}::int||'-'||id,event_kind,sender_id,participant_ref,jsonb_set(payload,'{message,id}',to_jsonb('wamid.leak.'||${k}::int||'.'||id)),'RECEIVED' FROM integration_event WHERE event_kind='INBOUND_MESSAGE' AND payload->'message'->>'id' LIKE 'wamid.in.%' ORDER BY id LIMIT 500`;
 while(await processOneInboundEvent(db))n++;console.log(`processed ${n} ${mb()} ${Math.round((Date.now()-t0)/1000)}s`);}
console.log(JSON.stringify(await db`SELECT state,failure_code f,count(*)::int n FROM integration_event WHERE provider_event_id LIKE 'leak-%' GROUP BY 1,2`));await db.end();}finally{spawnSync(bin,['stop','-m','fast','-D',d],{stdio:'ignore',windowsHide:true});}process.exit(0);
