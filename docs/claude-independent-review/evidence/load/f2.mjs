// Independent Claude Review evidence. Times chosen reports and lists for one role, one at a time.
// Findings: CLAUDE-021, 035. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {ownPg} from './review-guard.mjs';
import http from 'node:http';import {fork,spawnSync} from 'node:child_process';import {readFileSync,appendFileSync} from 'node:fs';import postgres from 'postgres';import {free} from './pgx.mjs';
const {url}=ownPg(JSON.parse(readFileSync('../out/load-pg.json','utf8')));const x=JSON.parse(readFileSync('../out/load-ctx.json','utf8'));const port=await free();
const env={DATABASE_URL:url,PORT:port,APP_ORIGIN:'http://127.0.0.1:5173',NODE_ENV:'test',CREDENTIAL_ENCRYPTION_KEY:'0'.repeat(64),DB_POOL_SIZE:process.env.POOL||'10'};for(const k of ['PATH','SYSTEMROOT','WINDIR','TEMP','TMP','REVIEW_WORKSPACE'])env[k]=process.env[k];
const api=fork('load-api.mjs',{env,silent:true,windowsHide:true});let err='';api.stderr.on('data',d=>err+=d);await new Promise((r,j)=>{api.stdout.on('data',d=>/up/.test(d)&&r());api.on('exit',c=>j(Error('api exit '+c+err.slice(0,400))));});
const stats=()=>new Promise(r=>{api.once('message',r);api.send('stats');});const db=postgres(url,{max:1});
const agent=new http.Agent({keepAlive:true,maxSockets:2000});
const req=(u,ip,path,body)=>new Promise(r=>{const t=performance.now();const q=http.request({host:'127.0.0.1',port,path,method:body?'POST':'GET',agent,localAddress:ip,timeout:30000,headers:{cookie:'lop_session='+u.t,origin:'http://127.0.0.1:5173',...(body?{'content-type':'application/json'}:{})}},s=>{let b='';s.on('data',d=>b+=d);s.on('end',()=>r({ms:performance.now()-t,s:s.statusCode,b}));});q.on('timeout',()=>q.destroy());q.on('error',e=>r({ms:performance.now()-t,s:0,b:e.code}));if(body)q.write(JSON.stringify(body));q.end();});
const role=process.argv[2],u=x.users.find(u=>u.role===role);const P=(process.argv[3]||'').split('|').map(p=>'/api/'+p);
for(const p of P){const t=[];let r;for(let i=0;i<2;i++){r=await req(u,'127.9.0.1',p);t.push(Math.round(r.ms));}const l=[role,p,r.s,t.join('/'),r.s>=400||!r.s?String(r.b).slice(0,60):''].join(' ');console.log(l);appendFileSync('../out/filters1m.txt',l+'\n');}
if(api.connected)api.send('stop');await db.end();setTimeout(()=>process.exit(0),500);
