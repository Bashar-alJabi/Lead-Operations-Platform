// Independent Claude Review evidence. The same search through one index and through the combined condition.
// Findings: CLAUDE-021. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {ownPg} from './review-guard.mjs';
// Review-only: same search meaning, asked as separate indexed lookups; and org-wide analytics cost, on the scratch 1M database
import postgres from 'postgres';import {readFileSync,appendFileSync} from 'node:fs';const {url}=ownPg(JSON.parse(readFileSync('../out/load-pg.json','utf8')));const db=postgres(url,{max:1,onnotice(){}});
const log=(...a)=>{console.log(...a);appendFileSync('../out/search1m.txt',a.join(' ')+'\n');};
const o=(await db`SELECT id FROM organization LIMIT 1`)[0].id;const s=(await db`SELECT c.phone_normalized p,c.name n FROM contact c OFFSET 700000 LIMIT 1`)[0];log('sample',s.p.length,'digits');
const time=async(l,f)=>{const t=[];let r;for(let i=0;i<4;i++){const a=performance.now();r=await f();t.push(performance.now()-a);}log(l,'ms',t.map(x=>x.toFixed(1)).join(' '),'rows',r.length);return r;};
const p=s.p.slice(0,-2);
await time('phone prefix, contact index only',()=>db`SELECT l.id FROM contact c JOIN lead l ON l.contact_id=c.id WHERE c.organization_id=${o} AND c.phone_normalized LIKE ${p+'%'} ORDER BY l.created_at DESC LIMIT 30`);
await time('phone prefix inside OR with owner/campaign (shape of the app)',()=>db`SELECT l.id FROM lead l JOIN contact c ON c.id=l.contact_id WHERE l.organization_id=${o} AND (starts_with(c.phone_normalized,${p}) OR starts_with(c.email_normalized,${p}) OR EXISTS(SELECT 1 FROM user_account u WHERE u.id=l.assigned_agent_id AND starts_with(lower(u.name),${p}))) ORDER BY l.created_at DESC LIMIT 30`);
const e=(await db.unsafe(`EXPLAIN (ANALYZE,BUFFERS,COSTS OFF,TIMING OFF) SELECT l.id FROM lead l JOIN contact c ON c.id=l.contact_id WHERE l.organization_id='${o}' AND (starts_with(c.phone_normalized,'${p}') OR starts_with(c.email_normalized,'${p}')) ORDER BY l.created_at DESC LIMIT 30`)).map(r=>r['QUERY PLAN']);log(e.slice(0,16).join('\n').replaceAll(p,'<phone>').replaceAll(o,'<org>'));
await db.end();
