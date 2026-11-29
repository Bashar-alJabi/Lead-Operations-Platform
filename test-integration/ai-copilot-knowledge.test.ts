import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { createDatabase } from '../src/db.js';
import { buildApp } from '../src/app.js';
import { sha256 } from '../src/security.js';
import { emptyKnowledge } from '../src/ai/knowledge.js';
import { emptyQualification } from '../src/ai/qualification.js';
import { processOneKnowledgeAsset } from '../src/ai/knowledge-asset-worker.js';
import type { MediaStorage } from '../src/media/storage.js';
const url=process.env.TEST_DATABASE_URL;if(!url || new URL(url).pathname!=='/lead_operations_test')throw new Error('Isolated TEST_DATABASE_URL required');
test('Approved Human Campaign Knowledge excludes drafts and foreign scopes, permits only current Published scanned approved files, rechecks storage/ownership/publication and audits without AI or customer writes',async(t)=>{
  process.env.APP_ORIGIN='http://127.0.0.1:5173';const db=createDatabase(url),objects=new Map<string,Buffer>();let storageReads=0,corrupt=false,duringRead:(()=>Promise<void>)|null=null;
  const storage:MediaStorage={ backend:'LOCAL',put:async(k,b)=>{ objects.set(k,Buffer.from(b)); },get:async(k)=>{ storageReads++;if(duringRead)await duringRead();return corrupt ? Buffer.from('corrupt') : objects.get(k)!; },remove:async(k)=>{ objects.delete(k); } };
  const app=await buildApp(db,{ logger:false,globalRateLimitMax:10000,mediaStorage:storage });const beforeFetch=globalThis.fetch;let providerCalls=0;globalThis.fetch=async()=>{ providerCalls++;throw new Error('No provider needed for native Published read'); };t.after(async()=>{ globalThis.fetch=beforeFetch;await app.close();await db.end(); });
  await db.begin(async(tx)=>{ await tx`SET LOCAL client_min_messages TO warning`;await tx`TRUNCATE background_job CASCADE`;await tx`TRUNCATE organization CASCADE`; });
  const org=(await db`INSERT INTO organization(name) VALUES ('Published scoped read') RETURNING id`)[0]!.id,foreign=(await db`INSERT INTO organization(name) VALUES ('Foreign') RETURNING id`)[0]!.id,branch=(await db`INSERT INTO branch(organization_id,name) VALUES (${org},'A') RETURNING id`)[0]!.id,otherBranch=(await db`INSERT INTO branch(organization_id,name) VALUES (${org},'B') RETURNING id`)[0]!.id;
  const a=(await db`INSERT INTO campaign(organization_id,branch_id,name) VALUES (${org},${branch},'A') RETURNING id`)[0]!.id,b=(await db`INSERT INTO campaign(organization_id,branch_id,name) VALUES (${org},${branch},'B') RETURNING id`)[0]!.id,users:Record<string,{ id:string;session:string;cookie:string }>={};
  for(const [name,role,bid,oid] of [['manager','MANAGER',branch,org],['agent','AGENT',branch,org],['second','AGENT',branch,org],['other','MANAGER',otherBranch,org],['foreign','SUPER_ADMIN',null,foreign]] as const){ const id=(await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash) VALUES (${oid},${bid},${name},${role},${name+'@readknowledge.test'},'synthetic-only') RETURNING id`)[0]!.id,token=randomBytes(32).toString('hex');
    const session=(await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES (${id},${sha256(token)},clock_timestamp()+interval '1 hour') RETURNING id`)[0]!.id;users[name]={ id,session,cookie:'lop_session='+token }; }
  const lead=(await db`INSERT INTO lead(organization_id,branch_id,campaign_id,source_kind,assigned_agent_id) VALUES (${org},${branch},${a},'MANUAL',${users.agent!.id}) RETURNING id`)[0]!.id,mc=(await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status) VALUES (${org},${branch},'MESSAGING','META_WHATSAPP_CLOUD','Synthetic','CONNECTED') RETURNING id`)[0]!.id;
  const sender=(await db`INSERT INTO messaging_sender(organization_id,connection_id,display_name,external_sender_id,health,operator_enabled,capabilities) VALUES (${org},${mc},'Synthetic','15551234567','HEALTHY',true,'{"text":true}') RETURNING id`)[0]!.id,cv=(await db`INSERT INTO conversation(lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state) VALUES (${lead},${mc},${sender},'WHATSAPP','+15557654321','HUMAN',${users.agent!.id},'HUMAN_ACTIVE') RETURNING id`)[0]!.id;
  const root='/api/conversations/'+cv+'/ai-campaign-knowledge',kr='/api/ai/campaigns/'+a+'/knowledge',kb='/api/ai/campaigns/'+b+'/knowledge';
  const api=(method:'GET'|'POST'|'PUT',path:string,payload?:object,actor='manager')=>app.inject({ method,url:path,payload,headers:{ origin:process.env.APP_ORIGIN!,cookie:users[actor]!.cookie } });
  const drafts=`/api/conversations/${cv}/copilot-drafts`;
  const next={kind:'NEXT_QUESTION',language:'en'};
  const missing=await api('POST',drafts,next,'agent');assert.equal(missing.statusCode,200,missing.body);assert.equal(missing.json().text,null);
  for(const who of ['second','other','foreign'])assert.equal((await api('POST',drafts,next,who)).statusCode,404);
  assert.equal((await api('POST',drafts,next)).statusCode,409);
  const hiddenField=await api('POST','/api/fields',{scope:'BRANCH',branchId:branch,key:'private_copilot_question',
    label:'Private question field',fieldType:'TEXT',valueMode:'MANUAL',options:[],validation:{}});
  assert.equal(hiddenField.statusCode,201,hiddenField.body);
  const hiddenId=hiddenField.json().id;
  const bind=await api('PUT',`/api/campaigns/${a}/fields/${hiddenId}`,{active:true,position:0,requiredStage:'NONE',
    visibleToAgent:false,editableByAgent:false,visibleToManager:true,editableByManager:true,showInTable:true,
    showInDetails:true,filterable:true,usableByAutomation:false,usableByAi:true});
  assert.equal(bind.statusCode,200,bind.body);
  const hidden={id:randomUUID(),prompt:'Internal qualification prompt',fieldId:hiddenId,required:true};
  const question={id:randomUUID(),prompt:'Which time works for you? <img literal>',fieldId:null,required:true};
  const remaining={id:randomUUID(),prompt:'Preferred day?',fieldId:null,required:false};
  const config=await api('PUT',`/api/ai/campaigns/${a}/qualification`,{version:0,
    definition:{...emptyQualification(),enabled:true,questions:[hidden,question,remaining]},reason:'Scoped Copilot draft fixture'});
  assert.equal(config.statusCode,200,config.body);
  const suggested=await api('POST',drafts,next,'agent');assert.equal(suggested.statusCode,200,suggested.body);
  assert.equal(suggested.headers['cache-control'],'private, no-store');
  assert.deepEqual(suggested.json(),{kind:'NEXT_QUESTION',text:question.prompt,questionId:question.id,qualificationVersion:1});
  assert.equal(suggested.body.includes(hidden.prompt),false);
  const followUp=await api('POST',drafts,{kind:'FOLLOW_UP',language:'fr'},'agent');assert.equal(followUp.statusCode,200,followUp.body);
  assert.ok(followUp.json().text.startsWith('Bonjour'));assert.ok(followUp.json().text.endsWith(question.prompt));
  const answer=await api('PUT',`/api/leads/${lead}/qualification/answers/${question.id}`,{
    requestId:randomUUID(),definitionVersion:1,answerVersion:0,fieldValueVersion:null,value:'Afternoon',
  },'agent');assert.equal(answer.statusCode,200,answer.body);
  assert.equal((await api('POST',drafts,next,'agent')).json().questionId,remaining.id);
  const draftAudits=await db`SELECT detail FROM audit_log WHERE action='AI_COPILOT_DRAFT_PREPARED' AND target_id=${cv}`;
  assert.equal(draftAudits.length,4);assert.equal(JSON.stringify(draftAudits).includes(question.prompt),false);
  assert.equal((await api('GET',root,undefined,'agent')).statusCode,409);
  const upload=async(scope=kr,text='Approved file <img literal>')=>{ const r=await app.inject({ method:'POST',url:scope+'/assets?'+new URLSearchParams({ key:randomUUID(),label:'Approved <img literal>',mime:'text/plain' }),payload:Buffer.from(text),headers:{ 'content-type':'application/octet-stream',origin:process.env.APP_ORIGIN!,cookie:users.manager!.cookie } });assert.equal(r.statusCode,201,r.body);return r.json().id as string; };
  const id=await upload(),privateId=await upload(kb,'PRIVATE_CAMPAIGN_B_FILE'),queuedId=await upload();
  for(let n=0;n<3;n++)await processOneKnowledgeAsset(db,{ storage,scanner:{ scan:async()=>({ clean:true,version:'SyntheticReadScanner/test-only' }) } });
  assert.equal((await api('POST',kr+'/assets/'+id+'/review',{ version:3,decision:'APPROVED',reason:'Approve scoped native business facts' })).statusCode,201);
  assert.equal((await api('POST',kb+'/assets/'+privateId+'/review',{ version:3,decision:'APPROVED',reason:'Separate Campaign private file' })).statusCode,201);
  const content={ ...emptyKnowledge(),sections:{ ...emptyKnowledge().sections,prices:'Approved 100 EUR <img src=x onerror=alert(1)>' },faqs:[{ question:'Current question',answer:'Approved FAQ' }],links:[{ label:'Approved link',url:'https://example.test/approved' }],assets:[id] };
  const publish=async(scope:string,body:object,version=0)=>{ assert.equal((await api('PUT',scope+'/draft',{ version,content:body,reason:'Approved Published read' })).statusCode,200);assert.equal((await api('POST',scope+'/publish',{ version:version+1,requestId:randomUUID(),reason:'Publish approved scope' })).statusCode,201); };
  await publish(kr,content);await publish(kb,{ ...emptyKnowledge(),sections:{ ...emptyKnowledge().sections,prices:'PRIVATE_CAMPAIGN_B_PRICE' },
    faqs:[{question:'Current question',answer:'PRIVATE_CAMPAIGN_B_FAQ'}],assets:[privateId] });
  const [message]=await db`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,body,delivery_state,received_at)
    VALUES(${cv},${mc},${sender},'INBOUND','CUSTOMER','Current question?','RECEIVED',clock_timestamp()) RETURNING id`;
  const suggestReply={kind:'SUGGEST_REPLY',language:'en'};
  const reply=await api('POST',drafts,suggestReply,'agent');assert.equal(reply.statusCode,200,reply.body);
  assert.deepEqual(reply.json(),{kind:'SUGGEST_REPLY',text:'Approved FAQ',knowledgeVersion:1,sourceMessageId:message!.id,faqPosition:0});
  assert.equal(reply.body.includes('PRIVATE_CAMPAIGN_B_FAQ'),false);
  const [unmatched]=await db`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,body,delivery_state,received_at,created_at)
    SELECT conversation_id,connection_id,sender_id,'INBOUND','CUSTOMER','Different question','RECEIVED',received_at,created_at+interval '1 millisecond'
    FROM conversation_message WHERE id=${message!.id} RETURNING id`;
  assert.equal((await api('POST',drafts,suggestReply,'agent')).json().text,null);
  const read=await api('GET',root,undefined,'agent');assert.equal(read.statusCode,200,read.body);assert.equal(read.json().tool,'getCampaignKnowledge');assert.equal(read.json().version,1);assert.ok(read.json().publishedAt);assert.equal(read.json().assets[0].extractedText,'Approved file <img literal>');assert.equal(read.json().providerInvoked,false);
  for(const hidden of ['PRIVATE_CAMPAIGN_B','storage_key','storage_backend','approvedBy','approvalReason','credential','session_id'])assert.equal(read.body.includes(hidden),false);
  for(const who of ['second','other','foreign']){ assert.equal((await api('GET',root,undefined,who)).statusCode,404);assert.equal((await api('GET',root+'/assets/'+id+'/download?version=1',undefined,who)).statusCode,404); }
  const path=root+'/assets/'+id+'/download?version=1',beforeDenied=storageReads;
  for(const asset of [privateId,queuedId])assert.equal((await api('GET',root+'/assets/'+asset+'/download?version=1',undefined,'agent')).statusCode,404);assert.equal(storageReads,beforeDenied);
  const file=await api('GET',path,undefined,'agent');assert.equal(file.statusCode,200,file.body);assert.equal(file.rawPayload.toString(),'Approved file <img literal>');assert.equal(file.headers['cache-control'],'private, no-store');assert.match(file.headers['content-disposition'] as string,/attachment; filename="knowledge-.*\.txt"/);assert.equal(file.headers['content-security-policy'],"sandbox; default-src 'none'");
  assert.equal((await api('PUT',kr+'/draft',{ version:1,content:{ ...content,sections:{ ...content.sections,prices:'PRIVATE_UNPUBLISHED_PRICE' } },reason:'Unpublished must stay private' })).statusCode,200);assert.equal((await api('GET',root,undefined,'agent')).body.includes('PRIVATE_UNPUBLISHED'),false);
  corrupt=true;assert.equal((await api('GET',path,undefined,'agent')).statusCode,503);corrupt=false;
  duringRead=async()=>{ await db`UPDATE lead SET assigned_agent_id=${users.second!.id} WHERE id=${lead}`; };assert.equal((await api('GET',path,undefined,'agent')).statusCode,404);duringRead=null;await db`UPDATE lead SET assigned_agent_id=${users.agent!.id} WHERE id=${lead}`;
  duringRead=async()=>{ await publish(kr,{ ...emptyKnowledge(),sections:{ ...emptyKnowledge().sections,prices:'New approved 120 EUR' } },2); };assert.equal((await api('GET',path,undefined,'agent')).statusCode,409);duringRead=null;
  const newer=(await api('GET',root,undefined,'agent')).json();assert.equal(newer.version,2);assert.equal(newer.assets.length,0);assert.notEqual(newer.hash,read.json().hash);assert.equal((await api('GET',root+'/assets/'+id+'/download?version=2',undefined,'agent')).statusCode,404);
  assert.equal((await api('POST',drafts,suggestReply,'agent')).json().text,null);
  assert.equal((await db`SELECT content FROM ai_knowledge_publication WHERE campaign_id=${a} AND version=1`)[0]!.content.sections.prices,content.sections.prices);
  const audits=await db`SELECT action,detail FROM audit_log WHERE action LIKE 'AI_COPILOT_PUBLISHED_%'`;assert.ok(audits.some(r=>r.action==='AI_COPILOT_PUBLISHED_ASSET_DOWNLOAD'));assert.ok(audits.every(r=>r.detail.leadId===lead && r.detail.campaignId===a));assert.equal(JSON.stringify(audits).includes('Approved file'),false);
  await db`CREATE FUNCTION knowledge_read_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='AI_COPILOT_PUBLISHED_KNOWLEDGE_READ' THEN RAISE EXCEPTION 'SYNTHETIC_AUDIT_FAILURE';END IF;RETURN NEW;END $$`;await db`CREATE TRIGGER knowledge_read_test_audit_failure BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION knowledge_read_test_audit_failure()`;
  try { const denied=await api('GET',root,undefined,'agent');assert.equal(denied.statusCode,500);assert.equal(denied.body.includes(content.sections.prices),false); }finally { await db`DROP TRIGGER knowledge_read_test_audit_failure ON audit_log`;await db`DROP FUNCTION knowledge_read_test_audit_failure()`; }
  await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE id=${users.agent!.session}`;assert.equal((await api('GET',root,undefined,'agent')).statusCode,401);
  assert.equal((await api('POST',drafts,next,'agent')).statusCode,401);
  await db`UPDATE branch SET active=false WHERE id=${branch}`;assert.equal((await api('GET',root)).statusCode,409);await db`UPDATE branch SET active=true WHERE id=${branch}`;await db`UPDATE conversation SET controller_type='NONE',controller_user_id=NULL,state='CLOSED' WHERE id=${cv}`;assert.equal((await api('GET',root)).statusCode,409);
  assert.equal(providerCalls,0);for(const table of ['ai_campaign_simulation','payment_record','enrollment'])assert.equal((await db`SELECT count(*)::integer AS n FROM ${db(table)}`)[0]!.n,0);
  assert.deepEqual((await db`SELECT id FROM conversation_message ORDER BY created_at`).map(row=>row.id),[message!.id,unmatched!.id]);
});
