// Independent Claude Review evidence. Chooses one conversation for each blocked situation; run it before ui5.mjs.
// Findings: CLAUDE-039, 041. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {ownUrl} from './review-guard.mjs';
import postgres from 'postgres';import {readFileSync,writeFileSync} from 'node:fs';
const db=postgres(ownUrl(readFileSync('../out/month-url.txt','utf8').trim()),{max:1,onnotice(){}});
// The query is the original one; the original was typed into q.mjs and its output saved as out/ui/cases.txt.
const r=await db.unsafe(`with x as (select distinct on (kind) * from (select case when k.status<>'ACTIVE' then 'PAUSED' when cv.needs_attention_reason is not null then cv.needs_attention_reason when coalesce(mc.do_not_contact,false) then 'STOP' when mc.status is distinct from 'GRANTED' then 'NOCONSENT' when (select max(m.received_at) from conversation_message m where m.conversation_id=cv.id and m.direction='INBOUND')<now()-interval '25 hours' then 'OLD24H' else 'FREE' end kind,l.id lead,u.name agent,b.name branch from operational_conversation cv join lead l on l.id=cv.lead_id join branch b on b.id=l.branch_id join campaign k on k.id=l.campaign_id join user_account u on u.id=l.assigned_agent_id left join messaging_consent mc on mc.contact_id=l.contact_id where l.lifecycle='OPEN' and cv.state<>'CLOSED' and u.active) z order by kind,lead) select * from x`);
writeFileSync('../out/ui/cases.txt',r.map(x=>JSON.stringify(x)).join('\n')+'\n');console.log(r.map(x=>x.kind).join(' '));await db.end();
