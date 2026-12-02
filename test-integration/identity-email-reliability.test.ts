import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import {buildApp} from '../src/app.js';
import {createDatabase} from '../src/db.js';
import {processOneIdentityEmailJob,type IdentityEmailAdapter} from '../src/identity-email.js';
import {sha256} from '../src/security.js';

const url=process.env.TEST_DATABASE_URL;
if(!url||new URL(url).pathname!=='/lead_operations_test')throw new Error('Isolated test DB is required');

test('Identity SMTP distinguishes a crashed claim, unknown delivery, late ACK and database result failure',async t=>{
 process.env.APP_ORIGIN='http://127.0.0.1:5173';
 process.env.CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');
 const db=createDatabase(url);
 let send:IdentityEmailAdapter['send']=async()=>{};
 const smtp:IdentityEmailAdapter={verify:async()=>{},send:(...args)=>send(...args)};
 const app=await buildApp(db,{logger:false,emailAdapter:smtp,globalRateLimitMax:1000});
 t.after(async()=>{try{await app.close();}finally{await db.end();}});
 await db.begin(async tx=>{
  await tx`SET LOCAL client_min_messages='warning'`;
  await tx`TRUNCATE background_job CASCADE`;
  await tx`TRUNCATE organization CASCADE`;
 });
 const [org]=await db`INSERT INTO organization(name) VALUES('Synthetic Identity Reliability') RETURNING id`;
 const [branch]=await db`INSERT INTO branch(organization_id,name) VALUES(${org!.id},'Synthetic Branch') RETURNING id`;
 const [admin]=await db`INSERT INTO user_account(organization_id,role,name,email,password_hash)
   VALUES(${org!.id},'SUPER_ADMIN','Synthetic Admin','reliability-admin@example.test','synthetic') RETURNING id`;
 const session=randomBytes(32).toString('hex');
 await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${admin!.id},${sha256(session)},clock_timestamp()+interval '1 hour')`;
 const headers={origin:process.env.APP_ORIGIN,cookie:'lop_session='+session};
 const api=(method:'GET'|'POST'|'PUT',path:string,payload?:object)=>app.inject({method,url:path,headers,payload});
 const config=await api('PUT','/api/identity/email',{name:'Synthetic approved SMTP',host:'smtp.example.test',port:465,secure:true,
  username:'synthetic',password:'synthetic',fromAddress:'identity@example.test'});
 assert.equal(config.statusCode,200,config.body);
 const connectionId=config.json().id;
 assert.equal((await api('POST','/api/identity/email/test')).statusCode,200);

 async function invite(name:string){
  const result=await api('POST','/api/users',{branchId:branch!.id,role:'AGENT',name,email:name+'@example.test'});
  assert.equal(result.statusCode,201,result.body);
  const userId=result.json().id as string;
  const [job]=await db`SELECT id,payload->>'tokenId' AS token_id FROM background_job WHERE payload->>'userId'=${userId}`;
  return {userId,id:job!.id as string,tokenId:job!.token_id as string};
 }
 async function expire(id:string){
  await db`UPDATE background_job SET locked_until=clock_timestamp()-interval '1 second' WHERE id=${id}`;
 }
 async function states(id:string){
  return (await db`SELECT state FROM identity_email_attempt WHERE job_id=${id} ORDER BY claimed_at,id`).map(a=>a.state);
 }
 async function delivery(id:string){
  const response=await api('GET','/api/identity/deliveries');
  assert.equal(response.statusCode,200,response.body);
  return response.json().items.find((j:{id:string})=>j.id===id);
 }
 const dispatch=()=>processOneIdentityEmailJob(db,smtp);
 const claimed=await invite('preflight');
 // Simulate process failure by holding the current connection lock until the worker has persisted the claim and aborts preflight.
 await db.begin(async tx=>{
  await tx`SELECT id FROM integration_connection WHERE id=${connectionId} FOR UPDATE`;
  await assert.rejects(dispatch(),(error:unknown)=>(error as {code?:string}).code==='55P03');
 });
 assert.deepEqual(await states(claimed.id),['CLAIMED']);
 await expire(claimed.id);
 assert.equal(await dispatch(),true);
 assert.deepEqual(await states(claimed.id),['ABANDONED']);
 assert.equal(await dispatch(),true);
 assert.deepEqual(await states(claimed.id),['ABANDONED','ACCEPTED']);
 assert.equal((await delivery(claimed.id)).status,'ACCEPTED');

 const late=await invite('late');
 let oldLink='';
 const started=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
 let dispatches=0;
 send=async(_settings,_password,message)=>{
  dispatches++;
  oldLink=new URLSearchParams(new URL(message.text.match(/https?:\/\/\S+/u)![0]!).hash.slice(1)).get('invite')!;
  started.resolve();await release.promise;
 };
 const pending=dispatch();
 try {
  await Promise.race([started.promise,pending.then(()=>assert.fail('Expected a pending SMTP call'))]);
  assert.deepEqual(await states(late.id),['DISPATCHING']);
  assert.equal(await dispatch(),false);
  await expire(late.id);
  assert.equal(await dispatch(),true);
  assert.deepEqual(await states(late.id),['UNKNOWN']);
  assert.equal(await dispatch(),false);
 } finally {release.resolve();await pending;}
 assert.equal(dispatches,1);
 assert.equal((await delivery(late.id)).status,'UNKNOWN');
 assert.equal((await delivery(late.id)).retryable,false);
 assert.equal((await api('POST','/api/identity/deliveries/'+late.id+'/retry')).statusCode,409);
 await assert.rejects(db`UPDATE background_job SET status='QUEUED' WHERE id=${late.id}`,/IDENTITY_EMAIL_NO_REPLAY/);
 await assert.rejects(db`UPDATE identity_email_attempt SET state='ACCEPTED',error_code=NULL WHERE job_id=${late.id}`,/IDENTITY_EMAIL_CLAIM_REQUIRED/);
 assert.equal((await api('POST','/api/users/'+late.userId+'/invitation')).statusCode,200);
 assert.equal((await api('POST','/api/auth/invitations/accept',{token:oldLink,password:'Synthetic replacement password!'})).statusCode,400);
 assert.ok((await db`SELECT used_at FROM credential_token WHERE id=${late.tokenId}`)[0]!.used_at);
 send=async()=>{};
 assert.equal(await dispatch(),true);
 assert.deepEqual(await states(late.id),['UNKNOWN']);

 const lost=await invite('lost-response');
 send=async()=>{throw Object.assign(new Error('synthetic socket loss after DATA'),{command:'CONN',code:'ECONNECTION'});};
 assert.equal(await dispatch(),true);
 assert.deepEqual(await states(lost.id),['UNKNOWN']);
 assert.equal(await dispatch(),false);
 assert.equal((await api('POST','/api/identity/email/test')).statusCode,200);

 const stored=await invite('result-failure');
 send=async()=>{};
 await db.unsafe(`CREATE FUNCTION synthetic_identity_result_failure() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'SYNTHETIC_RESULT_FAILURE'; END $$`);
 try {
  await db.unsafe(`CREATE TRIGGER synthetic_identity_result_failure BEFORE UPDATE ON identity_email_attempt
   FOR EACH ROW WHEN(NEW.state='ACCEPTED') EXECUTE FUNCTION synthetic_identity_result_failure()`);
  try {await assert.rejects(dispatch(),/SYNTHETIC_RESULT_FAILURE/);}
  finally {await db`DROP TRIGGER synthetic_identity_result_failure ON identity_email_attempt`;}
 } finally {await db`DROP FUNCTION synthetic_identity_result_failure()`;}
 assert.deepEqual(await states(stored.id),['DISPATCHING']);
 await expire(stored.id);
 assert.equal(await dispatch(),true);
 assert.deepEqual(await states(stored.id),['UNKNOWN']);
 assert.equal(await dispatch(),false);
});
