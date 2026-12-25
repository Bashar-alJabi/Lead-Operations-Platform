// Independent Claude Review evidence. Follow-ups and conversations after "unassign, then assign".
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
await sec('direct reassignment (control case)',async()=>{const c=await mk();const o=A.a.find(a=>a.id!==c.u.id);say('assign',(await w.assign(A.m,c.id,o.id)).s,await cv(c),await fu(c),'send',(await w.send(o,c.cv,'x')).s);});
await sec('unassign, then assign',async()=>{const c=await mk();const o=A.a.find(a=>a.id!==c.u.id);say('old owner',c.u.name??'','new',o.name??'');say('unassign',(await w.assign(A.m,c.id,null)).s,await cv(c),await fu(c));say('assign',(await w.assign(A.m,c.id,o.id)).s,await cv(c),await fu(c));
 const F=await api(o,'GET',`/api/leads/${c.id}/followups`);say('new agent sees follow-ups on the lead',F.s,(F.b.items??F.b).length??F.b);const D=await api(o,'GET','/api/dashboard');say('new agent dashboard counts',D.b.counts);
 await db`UPDATE follow_up SET due_at=now()-interval '2 days' WHERE lead_id=${c.id}`;const D2=await api(o,'GET','/api/dashboard');say('after it becomes overdue: agent',D2.b.counts);const M=await api(A.m,'GET','/api/dashboard');say('manager',M.b.counts);
 const it=(F.b.items??F.b)[0];if(it){const p=await api(o,'PATCH',`/api/followups/${it.id}`,{version:it.version,status:'COMPLETED',outcome:'Called'});say('new agent completes it',p.s,p.b);}
 const N=await w.notes(o);say('new agent notifications',N);});
await sec('employee leaves, campaign paused, manager then hands out the leads',async()=>{const list=[];for(let i=0;i<5;i++)list.push(await mk());const c=list[0];const mine=list.filter(x=>x.u.id===c.u.id);
 const v=(await db`SELECT version FROM campaign WHERE id=${c1.id}`)[0].version;const s=await api(A.m,'POST',`/api/campaigns/${c1.id}/pause`,{version:v,reason:'Break'});say('pause',s.s,s.b.error??'');
 const pv=await api(A.m,'GET',`/api/users/${c.u.id}/deactivation-preview`);say('preview',pv.s,pv.b);globalThis.__pv=pv;});
await w.stop();process.exit(0);
