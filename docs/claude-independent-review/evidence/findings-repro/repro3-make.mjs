// Independent Claude Review evidence. Generates the shared-contact permission checks.
// Findings: CLAUDE-024, 034. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {readFileSync as r,writeFileSync as w} from 'node:fs';
const d='dist/test-integration/';let s=r(d+'message-recovery.test.js','utf8');const k=s.indexOf('const first = await enqueue()');
w(d+'repro3-consent.js',s.slice(0,k)+`
 const c2=(await db\`INSERT INTO campaign (organization_id,branch_id,name,status) VALUES (\${org},\${otherBranch},'Other branch','ACTIVE') RETURNING id\`)[0].id;
 const get=async(n,l=lead)=>{const r=await api('GET','/api/leads/'+l+'/messaging-consent',n);return r.statusCode+' '+r.body.slice(0,330);};
 const put=async(n,b,l=lead)=>{const v=(await db\`SELECT version FROM messaging_consent WHERE contact_id=\${contact}\`)[0].version;const r=await api('PUT','/api/leads/'+l+'/messaging-consent',n,{version:v,evidence:null,source:'Customer asked',doNotContact:false,...b});return r.statusCode+' '+r.body.slice(0,120);};
 console.log('REPRO not shared: manager revoke',await put('manager',{status:'REVOKED'}));console.log('REPRO not shared: manager re-grant',await put('manager',{status:'GRANTED',evidence:'Signed form, branch A internal note'}));
 console.log('REPRO agent revoke',await put('agent',{status:'REVOKED'}));
 const l2=(await db\`INSERT INTO lead (organization_id,branch_id,campaign_id,contact_id,source_kind) VALUES (\${org},\${otherBranch},\${c2},\${contact},'MANUAL') RETURNING id\`)[0].id;
 console.log('REPRO shared: branch A manager revoke',await put('manager',{status:'REVOKED'}));console.log('REPRO shared: branch A manager do-not-contact',await put('manager',{status:'GRANTED',evidence:'x',doNotContact:true}));
 console.log('REPRO shared: branch B manager revoke',await put('other',{status:'REVOKED'},l2));console.log('REPRO shared: branch B manager reads',await get('other',l2));
 const q=await api('POST','/api/conversations/'+cv+'/messages','agent',{body:'still sendable',idempotencyKey:randomUUID()});console.log('REPRO after refused revoke, new message accepted',q.statusCode);
 console.log('REPRO shared: admin revoke',await put('admin',{status:'REVOKED'}));let n=0;await processOneMessagingJob(db,{sendText:async()=>{n++;return{providerMessageId:'x'}}});console.log('REPRO provider calls after admin revoke',n);
});`);
