// Independent Claude Review evidence. What the whole branch sees after one provider timeout.
// Findings: CLAUDE-001. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {world} from './world.mjs';import {randomUUID} from 'node:crypto';const w=await world('biz3');const {db,api,must}=w;const say=(k,...v)=>console.log(k+' |',...v.map(x=>typeof x==='string'?x:JSON.stringify(x)));
const A=await w.branch('Paris','Europe/Paris');for(let i=0;i<6;i++)await w.agent(A,'P'+i);const c1=await w.campaign(A,'Course','ROUND_ROBIN',A.a);
const mk=async()=>{const phone=w.phone();const id=must(await w.lead(c1,{phone})).id;const u=A.a.find(async a=>a)&&A.a.find(a=>a.id===null)||null;const r=await w.row(id);const ag=A.a.find(a=>a.id===r.assigned_agent_id);must(await w.consent(id,A.m));await w.inbound(A,phone,'Hello');return {id,phone,u:ag,cv:(await w.cv(id)).id};};
const cs=[];for(let i=0;i<6;i++)cs.push(await mk());
for(const c of cs){const r=await w.send(c.u,c.cv,'before');if(r.s!==202)say('send',r.b);}await w.work();say('before: delivered',(await db`SELECT delivery_state s,count(*)::int n FROM conversation_message WHERE body='before' GROUP BY 1`),'connection',(await db`SELECT status FROM integration_connection`)[0].status);
// four messages already queued by other agents, then one network timeout for one customer
w.P.mode='timeout';await w.send(cs[0].u,cs[0].cv,'one timeout');for(const c of cs.slice(1,5))say('queued',(await w.send(c.u,c.cv,'queued by others')).s);
const S=await import('./dist/src/messaging/send-worker.js');await S.processOneMessagingJob(w.adb);w.P.mode='ok';say('after ONE timeout: connection',(await db`SELECT status,last_error_code FROM integration_connection`)[0]);
await w.work();say('messages other agents had queued',await db`SELECT delivery_state s,last_error_code e,count(*)::int n FROM conversation_message WHERE body='queued by others' GROUP BY 1,2`);
for(const c of cs.slice(1))say('another agent, another customer, new message',await w.send(c.u,c.cv,'after').then(r=>r.s+' '+(r.b.error??'ok')));
const i=await w.inbound(A,cs[2].phone,'Are you there?');say('customer message still received',i.state);say('manager alerts',(await w.notes(A.m)).filter(n=>!/LEAD_/.test(n)));say('admin alerts',(await w.notes(w.admin)).filter(n=>!/LEAD_/.test(n)));say('agent alerts',(await w.notes(cs[2].u)).filter(n=>!/LEAD_/.test(n)));
const dash=await api(A.m,'GET','/api/dashboard');say('manager dashboard integration alerts',dash.b.counts.integrationAlerts);
const ack=await api(A.m,'POST',`/api/conversations/${cs[0].cv}/attention/acknowledge`,{version:(await w.cv(cs[0].id)).version,expectedReason:'SEND_OUTCOME_UNKNOWN',reviewNote:'Checked with the customer',reviewConfirmed:true});say('manager reviews the uncertain message',ack.s,'connection now',(await db`SELECT status FROM integration_connection`)[0].status,'others can send',(await w.send(cs[3].u,cs[3].cv,'after ack')).b.error??'yes');
await db.begin(async q=>{await q`SET LOCAL session_replication_role=replica`;await q`UPDATE integration_connection SET last_failure_at=last_failure_at-interval '3 days'`;await q`UPDATE background_job SET run_after=run_after-interval '3 days'`;});await w.work();say('three days later, nothing done',(await db`SELECT status FROM integration_connection`)[0].status,await db`SELECT delivery_state s,last_error_code e,count(*)::int n FROM conversation_message WHERE body='queued by others' GROUP BY 1,2`);
const t=await api(A.m,'POST',`/api/messaging/connections/${A.cn}/test`);say('manager presses Test connection',t.s,t.b);say('status',(await db`SELECT status FROM integration_connection`)[0].status,'send',(await w.send(cs[3].u,cs[3].cv,'after test')).b.error??'yes');
const cv0=await db`SELECT version FROM integration_connection`;const ts=await api(A.m,'POST',`/api/messaging/connections/${A.cn}/test-send`,{});say('test message needs',ts.s,ts.b);
await w.stop();process.exit(0);
