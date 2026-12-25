// Independent Claude Review evidence. Memory of the sending worker over 3,150 messages.
// Findings: no finding (held). Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync,safeEnv} from './review-guard.mjs';
// Review-only. Runs the real send worker function against a stub provider and reports heap after forced GC.
import {fork,spawnSync,execFileSync} from 'node:child_process';import {readFileSync} from 'node:fs';import {randomBytes,randomUUID} from 'node:crypto';import postgres from 'postgres';import {cluster} from './pgx.mjs';
rmSync('../out/leak-ctx.json',{force:true});const c=await cluster('template','leak','shared_buffers=256MB\nsynchronous_commit=off');const url=c.url('lead_operations_test');
execFileSync(process.execPath,['soak-seed.mjs',url,'0','8000','40'],{env:{...safeEnv(),CTX:'../out/leak-ctx.json'},stdio:'ignore',windowsHide:true});const x=JSON.parse(readFileSync('../out/leak-ctx.json','utf8'));
process.env.CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');process.env.DATABASE_URL=url;process.env.NODE_ENV='test';
const {sealSecret}=await import('./dist/src/credentials.js');const {processOneMessagingJob}=await import('./dist/src/messaging/send-worker.js');
const db=postgres(url,{max:3,onnotice(){}});for(const id of x.conns){const s=sealSecret(id,JSON.stringify({appSecret:'a',accessToken:'b',verifyToken:'c'}));await db`INSERT INTO connection_secret(connection_id,ciphertext,nonce,auth_tag) VALUES(${id},${s.ciphertext},${s.nonce},${s.authTag})`;}
await db`UPDATE messaging_sender SET capabilities='{"text":true,"requiresTemplate":false}'::jsonb`;await db`UPDATE campaign SET messaging_config='{"enabled":true}'::jsonb`;
const chats=await db`SELECT cv.id,cv.connection_id cn,cv.sender_id s,cv.controller_user_id u FROM conversation cv JOIN lead l ON l.id=cv.lead_id WHERE cv.state='HUMAN_ACTIVE' AND l.assigned_agent_id=cv.controller_user_id AND l.lifecycle='OPEN'`;
await db.begin(async q=>{await q`SET LOCAL session_replication_role=replica`;await q`UPDATE conversation_message SET received_at=now() WHERE direction='INBOUND' AND conversation_id IN ${q(chats.map(c=>c.id))}`;});
const N=+process.argv[2],mb=()=>{global.gc();global.gc();const m=process.memoryUsage();return `heap ${(m.heapUsed/1048576).toFixed(1)} rss ${(m.rss/1048576).toFixed(0)} handles ${process.getActiveResourcesInfo().length}`;};
let n=0,calls=0;const adapter={sendText:async()=>{calls++;return {providerMessageId:'wamid.'+randomUUID()};}};const t0=Date.now();
while(n<N){const batch=chats.slice(n%chats.length).slice(0,250);await db.begin(async q=>{for(const v of batch){const m=(await q`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,author_user_id,body,delivery_state) VALUES(${v.id},${v.cn},${v.s},'OUTBOUND','HUMAN',${v.u},'leak check','QUEUED') RETURNING id`)[0].id;const j=(await q`INSERT INTO background_job(queue,kind,payload,status) VALUES('messaging','SEND_MESSAGE',${q.json({messageId:m})},'QUEUED') RETURNING id`)[0].id;await q`INSERT INTO outbound_delivery_job(message_id,job_id) VALUES(${m},${j})`;}});
 while(await processOneMessagingJob(db,adapter))n++;console.log(`sent ${n} calls ${calls} ${mb()} ${Math.round((Date.now()-t0)/1000)}s`);if(!batch.length)break;}
console.log(JSON.stringify(await db`SELECT delivery_state s,last_error_code e,count(*)::int n FROM conversation_message WHERE body='leak check' GROUP BY 1,2`));await db.end();c.stop();process.exit(0);
