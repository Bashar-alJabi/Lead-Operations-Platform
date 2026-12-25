// Independent Claude Review evidence. Chooses the two leads that ui7.mjs and ui10.mjs need; run it before them.
// Findings: CLAUDE-037, 044. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {ownUrl} from './review-guard.mjs';
import postgres from 'postgres';import {readFileSync,writeFileSync} from 'node:fs';
const db=postgres(ownUrl(readFileSync('../out/month-url.txt','utf8').trim()),{max:1,onnotice(){}});
// Both queries are the original ones; the originals were typed into q.mjs and the output saved as out/ui/c2.txt.
// First: an unpaid live transfer request in Paris. Second: a Paris lead without recorded permission.
const rows=[];for(const q of [`select b.name,l.id lead,q.amount::text a,q.currency c,q.reference from bank_transfer_request q join lead l on l.id=q.lead_id join branch b on b.id=l.branch_id left join payment_record p on p.bank_request_id=q.id and p.state='CONFIRMED' where b.name='Paris' and q.mode='LIVE' and p.id is null and l.lifecycle='OPEN' limit 1`,
 `select l.id lead from lead l join branch b on b.id=l.branch_id left join messaging_consent mc on mc.contact_id=l.contact_id where b.name='Paris' and mc.contact_id is null and l.lifecycle='OPEN' and exists(select 1 from operational_conversation cv where cv.lead_id=l.id) and (select count(*) from lead x where x.contact_id=l.contact_id)=1 limit 1`])rows.push(...await db.unsafe(q));
writeFileSync('../out/ui/c2.txt',rows.map(x=>JSON.stringify(x)).join('\n')+'\n');console.log(rows.length===2?'2 cases':'only '+rows.length+' of 2 cases; use a longer month');await db.end();
