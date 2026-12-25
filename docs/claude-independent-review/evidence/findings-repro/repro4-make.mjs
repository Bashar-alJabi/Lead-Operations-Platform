// Independent Claude Review evidence. Generates the AI approval that is voided by sender health.
// Findings: CLAUDE-005. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {readFileSync as r,writeFileSync as w} from 'node:fs';const d='dist/test-integration/';let s=r(d+'ai-copilot-context.test.js','utf8');
const a=s.indexOf('const setup = await managed(');if(a<0)throw 1;
s=s.slice(0,a)+`
 const snd=(await db\`SELECT id,health FROM messaging_sender ORDER BY created_at LIMIT 1\`)[0];
 const view=async()=>{const r=(await managed('GET',runtimePath,undefined,'admin')).json();const c=r.items.find(x=>x.capability==='COPILOT');return {stale:c?.staleConfiguration,enabled:c?.enabled};};
 const use=async()=>{const r=await managed('POST',rewritePath,rewriteBody);return r.statusCode+' '+(r.json().error??'OK');};
 const bd=await db\`UPDATE branch SET default_sender_id=\${snd.id} WHERE id=(SELECT branch_id FROM campaign WHERE id=\${campaign}) RETURNING id\`;console.log('REPRO default sender set',bd.length);
 await db\`UPDATE messaging_sender SET health='DEGRADED' WHERE id=\${snd.id}\`; // state after an accepted test send
 const setup=(await managed('GET',runtimePath,undefined,'admin')).json();
 const ok=await managed('PUT',runtimePath+'/COPILOT',{version:0,enabled:true,reason:'Grant scoped synthetic Copilot inference',contextHash:setup.contextHash,expiresAt:new Date(Date.now()+3600000).toISOString(),requestsPerHour:50,tokensPerHour:90000,concurrency:2},'admin');
 console.log('REPRO approval while DEGRADED',ok.statusCode);console.log('REPRO use before first delivery',await use(),JSON.stringify(await view()));
 await db\`UPDATE messaging_sender SET health='HEALTHY' WHERE id=\${snd.id}\`; // what delivery-events.ts does on the first delivered message
 console.log('REPRO use after first delivered message',await use(),JSON.stringify(await view()));
 await db\`UPDATE messaging_sender SET health='DEGRADED' WHERE id=\${snd.id}\`;console.log('REPRO health back to DEGRADED',await use());
 await db\`UPDATE messaging_sender SET display_name=display_name||' renamed' WHERE id=\${snd.id}\`;console.log('REPRO display name changed only',await use());
});`;
w(d+'repro4-approval.js',s);
