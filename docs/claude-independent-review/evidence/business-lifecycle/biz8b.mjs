// Independent Claude Review evidence. Employee leaves while the campaign is stopped (corrected route).
// Findings: CLAUDE-039. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {world} from './world.mjs';import {randomUUID} from 'node:crypto';const w=await world('biz8');const {db,api,must}=w;const say=(k,...v)=>console.log(k+' |',...v.map(x=>typeof x==='string'?x:JSON.stringify(x)));
const sec=async(n,f)=>{try{console.log('\n## '+n);await f();}catch(e){console.log('!! '+n,e.message.slice(0,400));}};
const A=await w.branch('Paris','Europe/Paris');for(let i=0;i<5;i++)await w.agent(A,'P'+i);const c1=await w.campaign(A,'Course','ROUND_ROBIN',A.a);
const mk=async()=>{const phone=w.phone();const id=must(await w.lead(c1,{phone})).id;const r=await w.row(id);const ag=A.a.find(a=>a.id===r.assigned_agent_id);must(await w.consent(id,A.m));await w.inbound(A,phone,'Hello');const f=must(await api(ag,'POST',`/api/leads/${id}/followups`,{dueAt:new Date(Date.now()+36e5).toISOString(),note:'Call back'}));return {id,phone,u:ag,cv:(await w.cv(id)).id};};
const fu=async c=>(await db`SELECT f.status,u.name owner FROM follow_up f LEFT JOIN user_account u ON u.id=f.owner_user_id WHERE f.lead_id=${c.id}`);
const cv=async c=>(await db`SELECT state,controller_type ct,needs_attention_reason r FROM conversation WHERE id=${c.cv}`)[0];
const page=async u=>{const r=await api(u,'GET','/api/follow-ups?limit=50');return r.s===200?(r.b.items??[]).length:r.s+JSON.stringify(r.b);};
const dash=async u=>{const r=await api(u,'GET','/api/dashboard');return {next:r.b.nextFollowUps?.length??r.b.nextTasks?.length,counts:r.b.counts};};

await sec('employee leaves while the campaign is stopped, manager then hands out the leads',async()=>{const list=[];for(let i=0;i<10;i++)list.push(await mk());const u=list[0].u;const mine=list.filter(x=>x.u.id===u.id);
 must(await api(A.m,'POST','/api/campaigns/'+c1.id+'/deactivate'));const pv=(await api(A.m,'GET','/api/users/'+u.id+'/deactivation')).b;const r=await api(A.m,'PATCH','/api/users/'+u.id+'/status',{active:false,workPlan:{strategy:'ROUTING',reason:'Left the company',scopeVersion:pv.scopeVersion}});say('leaves',r.s,r.b,'leads',mine.length);
 must(await api(A.m,'POST','/api/campaigns/'+c1.id+'/activate'));const o=A.a.find(a=>a.id!==u.id);const items=[];for(const c of mine)items.push({id:c.id,version:(await w.row(c.id)).version});
 const b=await api(A.m,'POST','/api/leads/bulk/assignment',{confirmed:true,items,agentId:o.id,reason:'Cover the leaver'});say('manager hands them to one colleague',b.s,b.b);
 for(const c of mine){const i=await w.inbound(A,c.phone,'Hello, are you there?');say('customer writes',i.state,'conversation',await cv(c),'follow-up',await fu(c),'new agent answers',(await w.send(o,c.cv,'Yes')).b.error??'ok');}});
await w.stop();process.exit(0);
