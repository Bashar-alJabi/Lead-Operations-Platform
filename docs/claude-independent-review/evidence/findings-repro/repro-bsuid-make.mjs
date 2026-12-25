// Independent Claude Review evidence. Generates the first reproduction of the lost batch: a customer without a phone number, and status "played".
// Findings: CLAUDE-002. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import fs from 'node:fs';let s=fs.readFileSync('dist/test-integration/messaging-events.test.js','utf8');
const i=s.indexOf('const webhook = async');const j=s.indexOf('};',i)+2;
s=s.slice(0,j)+`
 const ts=()=>String(Math.floor(Date.now()/1000));const n=async()=>(await db\`SELECT count(*)::int n FROM integration_event\`)[0].n;
 const phone={id:'wamid.a',from:'15550002222',timestamp:ts(),type:'text',text:{body:'with phone'}};
 const hidden={id:'wamid.b',from_user_id:'US.13491208655302741918',timestamp:ts(),type:'text',text:{body:'username user'}};
 let r=await webhook(envelope({messages:[phone]}));console.log('REPRO phone only',r.statusCode,r.body,'stored',await n());
 r=await webhook(envelope({contacts:[{profile:{name:'X',username:'x'},user_id:hidden.from_user_id}],messages:[hidden]}));console.log('REPRO username user without phone',r.statusCode,r.body,'stored',await n());
 r=await webhook(envelope({messages:[{...phone,id:'wamid.c'},hidden]}));console.log('REPRO mixed batch',r.statusCode,r.body,'stored',await n());
 r=await webhook(envelope({statuses:[{id:'wamid.reference',status:'played',timestamp:ts(),recipient_id:'15550002222'}]}));console.log('REPRO played status',r.statusCode,r.body);
 r=await webhook(envelope({statuses:[{id:'wamid.reference',status:'delivered',timestamp:ts(),recipient_id:'15550002222'},{id:'wamid.reference',status:'played',timestamp:ts(),recipient_id:'15550002222'}]}));console.log('REPRO delivered+played batch',r.statusCode,'stored',await n());
 const c=(await db\`SELECT status,last_failure_at,last_error_code FROM integration_connection WHERE id=\${connection}\`)[0];console.log('REPRO connection shows failure?',JSON.stringify(c));
});`;fs.writeFileSync('dist/test-integration/repro-bsuid.test.js',s);
