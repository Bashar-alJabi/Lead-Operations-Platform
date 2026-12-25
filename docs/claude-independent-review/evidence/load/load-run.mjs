// Independent Claude Review evidence. Staff traffic by role with thinking time; latency, CPU, connections.
// Findings: CLAUDE-015, 035. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {PG_MATCH,ownPg} from './review-guard.mjs';
// usage: load-run.mjs <label> <stages e.g. 10:5000,50:5000,200:5000,500:5000,50:0> <secs>   (users:thinkMs)
import http from 'node:http';import {fork,spawnSync} from 'node:child_process';import {readFileSync,appendFileSync} from 'node:fs';import postgres from 'postgres';import {free} from './pgx.mjs';
const [,,label,stages,secs]=process.argv;const {url}=ownPg(JSON.parse(readFileSync('../out/load-pg.json','utf8')));const x=JSON.parse(readFileSync('../out/load-ctx.json','utf8'));const port=await free();
const env={DATABASE_URL:url,PORT:port,APP_ORIGIN:'http://127.0.0.1:5173',NODE_ENV:'test',CREDENTIAL_ENCRYPTION_KEY:'0'.repeat(64),DB_POOL_SIZE:process.env.POOL||'10'};for(const k of ['PATH','SYSTEMROOT','WINDIR','TEMP','TMP','REVIEW_WORKSPACE'])env[k]=process.env[k];
const api=fork('load-api.mjs',{env,silent:true,windowsHide:true});let err='';api.stderr.on('data',d=>err+=d);await new Promise((r,j)=>{api.stdout.on('data',d=>/up/.test(d)&&r());api.on('exit',c=>j(Error('api exit '+c+err.slice(0,400))));});
const stats=()=>new Promise(r=>{api.once('message',r);api.send('stats');});const db=postgres(url,{max:1});
const pgcpu=()=>+spawnSync('powershell',['-NoProfile','-Command',"(Get-Process postgres -ErrorAction SilentlyContinue | Where-Object {$_.Path -match '"+PG_MATCH+"'} | Measure-Object CPU -Sum).Sum"],{encoding:'utf8',windowsHide:true}).stdout.trim().replace(',','.');
const agent=new http.Agent({keepAlive:true,maxSockets:2000});
const req=(u,ip,path,body)=>new Promise(r=>{const t=performance.now();const q=http.request({host:'127.0.0.1',port,path,method:body?'POST':'GET',agent,localAddress:ip,timeout:30000,headers:{cookie:'lop_session='+u.t,origin:'http://127.0.0.1:5173',...(body?{'content-type':'application/json'}:{})}},s=>{let b='';s.on('data',d=>b+=d);s.on('end',()=>r({ms:performance.now()-t,s:s.statusCode,b}));});q.on('timeout',()=>q.destroy());q.on('error',e=>r({ms:performance.now()-t,s:0,b:e.code}));if(body)q.write(JSON.stringify(body));q.end();});
const pct=(a,p)=>a.length?Math.round(a[Math.min(a.length-1,Math.floor(a.length*p))]):0;const out=s=>{console.log(s);appendFileSync('../out/load-results.txt',s+'\n');};
const hot={};for(const u of x.users){hot[u.id]=(await db`SELECT l.id,cv.id cv,c.phone_normalized p FROM lead l JOIN contact c ON c.id=l.contact_id LEFT JOIN conversation cv ON cv.lead_id=l.id WHERE (${u.role!=='AGENT'} OR l.assigned_agent_id=${u.id}) AND (${u.b}::uuid IS NULL OR l.branch_id=${u.b}) ORDER BY l.created_at DESC LIMIT 60`);}
for(const st of stages.split(',')){const [n,think]=st.split(':').map(Number);const rec={};let stop=false,total=0,bad={};const add=(k,r)=>{(rec[k]??=[]).push(r.ms);total++;if(r.s<200||r.s>=400){const q=k+' '+r.s+' '+(r.b||'').slice(0,60);bad[q]=(bad[q]??0)+1;}};
 const vu=async i=>{const u=x.users[i%x.users.length],ip='127.'+(1+(i>>16&255))+'.'+(i>>8&255)+'.'+(1+i%250);const L=hot[u.id];if(!L.length)return;const pick=()=>L[Math.random()*L.length|0];if(think)await new Promise(r=>setTimeout(r,Math.random()*think));
  while(!stop){const d=Math.random(),l=pick();
   if(d<.25)add('list',await req(u,ip,'/api/leads?limit=30'));
   else if(d<.5){await Promise.all([['detail',''],['fields','/fields'],['activity','/activity'],['followups','/followups'],['finance','/financial-summary']].map(async([k,p])=>add(k,await req(u,ip,'/api/leads/'+l.id+p))));}
   else if(d<.65){if(l.cv)add('conversation',await req(u,ip,'/api/conversations/'+l.cv));}
   else if(d<.8)add('indicator',await req(u,ip,'/api/notifications/indicator'));
   else if(d<.85)add('dashboard',await req(u,ip,'/api/dashboard'));
   else if(d<.89)add('search text',await req(u,ip,'/api/leads?limit=30&q=customer%20'+(100+Math.random()*900|0)));
   else if(d<.93)add('search phone',await req(u,ip,'/api/leads?limit=30&q='+encodeURIComponent(l.p)));
   else if(d<.99)add('note write',await req(u,ip,'/api/leads/'+l.id+'/notes',{text:'load note'}));
   else if(u.role!=='AGENT')add('analytics',await req(u,ip,'/api/analytics/overview'));
   if(think)await new Promise(r=>setTimeout(r,think*(.5+Math.random())));}};
 const s0=await stats(),p0=pgcpu(),t0=Date.now();const vus=Array.from({length:n},(_,i)=>vu(i));let act=0,smp=0,lock=0,conn=0;const mon=setInterval(async()=>{try{const r=(await db`SELECT count(*) FILTER(WHERE state='active')::int a,count(*)::int c,count(*) FILTER(WHERE wait_event_type='Lock')::int l FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()`)[0];act+=r.a;lock+=r.l;conn=Math.max(conn,r.c);smp++;}catch{}},500);
 await new Promise(r=>setTimeout(r,secs*1000));stop=true;await Promise.all(vus);clearInterval(mon);const dt=(Date.now()-t0)/1000,s1=await stats(),p1=pgcpu();const all=Object.values(rec).flat().sort((a,b)=>a-b);const nbad=Object.values(bad).reduce((a,b)=>a+b,0);
 out(`## ${label} users=${n} think=${think}ms ${dt.toFixed(0)}s | req ${total} = ${(total/dt).toFixed(0)}/s | p50 ${pct(all,.5)} p95 ${pct(all,.95)} p99 ${pct(all,.99)} max ${Math.round(all.at(-1)??0)} ms | errors ${nbad} | API cpu ${((s1.cpu-s0.cpu)/dt).toFixed(2)} cores rss ${Math.round(s1.rss)} MB | PG cpu ${((p1-p0)/dt).toFixed(2)} cores | db conns ${conn} active avg ${(act/smp).toFixed(1)} lockwait avg ${(lock/smp).toFixed(1)}`);
 out('   '+Object.entries(rec).map(([k,v])=>{v.sort((a,b)=>a-b);return `${k} ${pct(v,.5)}/${pct(v,.95)}/${pct(v,.99)}(${v.length})`;}).join(' · '));if(nbad)out('   BAD '+JSON.stringify(bad).slice(0,400));}
api.send('stop');await db.end();setTimeout(()=>process.exit(0),1500);
