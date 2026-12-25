// Independent Claude Review evidence. One failing AI follow-up stops the later steps of the AI worker.
// Findings: CLAUDE-003. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeEnv} from './review-guard.mjs';
import {cluster} from './pgx.mjs';import postgres from 'postgres';import {spawn} from 'node:child_process';import {setTimeout as wait} from 'node:timers/promises';
const c=await cluster('template','poison');const db=postgres(c.url(),{max:2,onnotice(){}});let p;
try{
 await db.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const [o]=await tx`INSERT INTO organization(name) VALUES('P') RETURNING id`;const [br]=await tx`INSERT INTO branch(organization_id,name) VALUES(${o.id},'B') RETURNING id`;
  const cols=await tx`SELECT column_name,data_type,is_nullable,column_default,is_identity FROM information_schema.columns WHERE table_name='ai_followup_schedule'`;const v={};for(const k of cols){const n=k.column_name,t=k.data_type;if(n==='branch_id')v[n]=br.id;else if(n==='organization_id')v[n]=o.id;else if(n==='state')v[n]='WAITING';else if(k.column_default||k.is_identity==='YES')continue;else if(k.is_nullable==='NO')v[n]=t==='uuid'?crypto.randomUUID():t.startsWith('timestamp')?new Date(Date.now()-(n==='anchored_at'?3600000:60000)):/int|numeric/.test(t)?1:t==='jsonb'?tx.json({}):'x';}
  await tx`INSERT INTO ai_followup_schedule ${tx(v)}`;});
 await db.unsafe("CREATE FUNCTION review_fault() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'REVIEW_FAULT';END$$; CREATE TRIGGER aaa_review_fault BEFORE UPDATE ON ai_followup_schedule FOR EACH ROW EXECUTE FUNCTION review_fault()");
 const env={...safeEnv(),DATABASE_URL:c.url(),NODE_ENV:'test',APP_ORIGIN:'http://127.0.0.1:5173',CREDENTIAL_ENCRYPTION_KEY:'ab'.repeat(32)};let err=0;p=spawn(process.execPath,['dist/src/ai-worker.js'],{env,windowsHide:true});p.stderr.on('data',d=>err+=String(d).split('\n').filter(Boolean).length);p.stdout.on('data',()=>{});
 await wait(15000);console.log('failed cycles in 15 s:',err,'pulse',JSON.stringify((await db`SELECT name,successful FROM worker_pulse WHERE name='ai-worker'`)[0]),'schedule',JSON.stringify((await db`SELECT state FROM ai_followup_schedule`)[0]));
 await db.unsafe('DROP TRIGGER aaa_review_fault ON ai_followup_schedule');await wait(5000);console.log('after removing fault: pulse',JSON.stringify((await db`SELECT successful FROM worker_pulse WHERE name='ai-worker'`)[0]),'schedule',JSON.stringify((await db`SELECT state,stop_reason FROM ai_followup_schedule`)[0]));
}catch(e){console.log('ERR',e.message)}finally{p?.kill();await db.end({timeout:2});c.stop();}
