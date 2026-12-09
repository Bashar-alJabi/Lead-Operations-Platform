import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {test} from 'node:test';
import {buildApp} from '../src/app.js';
import {createDatabase} from '../src/db.js';
import {passwordHash,sha256} from '../src/security.js';

const url=process.env.TEST_DATABASE_URL;
if(!url||new URL(url).pathname!=='/lead_operations_test')throw new Error('Isolated test DB is required');

test('Public identity endpoints enforce local rate limits and do not trust unverified forwarding headers',async t=>{
 process.env.APP_ORIGIN='http://127.0.0.1:5173';
 const db=createDatabase(url),app=await buildApp(db,{logger:false});
 t.after(async()=>{try{await app.close();}finally{await db.end();}});
 const requests=[
  {path:'/api/setup/bootstrap',limit:5,expected:403,body:{name:'Synthetic',organizationName:'Synthetic',email:'synthetic@example.test',token:'A'.repeat(32),password:'Synthetic password xyz!'}},
  {path:'/api/auth/login',limit:10,expected:401,body:{email:'absent-'+randomBytes(8).toString('hex')+'@example.test',password:'Synthetic password xyz!'}},
  {path:'/api/auth/forgot',limit:5,expected:202,body:{email:'absent-'+randomBytes(8).toString('hex')+'@example.test'}},
  {path:'/api/auth/reset',limit:10,expected:400,body:{token:'B'.repeat(32),password:'Synthetic password xyz!'}},
  {path:'/api/auth/invitations/accept',limit:10,expected:400,body:{token:'C'.repeat(32),password:'Synthetic password xyz!'}},
 ];
 for(const [index,entry] of requests.entries()){
  const post=(remoteAddress:string,forwarded:string)=>app.inject({method:'POST',url:entry.path,payload:entry.body,remoteAddress,
    headers:{origin:process.env.APP_ORIGIN,'x-forwarded-for':forwarded}});
  const remote='192.0.2.'+(10+index);
  for(let n=0;n<entry.limit;n++)assert.equal((await post(remote,'198.51.100.'+(20+n))).statusCode,entry.expected,entry.path);
  const blocked=await post(remote,'203.0.113.15');
  assert.equal(blocked.statusCode,429,entry.path);assert.deepEqual(blocked.json(),{error:'RATE_LIMITED'});
  assert.ok(Number(blocked.headers['retry-after'])>0);
  assert.equal((await post('192.0.2.'+(50+index),'203.0.113.15')).statusCode,entry.expected);
 }
});

test('Login denials use comparable work across synthetic account states', async t => {
 const db=createDatabase(url),app=await buildApp(db,{logger:false,rateLimitKeyGenerator:request=>String(request.headers['x-fixture-sample'])});
 t.after(async()=>{try{await app.close();}finally{await db.end();}});
 const address=await app.listen({host:'127.0.0.1',port:0});
 const login=(email:string,password:string,sample:string)=>fetch(`${address}/api/auth/login`,{
  method:'POST',headers:{'content-type':'application/json','x-fixture-sample':sample},body:JSON.stringify({email,password}),
 });
 const [org]=await db`INSERT INTO organization(name) VALUES('Synthetic login timing') RETURNING id`;
 const password='Synthetic valid password 123!';
 const hash=await passwordHash(password);
 const email=(kind:string)=>`${kind}-${org!.id}@fixture.test`;
 const addresses={ready:email('ready'),disabled:email('disabled'),invited:email('invited'),absent:email('absent')};
 await db`INSERT INTO user_account(organization_id,role,name,email,password_hash,active,credential_state)
   VALUES(${org!.id},'SUPER_ADMIN','Ready',${addresses.ready},${hash},true,'READY'),
         (${org!.id},'SUPER_ADMIN','Disabled',${addresses.disabled},${hash},false,'READY'),
         (${org!.id},'SUPER_ADMIN','Invited',${addresses.invited},NULL,true,'INVITED')`;
 const timings = new Map<string,number[]>();
 const cases=Object.entries(addresses);
 for(let sample=0;sample<10;sample++){
  for(let offset=0;offset<cases.length;offset++){
   const [kind, email]=cases[(offset+sample)%cases.length]!;
   const start=performance.now();
   const response=await login(email,'Synthetic wrong password',String(sample));
   const body=await response.json();
   const elapsed=performance.now()-start;
   assert.equal(response.status,401,JSON.stringify(body));
   assert.deepEqual(body,{error:'INVALID_CREDENTIALS',message:'INVALID_CREDENTIALS'});
   if(sample===0) continue;
   const values=timings.get(kind)??[];
   values.push(elapsed);timings.set(kind,values);
  }
 }
 const stats=Object.fromEntries([...timings].map(([kind,times])=>{
   times.sort((a,b)=>a-b);
   return [kind,{medianMs:Number(times[4]!.toFixed(1)),p95Ms:Number(times.at(-1)!.toFixed(1))}];
 }));
 t.diagnostic(`Synthetic HTTP loopback timing, nine samples per class: ${JSON.stringify(stats)}`);
 for(const [kind,result] of Object.entries(stats))assert.ok(result.medianMs>stats.ready!.medianMs/2,kind);
 const valid=await login(addresses.ready,password,'valid');
 assert.equal(valid.status,200,await valid.text());
 assert.ok(valid.headers.get('set-cookie'));
});

test('Password changes waiting on the account lock leave credentials and Audit untouched after logout',async t=>{
 process.env.APP_ORIGIN='http://127.0.0.1:5173';
 const db=createDatabase(url),app=await buildApp(db,{logger:false});
 t.after(async()=>{try{await app.close();}finally{await db.end();}});
 const original='Synthetic original password 123!',replacement='Synthetic replacement password 456!';
 const initialHash=await passwordHash(original);
 const [org]=await db`INSERT INTO organization(name) VALUES('Synthetic password fence') RETURNING id`;
 const [user]=await db`INSERT INTO user_account(organization_id,role,name,email,password_hash)
   VALUES(${org!.id},'SUPER_ADMIN','Synthetic fence',${randomBytes(10).toString('hex')+'@fence.test'},${initialHash}) RETURNING id`;
 const token=randomBytes(32).toString('hex');
 await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${user!.id},${sha256(token)},clock_timestamp()+interval '1 hour')`;
 const headers={origin:process.env.APP_ORIGIN,cookie:'lop_session='+token};
 let pending:Promise<{statusCode:number;json:()=>{error:string}}> | undefined;
 await db.begin(async tx=>{
  const [blocking]=await tx`SELECT pg_backend_pid() AS pid FROM user_account WHERE id=${user!.id} FOR UPDATE`;
  pending=app.inject({method:'POST',url:'/api/auth/password',headers,payload:{currentPassword:original,newPassword:replacement}}).then(r=>r);
  const deadline=Date.now()+6000;
  for(;;){
   const [waiter]=await db`SELECT EXISTS(SELECT 1 FROM pg_stat_activity a WHERE ${blocking!.pid}=ANY(pg_blocking_pids(a.pid))) AS waiting`;
   if(waiter!.waiting)break;
   assert.ok(Date.now()<deadline,'Password change must reach the locked account write path');await delay(15);
  }
  assert.equal((await app.inject({method:'POST',url:'/api/auth/logout',headers})).statusCode,200);
 });
 assert.ok(pending);
 const denied=await pending;assert.equal(denied.statusCode,403);assert.equal(denied.json().error,'PASSWORD_CHANGE_ACCESS_REVOKED');
 assert.equal((await db`SELECT password_hash FROM user_account WHERE id=${user!.id}`)[0]!.password_hash,initialHash);
 assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE actor_user_id=${user!.id} AND action='PASSWORD_CHANGED'`)[0]!.n,0);
});
