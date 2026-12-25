// Independent Claude Review evidence. Generates two reproductions: one unknown outcome stops the connection; one failing intake record blocks the queue.
// Findings: CLAUDE-001, 003, 005. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {readFileSync as r,writeFileSync as w} from 'node:fs';
const d='dist/test-integration/';
// 1. WARNING outage + AI context hash
let s=r(d+'message-recovery.test.js','utf8');
let k=s.indexOf('const first = await enqueue()');if(k<0)throw 1;
s=s.slice(0,k)+`
 const {resolveConfiguredSender}=await import('../src/messaging/sender-resolution.js');
 const {effectiveCampaignContext}=await import('../src/ai/effective-context.js');
 const hash=()=>db.begin(async tx=>{const [c]=await tx\`SELECT * FROM campaign WHERE id=\${campaign}\`;const [b]=await tx\`SELECT * FROM branch WHERE id=\${branch}\`;return (await effectiveCampaignContext(tx,org,c,b)).hash;});
 const status=async()=>(await db\`SELECT c.status,s.health FROM integration_connection c JOIN messaging_sender s ON s.connection_id=c.id WHERE c.id=\${connection}\`)[0];
 const h1=await hash();await db\`UPDATE messaging_sender SET health='DEGRADED' WHERE id=\${sender}\`;const h2=await hash();
 await db\`UPDATE messaging_sender SET health='HEALTHY' WHERE id=\${sender}\`;const h3=await hash();
 console.log('REPRO-HASH healthy==degraded:',h1===h2,' healthy==healthy-again:',h1===h3);
 // a second lead + conversation in the same branch, same connection
 const c2=(await db\`INSERT INTO contact (organization_id,name,phone,phone_normalized) VALUES (\${org},'Other','+15550003333','+15550003333') RETURNING id\`)[0].id;
 await db\`INSERT INTO messaging_consent (contact_id,channel,status,source) VALUES (\${c2},'WHATSAPP','GRANTED','TEST')\`;
 const l2=(await db\`INSERT INTO lead (organization_id,branch_id,campaign_id,contact_id,source_kind,assigned_agent_id) VALUES (\${org},\${branch},\${campaign},\${c2},'MANUAL',\${identities.second.id}) RETURNING id\`)[0].id;
 const s2=(await db\`INSERT INTO messaging_sender (organization_id,connection_id,external_sender_id,display_name,health,operator_enabled,capabilities) VALUES (\${org},\${connection},'15550009999','Second sender','HEALTHY',true,'{"text":true,"template":true}'::jsonb) RETURNING id\`)[0].id;
 const cv2=(await db\`INSERT INTO conversation (lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state) VALUES (\${l2},\${connection},\${s2},'WHATSAPP','+15550003333','HUMAN',\${identities.second.id},'HUMAN_ACTIVE') RETURNING id\`)[0].id;
 await db\`INSERT INTO conversation_message (conversation_id,connection_id,sender_id,direction,author_type,body,provider_message_id,delivery_state,received_at) VALUES (\${cv2},\${connection},\${s2},'INBOUND','CUSTOMER','hi','wamid.in2','RECEIVED',now()-interval '1 second')\`;
 const send2=(body)=>api('POST','/api/conversations/'+cv2+'/messages','second',{body,idempotencyKey:randomUUID()});
 const q=await send2('queued before incident');console.log('REPRO other conversation enqueue before incident',q.statusCode);
 await db\`UPDATE background_job SET run_after=now()+interval '1 hour'\`;
 await enqueue('one message');
 await processOneMessagingJob(db,{sendText:async()=>{throw new ProviderSendError('UNKNOWN','PROVIDER_SEND_OUTCOME_UNKNOWN');}});
 console.log('REPRO after one UNKNOWN',JSON.stringify(await status()));
 await db\`UPDATE background_job SET run_after=now() WHERE status='QUEUED'\`;
 console.log('REPRO already queued message of other conversation/sender is picked up:',await processOneMessagingJob(db,success));
 const blocked=await send2('after incident');console.log('REPRO other conversation enqueue after incident',blocked.statusCode,blocked.body);
 console.log('REPRO other conversation attention',(await db\`SELECT needs_attention_reason FROM conversation WHERE id=\${cv2}\`)[0].needs_attention_reason);
 // genuine acknowledgement by manager and later delivery callback
 await acknowledge('SEND_OUTCOME_UNKNOWN');console.log('REPRO after manager acknowledgement',JSON.stringify(await status()));
 const ts=(await db\`INSERT INTO conversation_message (conversation_id,connection_id,sender_id,direction,author_type,author_user_id,body,provider_message_id,delivery_state,sent_at) VALUES (\${cv},\${connection},\${sender},'OUTBOUND','HUMAN',\${identities.agent.id},'x','wamid.later','SENT',now()) RETURNING id\`)[0];
 const ev=(await db\`INSERT INTO integration_event (connection_id,provider_event_id,event_kind,sender_id,participant_ref,payload) VALUES (\${connection},'deliv','DELIVERY_STATUS',\${sender},'+15550002222',\${db.json({senderExternalId:'15550001111',providerMessageId:'wamid.later',status:'delivered',providerTimestamp:new Date().toISOString()})}) RETURNING id\`)[0].id;
 console.log('REPRO delivery callback',await db.begin(tx=>applyDeliveryEvent(tx,ev)),JSON.stringify(await status()));
 // operator restores connection: what remains blocked?
 await db\`UPDATE integration_connection SET status='CONNECTED' WHERE id=\${connection}\`;
 const still=await send2('after connection restored');console.log('REPRO after restore, direct send in other conversation',still.statusCode,still.body);
 const open=await api('POST','/api/leads/'+l2+'/conversations','second');console.log('REPRO reopen',open.statusCode,open.body);
 const ok=await send2('after re-open');console.log('REPRO send after re-open',ok.statusCode);
});`;
w(d+'repro-warning.js',s);
// 2. poison intake
s=r(d+'source-intake.test.js','utf8');
k=s.indexOf("await db `UPDATE campaign SET status='ACTIVE'");if(k<0)k=s.indexOf("UPDATE campaign SET status='ACTIVE'")-9;
const line=s.lastIndexOf('\n',k)+1;
s=s.slice(0,line)+`
 await db\`UPDATE campaign SET status='ACTIVE' WHERE id=\${campaign}\`;
 await db.unsafe("CREATE FUNCTION review_fault() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.name='POISON' THEN RAISE EXCEPTION 'REVIEW_FAULT';END IF;RETURN NEW;END$$; CREATE TRIGGER review_fault BEFORE INSERT ON contact FOR EACH ROW EXECUTE FUNCTION review_fault()");
 const bad=await submit({name:'POISON',phone:'+15550004444'});const good=[];for(let i=0;i<3;i++)good.push(await submit({name:'Good '+i,phone:'+1555000555'+i}));
 let thrown=0;for(let i=0;i<20;i++){try{if(!await processOneSourceIntake(db))break;}catch(e){thrown++;}}
 const states=[];for(const x of [bad,...good]){const z=await row(x.id);states.push(z.state+'/'+z.intake_attempts);}
 console.log('REPRO intake cycles failed',thrown,'of 20; states bad,good..',states.join(' '));
 await db.unsafe('DROP TRIGGER review_fault ON contact; DROP FUNCTION review_fault()');
});`;
w(d+'repro-intake.js',s);
