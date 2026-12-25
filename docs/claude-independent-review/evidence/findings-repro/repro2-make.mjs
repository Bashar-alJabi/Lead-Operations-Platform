// Independent Claude Review evidence. Generates the outage comparison, crash after dispatch, withdrawn permission while queued, and six workers on one sender.
// Findings: CLAUDE-001. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {readFileSync as r,writeFileSync as w} from 'node:fs';
const d='dist/test-integration/';
let s=r(d+'message-recovery.test.js','utf8');
const k=s.indexOf('const first = await enqueue()');if(k<0)throw 1;
w(d+'repro2-outage.js',s.slice(0,k)+`
 const extra=[];
 for(let i=0;i<5;i++){
  const c=(await db\`INSERT INTO contact (organization_id,name,phone,phone_normalized) VALUES (\${org},'C','+1555100000'||\${i}::text,'+1555100000'||\${i}::text) RETURNING id\`)[0].id;
  await db\`INSERT INTO messaging_consent (contact_id,channel,status,source) VALUES (\${c},'WHATSAPP','GRANTED','TEST')\`;
  const l=(await db\`INSERT INTO lead (organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id) VALUES (\${org},\${branch},\${campaign},\${c},'MANUAL',\${identities.agent.id}) RETURNING id\`)[0].id;
  const v=(await db\`INSERT INTO conversation (lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state) VALUES (\${l},\${connection},\${sender},'WHATSAPP','+1555100000'||\${i}::text,'HUMAN',\${identities.agent.id},'HUMAN_ACTIVE') RETURNING id\`)[0].id;
  await db\`INSERT INTO conversation_message (conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at) VALUES (\${v},\${connection},\${sender},'INBOUND','CUSTOMER','hi',\${'wamid.x'+i},'RECEIVED',now()-interval '1 second')\`;
  extra.push({c,l,v});
 }
 const post=(x,name='agent')=>api('POST','/api/conversations/'+x.v+'/messages',name,{body:'queued '+randomUUID(),idempotencyKey:randomUUID()});
 const tally=async()=>JSON.stringify((await db\`SELECT delivery_state,last_error_code,count(*)::int n FROM conversation_message WHERE direction='OUTBOUND' GROUP BY 1,2 ORDER BY 1,2\`).map(x=>[x.delivery_state,x.last_error_code,x.n]));
 const conn=async()=>(await db\`SELECT status,last_error_code FROM integration_connection WHERE id=\${connection}\`)[0];
 const reset=async()=>{await db\`UPDATE background_job SET status='DEAD',locked_until=NULL WHERE status IN ('QUEUED','RUNNING')\`;await db\`DELETE FROM sender_outbound_lease\`;await db\`UPDATE integration_connection SET status='CONNECTED',last_error_code=NULL,cooldown_until=NULL WHERE id=\${connection}\`;await db\`UPDATE messaging_sender SET cooldown_until=NULL WHERE id=\${sender}\`;await db\`UPDATE conversation SET needs_attention_reason=NULL,state='HUMAN_ACTIVE'\`;};
 calls=0;const down={sendText:async()=>{calls++;throw new ProviderSendError('UNKNOWN','PROVIDER_SEND_OUTCOME_UNKNOWN');}};
 // A: provider outage, present behaviour
 for(const x of extra){const q=await post(x);if(q.statusCode!==202)console.log('REPRO enqueue',q.statusCode,q.body);}
 calls=0;for(let i=0;i<10;i++)if(!await processOneMessagingJob(db,down))break;
 console.log('REPRO A outage, present: provider calls',calls,await tally(),JSON.stringify(await conn()));
 // B: same outage if WARNING were simply usable (status put back after each send)
 for(let i=0;i<10;i++){await db\`UPDATE integration_connection SET status='CONNECTED' WHERE id=\${connection}\`;if(!await processOneMessagingJob(db,down))break;}
 console.log('REPRO B outage, if WARNING stayed usable: provider calls',calls,await tally());
 // C: crash after dispatch leaves the connection usable
 await reset();const q=await post(extra[0]);console.log('REPRO C enqueue',q.statusCode);
 const never={sendText:()=>new Promise(()=>{})};void processOneMessagingJob(db,never);await delay(1500);
 await db\`UPDATE background_job SET locked_until=now()-interval '1 second' WHERE status='RUNNING'\`;await db\`UPDATE sender_outbound_lease SET locked_until=now()-interval '1 second'\`;
 await processOneMessagingJob(db,success);
 console.log('REPRO C crash after dispatch',JSON.stringify((await db\`SELECT delivery_state,last_error_code FROM conversation_message WHERE id=\${q.json().id}\`)[0]),JSON.stringify(await conn()));
 // D: withdrawal and role changes while a message is queued
 const D=async(label,x,change,undo)=>{await reset();const q=await post(x);await change();let sent=0;await processOneMessagingJob(db,{sendText:async()=>{sent++;return{providerMessageId:'wamid.'+randomUUID()}}});
  console.log('REPRO D',label,'enqueue',q.statusCode,'provider calls',sent,JSON.stringify((await db\`SELECT delivery_state,last_error_code FROM conversation_message WHERE id=\${q.json().id}\`)[0]));await undo?.();};
 await D('consent revoked while queued',extra[1],()=>db\`UPDATE messaging_consent SET status='REVOKED' WHERE contact_id=\${extra[1].c}\`);
 await D('do-not-contact while queued',extra[2],()=>db\`UPDATE messaging_consent SET do_not_contact=true WHERE contact_id=\${extra[2].c}\`.catch(e=>console.log('REPRO D note',e.message)));
 await D('lead reassigned while queued',extra[3],()=>db\`UPDATE lead SET assigned_agent_id=\${identities.second.id} WHERE id=\${extra[3].l}\`);
 await D('author deactivated while queued',extra[4],()=>db\`UPDATE user_account SET active=false WHERE id=\${identities.agent.id}\`.catch(e=>console.log('REPRO D note',e.message)),()=>db\`UPDATE user_account SET active=true WHERE id=\${identities.agent.id}\`.catch(e=>console.log('REPRO D note',e.message)));
 // E: revocation arriving during the provider call waits for nothing and is recorded
 await reset();const e=await post(extra[0]);let revokedMs=null;const t0=Date.now();
 await processOneMessagingJob(db,{sendText:async()=>{const t=Date.now();await db\`UPDATE messaging_consent SET status='REVOKED' WHERE contact_id=\${extra[0].c}\`;revokedMs=Date.now()-t;return{providerMessageId:'wamid.e'}}});
 console.log('REPRO E revoke during provider call took ms',revokedMs,'enqueue',e.statusCode);
 // F: parallel workers, one sender, one conversation each
 await reset();for(const x of extra)await db\`UPDATE messaging_consent SET status='GRANTED' WHERE contact_id=\${x.c}\`;await db\`UPDATE lead SET assigned_agent_id=\${identities.agent.id}\`;
 let live=0,peak=0;const seen=[];const slow={sendText:async i=>{live++;peak=Math.max(peak,live);await delay(150);live--;seen.push(i.recipient);return{providerMessageId:'wamid.'+randomUUID()}}};
 let ok=0;for(const x of extra)for(let n=0;n<4;n++){if((await post(x)).statusCode===202)ok++;}
 const t1=Date.now();await Promise.all(Array.from({length:6},async()=>{for(let idle=0;idle<15;){if(await processOneMessagingJob(db,slow))idle=0;else{idle++;await delay(60);}}}));
 console.log('REPRO F six workers one sender: accepted',ok,'sent',seen.length,'peak parallel sends',peak,'ms',Date.now()-t1,await tally());
});`);
