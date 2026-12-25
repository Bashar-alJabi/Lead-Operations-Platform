// Independent Claude Review evidence. 16 processes at rest; database killed for 15 seconds; recovery time.
// Findings: CLAUDE-009, 015. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync,PG_CTL} from './review-guard.mjs';
// Runs API + 15 workers as separate processes against a disposable cluster; crash/restart, poison and idle resource sampling.
import EmbeddedPostgres from 'embedded-postgres';import {cpSync,writeFileSync,mkdirSync,appendFileSync} from 'node:fs';import {spawn,spawnSync} from 'node:child_process';import {createServer} from 'node:net';import {randomBytes} from 'node:crypto';import {resolve} from 'node:path';import {setTimeout as wait} from 'node:timers/promises';
const tag=process.argv[2]||'stack';const idle=+(process.argv[3]||40);const out='../out/'+tag+'.txt';writeFileSync(out,'');const log=(...a)=>{const l=a.map(x=>typeof x==='string'?x:JSON.stringify(x)).join(' ');console.log(l);appendFileSync(out,l+'\n');};
const dir=resolve('../pg/'+tag);rmSync(dir,{recursive:true,force:true});cpSync('../pg/template',dir,{recursive:true});writeFileSync(dir+'/pg_hba.conf','host all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n');
const free=()=>new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const port=await free(),apiPort=await free();const bin=PG_CTL;
appendFileSync(dir+'/postgresql.conf',`\nport=${port}\nlisten_addresses='127.0.0.1'\n`);
const ctl=(...a)=>spawnSync(bin,[...a,'-D',dir],{windowsHide:true,stdio:'ignore',timeout:60000}).status;
log('pg start',ctl('start','-w','-l',resolve('../out/'+tag+'-pg.log')));
const url=`postgres://lead_operations_test:x@127.0.0.1:${port}/lead_operations_test`;
mkdirSync('../pg/'+tag+'-media',{recursive:true});
const env={DATABASE_URL:url,NODE_ENV:'test',APP_ORIGIN:'http://127.0.0.1:5173',CREDENTIAL_ENCRYPTION_KEY:randomBytes(32).toString('hex'),HOST:'127.0.0.1',PORT:String(apiPort),MEDIA_STORAGE_PATH:resolve('../pg/'+tag+'-media')};
for(const k of ['PATH','SYSTEMROOT','WINDIR','COMSPEC','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA','SYSTEMDRIVE'])if(process.env[k])env[k]=process.env[k];
const names=['server','ai-worker','automation-worker','export-worker','google-capture-worker','google-export-worker','handoff-sla-worker','identity-worker','import-worker','media-worker','messaging-events-worker','messaging-worker','notification-email-worker','notification-worker','payment-worker','source-retrieval-worker'];
const procs={};for(const n of names){const p=spawn(process.execPath,['dist/src/'+n+'.js'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});procs[n]={p,err:0,exit:null,last:''};p.stderr.on('data',d=>{procs[n].err+=String(d).split('\n').length-1;procs[n].last=String(d).slice(0,200);});p.stdout.on('data',()=>{});p.on('exit',(c,s)=>procs[n].exit=c??s);}
const {default:postgres}=await import('postgres');const db=postgres(url,{max:2,idle_timeout:5,onnotice(){}});
const alive=()=>names.filter(n=>procs[n].exit===null).length;const dead=()=>names.filter(n=>procs[n].exit!==null).map(n=>n+':'+procs[n].exit+' '+procs[n].last.trim());
const rss=()=>{const r=spawnSync('powershell',['-NoProfile','-Command',`Get-Process -Id ${names.filter(n=>procs[n].exit===null).map(n=>procs[n].p.pid).join(',')} | ForEach-Object { "$($_.Id) $([math]::Round($_.WorkingSet64/1MB)) $([math]::Round($_.PrivateMemorySize64/1MB)) $([math]::Round($_.CPU,1)) $($_.HandleCount)" }`],{encoding:'utf8',windowsHide:true});const m={};for(const l of r.stdout.trim().split(/\r?\n/)){const [id,ws,pv,cpu,h]=l.split(' ');const n=names.find(x=>procs[x].p.pid===+id);if(n)m[n]={ws:+ws,priv:+pv,cpu:+cpu,h:+h};}return m;};
const ready=async()=>{try{const r=await fetch(`http://127.0.0.1:${apiPort}/health/ready`,{signal:AbortSignal.timeout(3000)});return r.status;}catch(e){return 'ERR '+(e.cause?.code||e.name);}};
const pulses=async()=>(await db`SELECT count(*)::int n,count(*) FILTER(WHERE successful)::int ok,count(*) FILTER(WHERE finished_at>now()-interval '35 seconds')::int fresh FROM worker_pulse`)[0];
const conns=async()=>(await db`SELECT count(*)::int n,count(*) FILTER(WHERE state='idle')::int idle FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`)[0];
try{
 await wait(9000);log('T1 alive',alive(),'of',names.length,'dead',dead(),'ready',await ready(),'pulses',await pulses(),'conns',await conns());
 const a=rss();await wait(idle*1000);const b=rss();
 log('T2 idle',idle+'s total MB',Object.values(b).reduce((s,x)=>s+x.priv,0),'was',Object.values(a).reduce((s,x)=>s+x.priv,0),'cpu s used',+Object.keys(b).reduce((s,n)=>s+b[n].cpu-(a[n]?.cpu??0),0).toFixed(1),'conns',await conns(),'xact/s sample');
 log('T2 per process',b);const x0=(await db`SELECT xact_commit+xact_rollback AS x FROM pg_stat_database WHERE datname=current_database()`)[0].x;await wait(6000);const x1=(await db`SELECT xact_commit+xact_rollback AS x FROM pg_stat_database WHERE datname=current_database()`)[0].x;log('T2 idle transactions per second',((x1-x0)/6).toFixed(1));
 log('pg immediate stop',ctl('stop','-m','immediate'));await wait(3000);log('T3 db down: ready',await ready(),'alive',alive());await wait(12000);log('T3b db down 15s: alive',alive(),'dead',dead(),'err lines',Object.fromEntries(names.map(n=>[n,procs[n].err])));
 const t=Date.now();log('pg start',ctl('start','-w','-l',resolve('../out/'+tag+'-pg.log')));let r;for(;;){r=await ready();if(r===200||Date.now()-t>60000)break;await wait(300);}log('T4 ready again after ms',Date.now()-t,r);
 await wait(8000);log('T4 pulses',await pulses(),'alive',alive(),'dead',dead());
 // one poisoned AI follow-up
 await db.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;const [o]=await tx`INSERT INTO organization(name) VALUES('P') RETURNING id`;const [br]=await tx`INSERT INTO branch(organization_id,name) VALUES(${o.id},'B') RETURNING id`;
  const cols=await tx`SELECT column_name,data_type,is_nullable,column_default FROM information_schema.columns WHERE table_name='ai_followup_schedule'`;const v={};for(const c of cols){if(c.column_name==='branch_id')v.branch_id=br.id;else if(c.column_name==='organization_id')v.organization_id=o.id;else if(c.column_name==='state')v.state='WAITING';else if(c.column_default)continue;else if(c.is_nullable==='NO')v[c.column_name]=c.data_type==='uuid'?crypto.randomUUID():c.data_type.startsWith('timestamp')?new Date(Date.now()-60000):c.data_type==='integer'?1:'x';}
  await tx`INSERT INTO ai_followup_schedule ${tx(v)}`;});
 await db.unsafe("CREATE FUNCTION review_fault() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN RAISE EXCEPTION 'REVIEW_FAULT';END$$; CREATE TRIGGER aaa_review_fault BEFORE UPDATE ON ai_followup_schedule FOR EACH ROW EXECUTE FUNCTION review_fault()");
 const e0=procs['ai-worker'].err;await wait(12000);log('T5 poisoned follow-up: ai-worker failed cycles in 12s',procs['ai-worker'].err-e0,'pulse',(await db`SELECT name,successful FROM worker_pulse WHERE name='ai-worker'`)[0],'row state',(await db`SELECT state FROM ai_followup_schedule`)[0]);
}catch(e){log('HARNESS',e.stack);}finally{await db.end({timeout:2}).catch(()=>{});for(const n of names)if(procs[n].exit===null)procs[n].p.kill();log('pg stop',ctl('stop','-m','fast'));}
