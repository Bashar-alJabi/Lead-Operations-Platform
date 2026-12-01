import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sha256 } from '../src/security.js';
import { processOneMessagingJob } from '../src/messaging/send-worker.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated TEST_DATABASE_URL required');

test('Agent offboarding atomically disposes active work, respects current routing eligibility and preserves closed history', async t => {
  process.env.APP_ORIGIN='http://127.0.0.1:5173';
  const db=createDatabase(url),app=await buildApp(db,{logger:false});
  t.after(async()=>{await app.close();await db.end();});
  await db.begin(async tx=>{
    await tx`SET LOCAL client_min_messages TO warning`;
    await tx`TRUNCATE background_job CASCADE`;
    await tx`TRUNCATE organization CASCADE`;
  });
  const [org]=await db`INSERT INTO organization(name) VALUES('Offboarding fixture') RETURNING id`;
  const [home,away]=await db`INSERT INTO branch(organization_id,name) VALUES(${org!.id},'Home'),(${org!.id},'Away') RETURNING id`;
  async function staff(role: string, branch: string, capacity: number | null = null) {
    const [u]=await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash,capacity)
      VALUES(${org!.id},${branch},${role},'Synthetic staff',${randomUUID()+'@offboard.test'},'fixture',${capacity}) RETURNING id`;
    const token=randomBytes(32).toString('hex');
    const [s]=await db`INSERT INTO user_session(user_id,token_hash,expires_at)
      VALUES(${u!.id},${sha256(token)},clock_timestamp()+interval '1 hour') RETURNING id`;
    return {id:u!.id as string,session:s!.id as string,cookie:'lop_session='+token};
  }
  const manager=await staff('MANAGER',home!.id),otherManager=await staff('MANAGER',away!.id);
  const departing=await staff('AGENT',home!.id),replacement=await staff('AGENT',home!.id,1);
  const unrelated=await staff('AGENT',home!.id),foreignAgent=await staff('AGENT',away!.id);
  const [campaign,restricted]=await db`INSERT INTO campaign(organization_id,branch_id,name,status,routing_method)
    VALUES(${org!.id},${home!.id},'General','ACTIVE','ROUND_ROBIN'),(${org!.id},${home!.id},'Restricted','ACTIVE','ROUND_ROBIN') RETURNING id`;
  await db`INSERT INTO campaign_agent(campaign_id,agent_id) VALUES
    (${campaign!.id},${departing.id}),(${campaign!.id},${replacement.id}),(${restricted!.id},${departing.id})`;
  const api=(method:'GET'|'POST'|'PATCH'|'PUT',path:string,body?:object,actor=manager)=>app.inject({
    method,url:path,payload:body,headers:{origin:process.env.APP_ORIGIN!,cookie:actor.cookie},
  });
  async function lead(campaignId: string, owner: string, open = true) {
    return (await db`INSERT INTO lead(organization_id,branch_id,campaign_id,source_kind,assigned_agent_id,lifecycle,closed_at)
      VALUES(${org!.id},${home!.id},${campaignId},'MANUAL',${owner},${open?'OPEN':'CLOSED'},${open?null:new Date()}) RETURNING id`)[0]!.id as string;
  }
  const first=await lead(campaign!.id,departing.id),second=await lead(campaign!.id,departing.id);
  const reviewLead=await lead(restricted!.id,departing.id),closed=await lead(campaign!.id,departing.id,false);
  const someoneElses=await lead(campaign!.id,unrelated.id);
  for (const id of [first, second, someoneElses]) await db`INSERT INTO follow_up(lead_id,owner_user_id,due_at)
    VALUES(${id},${departing.id},clock_timestamp()+interval '1 hour')`;
  await db`INSERT INTO follow_up(lead_id,owner_user_id,due_at,status,completed_by,completed_at)
    VALUES(${closed},${departing.id},clock_timestamp(),'COMPLETED',${departing.id},clock_timestamp())`;
  const [connection]=await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status)
    VALUES(${org!.id},${home!.id},'MESSAGING','META_WHATSAPP_CLOUD','Synthetic only','CONNECTED') RETURNING id`;
  const [sender]=await db`INSERT INTO messaging_sender(organization_id,connection_id,external_sender_id,display_name,health,operator_enabled)
    VALUES(${org!.id},${connection!.id},'123456789','Synthetic sender','HEALTHY',true) RETURNING id`;
  for (const id of [first, someoneElses]) await db`INSERT INTO conversation
    (lead_id,connection_id,sender_id,channel,participant_ref,controller_type,controller_user_id,state)
    VALUES(${id},${connection!.id},${sender!.id},'WHATSAPP','+15555550123','HUMAN',${departing.id},'HUMAN_ACTIVE')`;
  const [message]=await db.begin(async tx=>{
    const [msg]=await tx`INSERT INTO conversation_message(conversation_id,connection_id,sender_id,direction,author_type,author_user_id,body,delivery_state)
      SELECT id,connection_id,sender_id,'OUTBOUND','HUMAN',${departing.id},'Synthetic queued work','QUEUED'
      FROM conversation WHERE lead_id=${first} RETURNING id`;
    const [job]=await tx`INSERT INTO background_job(queue,kind,payload,idempotency_key)
      VALUES('messaging','SEND_MESSAGE',${tx.json({messageId:msg!.id})},${msg!.id}) RETURNING id`;
    await tx`INSERT INTO outbound_delivery_job(message_id,job_id) VALUES(${msg!.id},${job!.id})`;
    return [msg!];
  });

  const root=`/api/users/${departing.id}`;
  assert.equal((await api('GET',root+'/deactivation',undefined,departing)).statusCode,403);
  assert.equal((await api('GET',root+'/deactivation',undefined,otherManager)).statusCode,403);
  const preview=await api('GET',root+'/deactivation');
  assert.equal(preview.statusCode,200,preview.body);
  assert.deepEqual(preview.json().counts,{leads:3,followups:3,conversations:2});
  assert.deepEqual(preview.json().agents.map((agent:{id:string})=>agent.id),[replacement.id]);
  const plan={active:false,workPlan:{strategy:'TARGET',reason:'Synthetic workload handoff',scopeVersion:0,targetId:replacement.id}};
  assert.equal((await api('PATCH',root+'/status',{...plan,workPlan:{...plan.workPlan,scopeVersion:1}})).statusCode,409);
  assert.equal((await api('PATCH',root+'/status',{...plan,workPlan:{...plan.workPlan,targetId:foreignAgent.id}})).statusCode,409);

  const results=await Promise.all([api('PATCH',root+'/status',plan),api('PATCH',root+'/status',plan)]);
  for (const result of results) assert.equal(result.statusCode,200,result.body);
  assert.deepEqual(results.map(result=>result.json().reassigned).sort(),[0,1]);
  assert.deepEqual(results.map(result=>result.json().review).sort(),[0,2]);
  assert.equal((await api('GET','/api/auth/me',undefined,departing)).statusCode,401);
  assert.equal((await db`SELECT * FROM staff_active_work(${departing.id})`).length,0);
  const owned=await db`SELECT id,assigned_agent_id,needs_attention_reason FROM lead WHERE id IN (${first},${second},${reviewLead},${closed},${someoneElses})`;
  assert.equal(owned.filter(row=>row.assigned_agent_id===replacement.id).length,1);
  assert.equal(owned.find(row=>row.id===reviewLead)!.assigned_agent_id,null);
  assert.equal(owned.find(row=>row.id===someoneElses)!.assigned_agent_id,unrelated.id);
  assert.equal(owned.find(row=>row.id===someoneElses)!.needs_attention_reason,'REVIEW_REQUIRED');
  assert.equal(owned.find(row=>row.id===closed)!.assigned_agent_id,departing.id);
  const openTasks=await db`SELECT lead_id,owner_user_id FROM follow_up WHERE status='OPEN'`;
  assert.equal(openTasks.find(row=>row.lead_id===first)!.owner_user_id,owned.find(row=>row.id===first)!.assigned_agent_id);
  assert.equal(openTasks.find(row=>row.lead_id===someoneElses)!.owner_user_id,null);
  assert.equal((await db`SELECT completed_by FROM follow_up WHERE lead_id=${closed}`)[0]!.completed_by,departing.id);
  assert.equal((await db`SELECT count(*)::int AS total FROM conversation_handoff WHERE from_user_id=${departing.id} AND to_controller<>'AI'`)[0]!.total,2);
  assert.equal((await db`SELECT count(*)::int AS total FROM audit_log WHERE action='USER_DISABLED' AND target_id=${departing.id}`)[0]!.total,1);
  await assert.rejects(db`UPDATE lead SET assigned_agent_id=${departing.id} WHERE id=${reviewLead}`,/AGENT_NOT_ELIGIBLE/);
  await assert.rejects(db`UPDATE follow_up SET owner_user_id=${departing.id} WHERE lead_id=${someoneElses}`,/FOLLOW_UP_OWNER_NOT_ELIGIBLE/);
  await assert.rejects(db`UPDATE conversation SET controller_type='HUMAN',controller_user_id=${departing.id},state='HUMAN_ACTIVE'
    WHERE lead_id=${someoneElses}`,/CONVERSATION_CONTROLLER_INACTIVE/);
  const reopened=await api('POST',`/api/leads/${closed}/lifecycle`,{lifecycle:'OPEN'});
  assert.equal(reopened.statusCode,200,reopened.body);
  assert.equal((await db`SELECT assigned_agent_id FROM lead WHERE id=${closed}`)[0]!.assigned_agent_id,null);
  assert.equal((await db`SELECT reason FROM assignment_history WHERE lead_id=${closed}`)[0]!.reason,'REOPENED_WITH_DISABLED_OWNER');

  assert.equal((await api('PATCH',root+'/status',{active:true})).statusCode,200);
  await db`UPDATE lead SET assigned_agent_id=${departing.id} WHERE id=${first}`;
  await db`UPDATE conversation SET controller_type='HUMAN',controller_user_id=${departing.id},state='HUMAN_ACTIVE'
    WHERE lead_id=${first}`;
  let sends=0;
  assert.equal(await processOneMessagingJob(db,{async sendText(){sends++;return {providerMessageId:'synthetic-unexpected'};}}),true);
  assert.equal(sends,0);
  const [failed]=await db`SELECT delivery_state,last_error_code FROM conversation_message WHERE id=${message.id}`;
  assert.deepEqual({...failed},{delivery_state:'FAILED',last_error_code:'AUTHOR_NO_LONGER_AUTHORIZED'});
  assert.equal((await api('PATCH',root+'/status',{active:false})).statusCode,200);

  const routingAgent=await staff('AGENT',home!.id),revocableManager=await staff('MANAGER',home!.id);
  await db`INSERT INTO campaign_agent(campaign_id,agent_id) VALUES(${campaign!.id},${routingAgent.id})`;
  const pending=await lead(campaign!.id,routingAgent.id);
  const routedPlan={active:false,workPlan:{strategy:'ROUTING',reason:'Redistribute after departure',scopeVersion:0}};
  const routingPath=`/api/users/${routingAgent.id}/status`;
  let locked!:(pid:number)=>void,release!:()=>void;
  const ready=new Promise<number>(resolve=>{locked=resolve;});
  const unblock=new Promise<void>(resolve=>{release=resolve;});
  const hold=db.begin(async tx=>{
    await tx`SELECT id FROM branch WHERE id=${home!.id} FOR NO KEY UPDATE`;
    locked((await tx`SELECT pg_backend_pid() AS pid`)[0]!.pid);
    await unblock;
  });
  const pid=await ready,running=api('PATCH',routingPath,routedPlan,revocableManager);
  let waiting=false;
  try {
    for (let i=0;i<200&&!waiting;i++) {
      waiting=(await db`SELECT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE a.datname=current_database()
        AND a.wait_event_type='Lock' AND ${pid}=ANY(pg_blocking_pids(a.pid))) AS waiting`)[0]!.waiting;
      if(!waiting)await delay(10);
    }
    assert.equal(waiting,true);
    await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE id=${revocableManager.session}`;
  } finally {release();await hold;}
  assert.equal((await running).json().error,'STAFF_SCOPE_ACCESS_REVOKED');
  assert.equal((await db`SELECT assigned_agent_id FROM lead WHERE id=${pending}`)[0]!.assigned_agent_id,routingAgent.id);
  assert.equal((await db`SELECT count(*)::int AS total FROM audit_log WHERE action='USER_DISABLED' AND target_id=${routingAgent.id}`)[0]!.total,0);
  const capacity=await api('PUT',`/api/users/${replacement.id}/agent-profile`,{
    version:0,name:'Synthetic staff',capacity:0,reason:'Pause routing during the renewed plan',
  });
  assert.equal(capacity.statusCode,200,capacity.body);
  const disabled=await api('PATCH',routingPath,routedPlan);
  assert.equal(disabled.statusCode,200,disabled.body);
  assert.equal(disabled.json().review,1,'the last candidate is already at capacity');
  const intake=await api('POST','/api/leads',{branchId:home!.id,campaignId:campaign!.id,contact:{name:'New synthetic intake',email:randomUUID()+'@offboard.test'}});
  assert.equal(intake.statusCode,201,intake.body);
  assert.equal((await db`SELECT assigned_agent_id FROM lead WHERE id=${intake.json().id}`)[0]!.assigned_agent_id,null);
});
