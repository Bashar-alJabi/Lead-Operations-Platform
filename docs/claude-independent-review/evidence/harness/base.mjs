// Independent Claude Review evidence. Shared helpers: application in process, users with sessions, seeded random numbers, independent calendar arithmetic.
// Findings: -. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
// Review-only helpers: disposable cluster, app in process, users with sessions.
import postgres from 'postgres';import {randomBytes,randomUUID} from 'node:crypto';import {cluster} from './pgx.mjs';
export async function env(tag,conf='shared_buffers=256MB'){
 process.env.APP_ORIGIN='http://127.0.0.1:5173';process.env.CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');process.env.NODE_ENV='test';
 const c=await cluster('template',tag,conf);const url=c.url();process.env.DATABASE_URL=url;
 const {createDatabase}=await import('./dist/src/db.js');const {buildApp}=await import('./dist/src/app.js');const {sha256}=await import('./dist/src/security.js');
 const adb=createDatabase(url);const db=postgres(url,{max:3,onnotice(){}});const app=await buildApp(adb,{logger:false,globalRateLimitMax:1e9,aiConnectionAdapters:{OPENAI:{listModels:async()=>['synthetic-initial-model']}}});
 const api=async(u,method,path,payload)=>{const r=await app.inject({method,url:path,payload,headers:{cookie:'lop_session='+u.t,origin:process.env.APP_ORIGIN}});let b;try{b=r.json();}catch{b=r.body;}return {s:r.statusCode,b};};
 const user=async(org,branch,role,name,extra={})=>{const id=(await db`INSERT INTO user_account ${db({organization_id:org,branch_id:branch,role,name,email:name.toLowerCase().replace(/[^a-z0-9]+/g,'.')+'@review.test',password_hash:'x',...extra})} RETURNING id`)[0].id;const t=randomBytes(32).toString('hex');const sid=(await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${id},${sha256(t)},now()+interval '400 days') RETURNING id`)[0].id;return {id,t,sid,role,name,b:branch};};
 return {c,db,adb,app,api,user,sha256,stop:async()=>{await app.close();await adb.end({timeout:2}).catch(()=>{});await db.end({timeout:2}).catch(()=>{});c.stop();}};
}
export function rng(seed){let a=seed>>>0;const f=()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};f.int=n=>Math.floor(f()*n);f.pick=x=>x[f.int(x.length)];f.p=x=>f()<x;return f;}
export const localDate=(ms,tz)=>new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(ms));
export const addDays=(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*864e5).toISOString().slice(0,10);
// first instant of a local calendar day, found by search (independent of PostgreSQL)
export function dayStart(d,tz){let lo=Date.parse(d+'T00:00:00Z')-16*36e5,hi=lo+32*36e5;while(hi-lo>1){const m=Math.floor((lo+hi)/2);if(localDate(m,tz)>=d)hi=m;else lo=m;}return hi;}
export function guard(e){const f=async x=>{console.error(x);try{e.c.stop();}catch{}process.exit(1);};process.on('uncaughtException',f);process.on('unhandledRejection',f);}
