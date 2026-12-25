// Independent Claude Review evidence. Runs a read query against the disposable month database.
// Findings: -. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {ownUrl} from './review-guard.mjs';
import postgres from 'postgres';import fs from 'fs';
const url=process.env.Q_URL??ownUrl(fs.readFileSync('../out/month-url.txt','utf8').trim());
const db=postgres(url,{max:1,onnotice:()=>{}});
try{ for(const q of process.argv.slice(2)){ const r=await db.unsafe(q);console.log('--',q.slice(0,110),'=>',r.length);for(const x of r.slice(0,40))console.log(JSON.stringify(x)); } }catch(e){console.log('ERR',e.message)} await db.end();
