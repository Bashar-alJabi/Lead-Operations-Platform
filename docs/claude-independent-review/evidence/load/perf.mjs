// Independent Claude Review evidence. Small first measurement of list, search and dashboard at 50,000 leads.
// Findings: CLAUDE-021. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {safeRemove as rmSync} from './review-guard.mjs';
import EmbeddedPostgres from 'embedded-postgres';import {cpSync,writeFileSync,appendFileSync} from 'node:fs';import {createServer} from 'node:net';import {randomBytes} from 'node:crypto';
const dir='../pg/perf';rmSync(dir,{recursive:true,force:true});cpSync('../pg/template',dir,{recursive:true});
writeFileSync(dir+'/pg_hba.conf','host all all 127.0.0.1/32 trust\nhost all all ::1/128 trust\n');appendFileSync(dir+'/postgresql.conf','\nfsync=off\nsynchronous_commit=off\nfull_page_writes=off\nshared_buffers=512MB\nmax_wal_size=4GB\n');
const port=await new Promise(r=>{const s=createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>r(p));});});
const pg=new EmbeddedPostgres({databaseDir:dir,user:'lead_operations_test',password:'x',port,persistent:true,onLog(){},onError(){}});await pg.start();
process.env.DATABASE_URL=`postgres://lead_operations_test:x@127.0.0.1:${port}/lead_operations_test`;process.env.APP_ORIGIN='http://127.0.0.1:5173';process.env.NODE_ENV='test';
const {createDatabase}=await import('./dist/src/db.js');const {buildApp}=await import('./dist/src/app.js');const {sha256}=await import('./dist/src/security.js');
const db=createDatabase(process.env.DATABASE_URL);const N=+(process.argv[2]||50000);
try{
 const [o]=await db`INSERT INTO organization(name) VALUES('P') RETURNING id`;const b=await db`INSERT INTO branch(organization_id,name) SELECT ${o.id},'Branch '||g FROM generate_series(1,4) g RETURNING id`;
 const ck={};for(const [n,r,br] of [['admin','SUPER_ADMIN',null],['manager','MANAGER',b[0].id],['agent','AGENT',b[0].id]]){const [u]=await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash) VALUES(${o.id},${br},${n},${r},${n+'@p.test'},'x') RETURNING id`;const t=randomBytes(32).toString('hex');await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${u.id},${sha256(t)},now()+interval '1 hour')`;ck[n]={c:'lop_session='+t,id:u.id};}
 const cs=[];for(const x of b)cs.push((await db`INSERT INTO campaign(organization_id,branch_id,name,status) VALUES(${o.id},${x.id},'Camp','ACTIVE') RETURNING id`)[0].id);
 let t=Date.now();
 await db.begin(async tx=>{await tx`SET LOCAL session_replication_role=replica`;
  await tx`CREATE TEMP TABLE s ON COMMIT DROP AS SELECT g,gen_random_uuid() c,gen_random_uuid() l FROM generate_series(1,${N}::int) g`;
  await tx`INSERT INTO contact(id,organization_id,name,phone,phone_normalized,email,email_normalized) SELECT c,${o.id},'Customer '||g,'+1555'||lpad(g::text,7,'0'),'+1555'||lpad(g::text,7,'0'),'c'||g||'@x.test','c'||g||'@x.test' FROM s`;
  await tx`INSERT INTO lead(id,organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id,created_at) SELECT l,${o.id},(${b.map(x=>x.id)}::uuid[])[1+g%4],(${cs}::uuid[])[1+g%4],c,'MANUAL',CASE WHEN g%20=0 THEN ${ck.agent.id}::uuid END,now()-g*interval '1 minute' FROM s`;
 });await db`ANALYZE`;console.log('seed',N,Date.now()-t,'ms');
 const app=await buildApp(db,{logger:false,globalRateLimitMax:100000});let ip=1;
 const go=async(who,url)=>{const ms=[];let code;for(let i=0;i<4;i++){const a=performance.now();const r=await app.inject({method:'GET',url,headers:{cookie:ck[who].c},remoteAddress:'127.0.2.'+(ip++%250)});ms.push(performance.now()-a);code=r.statusCode;}console.log(who.padEnd(8),url.padEnd(52),code,'median',Math.round(ms.sort((x,y)=>x-y)[1]),'ms max',Math.round(ms[3]));};
 for(const w of ['admin','manager','agent'])for(const u of ['/api/leads?limit=30','/api/leads?limit=30&q=customer%20499','/api/leads?limit=30&q=%2B15550049999','/api/leads?limit=30&q=nomatchtext','/api/leads?limit=30&attention=YES','/api/dashboard'])await go(w,u);
 await go('admin','/api/analytics');await go('manager','/api/analytics');await app.close();
}finally{await db.end();await pg.stop();}
