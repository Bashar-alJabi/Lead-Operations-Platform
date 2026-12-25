// Independent Claude Review evidence. Generates parallel assignments, equal send keys, ended sessions.
// Findings: no finding (held). Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import './review-guard.mjs';
import {readFileSync as r,writeFileSync as w} from 'node:fs';const d='dist/test-integration/';let s=r(d+'message-recovery.test.js','utf8');const k=s.indexOf('const first = await enqueue()');
w(d+'repro7-race.js',s.slice(0,k)+`
 const V=async()=>(await db\`SELECT version,assigned_agent_id FROM lead WHERE id=\${lead}\`)[0];
 const codes=a=>{const m={};for(const x of a){const c=x.statusCode+(x.statusCode<300?'':':'+x.json().error);m[c]=(m[c]??0)+1;}return JSON.stringify(m);};
 const A=identities.agent.id,B=identities.second.id;
 let v=(await V()).version;
 let q=await Promise.all(Array.from({length:12},(_,i)=>api('POST','/api/leads/'+lead+'/assignment',i%2?'manager':'admin',{version:v,agentId:i%3?B:null,reason:'race '+i})));
 console.log('REPRO 12 assignments, same version',codes(q),'version +',(await V()).version-v);
 // send while being reassigned: 20 rounds
 let sentByOld=0,rounds=0,bad=0,pc=0;
 for(let i=0;i<14;i++){
  await db\`UPDATE lead SET assigned_agent_id=\${A},version=version+1 WHERE id=\${lead}\`;await db\`UPDATE conversation SET state='HUMAN_ACTIVE',controller_type='HUMAN',controller_user_id=\${A} WHERE id=\${cv}\`;
  v=(await V()).version;
  const [m,x]=await Promise.all([api('POST','/api/conversations/'+cv+'/messages','agent',{body:'race '+i,idempotencyKey:randomUUID()}),api('POST','/api/leads/'+lead+'/assignment','manager',{version:v,agentId:B,reason:'race reassign'})]);
  if(i<2)console.log('REPRO send vs reassign',m.statusCode,m.json().error??'',x.statusCode,x.json().error??'');
  const before=pc;await Promise.all([1,2,3].map(()=>processOneMessagingJob(db,{sendText:async()=>{pc++;return{providerMessageId:randomUUID()}}})));
  if(x.statusCode<300&&pc>before)bad++;rounds++;
 }
 console.log('REPRO rounds',rounds,'provider calls after a completed reassignment',bad,'total calls',pc);
 // same idempotency key in parallel
 await db\`UPDATE lead SET assigned_agent_id=\${A},version=version+1 WHERE id=\${lead}\`;await db\`UPDATE conversation SET state='HUMAN_ACTIVE',controller_type='HUMAN',controller_user_id=\${A} WHERE id=\${cv}\`;
 const key=randomUUID();q=await Promise.all(Array.from({length:10},()=>api('POST','/api/conversations/'+cv+'/messages','agent',{body:'same',idempotencyKey:key})));
 console.log('REPRO 10 sends same key',codes(q),'rows',(await db\`SELECT count(*)::integer n FROM conversation_message WHERE conversation_id=\${cv} AND body='same'\`)[0].n);
 // session revoked and role changed while requests run
 const go=()=>Promise.all(Array.from({length:20},(_,i)=>api('GET','/api/leads/'+lead,'agent')));
 const [g]=await Promise.all([go(),db\`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=\${A}\`]);console.log('REPRO reads during revoke',codes(g));
 console.log('REPRO after revoke',(await api('GET','/api/leads/'+lead,'agent')).statusCode,(await api('POST','/api/conversations/'+cv+'/messages','agent',{body:'z',idempotencyKey:randomUUID()})).statusCode);
 await db\`UPDATE user_account SET active=false WHERE id=\${identities.second.id}\`;console.log('REPRO deactivated user',(await api('GET','/api/leads','second')).statusCode);
 v=(await V()).version;console.log('REPRO assign to deactivated agent',(await api('POST','/api/leads/'+lead+'/assignment','manager',{version:v,agentId:B,reason:'to inactive'})).body.slice(0,120));
 console.log('REPRO assign to other-branch manager',(await api('POST','/api/leads/'+lead+'/assignment','manager',{version:v,agentId:identities.other.id,reason:'to other'})).body.slice(0,120));
});`);
