import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {test} from 'node:test';
import {buildApp} from '../src/app.js';
import {createDatabase} from '../src/db.js';
import {sha256} from '../src/security.js';

const url=process.env.TEST_DATABASE_URL;
const target=url?new URL(url):null;
if(!url||target?.pathname!=='/lead_operations_test'||!['127.0.0.1','localhost','[::1]'].includes(target.hostname))
 throw new Error('Local isolated TEST_DATABASE_URL required');

test('Integration catalog exposes only managed connections, persisted health and safe paginated history',async t=>{
 const origin='http://127.0.0.1:5173';
 process.env.APP_ORIGIN=origin;process.env.CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');
 const db=createDatabase(url);
 const privateValue='fixture-private-connection-value';
 const app=await buildApp(db,{logger:false,leadSourceCatalogAdapter:{
  discoverPages:async()=>[{externalId:'120001',name:'Synthetic Meta Page',accessToken:privateValue}],
  discoverForms:async()=>[],
 },emailAdapter:{
  verify:async()=>assert.fail('Catalog setup must not verify SMTP'),
  send:async()=>assert.fail('Catalog setup must not send email'),
 }});
 t.after(async()=>{await app.close();await db.end();});
 await db.begin(async tx=>{
  await tx`SET LOCAL client_min_messages TO warning`;
  await tx`TRUNCATE background_job CASCADE`;
  await tx`TRUNCATE organization CASCADE`;
 });
 const [organization,foreignOrganization]=await db`INSERT INTO organization(name) VALUES('Catalog scope'),('Foreign organization') RETURNING id`;
 const org=organization!.id,foreignOrg=foreignOrganization!.id;
 const [branch,otherBranch]=await db`INSERT INTO branch(organization_id,name)
  VALUES(${org},'Catalog Branch'),(${org},'Other Branch') RETURNING id`;
 async function session(name:string,role:string,branchId:string|null,organizationId=org){
  const [user]=await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash)
    VALUES(${organizationId},${branchId},${name},${role},${name+'@integration-catalog.test'},'synthetic') RETURNING id`;
  const token=randomBytes(32).toString('hex');
  await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${user!.id},${sha256(token)},now()+interval '1 hour')`;
  return {cookie:'lop_session='+token,id:user!.id};
 }
 const manager=await session('manager','MANAGER',branch!.id),otherManager=await session('other','MANAGER',otherBranch!.id);
 const admin=await session('admin','SUPER_ADMIN',null),agent=await session('agent','AGENT',branch!.id);
 const foreign=await session('foreign','SUPER_ADMIN',null,foreignOrg);
 const request=(path:string,actor=manager,payload?:object,method: 'GET'|'POST'|'PUT'=payload?'POST':'GET')=>app.inject({url:path,method,payload,
  headers:{origin,cookie:actor.cookie}});

 const metaPath='/api/sources/meta/connections';
 const created=await request(metaPath,manager,{name:'Scoped Meta catalog',config:{graphVersion:'v25.0',appId:'123456'},
  credentials:{accessToken:privateValue,appSecret:'synthetic-catalog-app-secret',verifyToken:'synthetic-catalog-verify-token'}});
 assert.equal(created.statusCode,201,created.body);
 const meta=created.json().id as string;
 const synced=await request(`${metaPath}/${meta}/discover`,manager,{version:1});
 assert.equal(synced.statusCode,200,synced.body);
 const smtp=await request('/api/identity/email',admin,{name:'Organization account email',host:'catalog.smtp.example.test',
  port:465,secure:true,username:'account@catalog.test',password:privateValue,fromAddress:'account@catalog.test'},'PUT');
 assert.equal(smtp.statusCode,200,smtp.body);
 const accountEmail=smtp.json().id as string;
 const [owned,restricted,external]=await db`INSERT INTO integration_connection(organization_id,branch_id,kind,provider,name,status,config,last_error_code)
  VALUES(${org},${branch!.id},'MESSAGING','META_WHATSAPP_CLOUD','Review messaging health','WARNING',${db.json({private:privateValue})},'SENDER_DISCOVERY_FAILED'),
   (${org},${otherBranch!.id},'MESSAGING','META_WHATSAPP_CLOUD','Another branch connection','ERROR','{}',${privateValue}),
   (${foreignOrg},NULL,'MESSAGING','META_WHATSAPP_CLOUD','Foreign connection','DISABLED','{}',NULL)
  RETURNING id`;
 const auditType='CONNECTION';
 for(const action of ['MESSAGING_CONNECTION_CREATED','MESSAGING_CONNECTION_UPDATED']){
  await db`INSERT INTO audit_log(organization_id,branch_id,actor_user_id,action,target_type,target_id,detail)
    VALUES(${org},${branch!.id},${manager.id},${action},${auditType},${owned!.id},${db.json({private:privateValue})})`;
 }

 const path='/api/integrations';
 const all=await request(path);
 assert.equal(all.statusCode,200,all.body);assert.equal(all.headers['cache-control'],'no-store');
 assert.ok(!all.body.includes(privateValue)&&!all.body.includes('appId')&&!all.body.includes('ciphertext'));
 assert.deepEqual(new Set(all.json().items.map((item:{id:string})=>item.id)),new Set([meta,owned!.id]));
 const source=all.json().items.find((item:{id:string})=>item.id===meta);
 assert.equal(source.workspace,'META');assert.ok(Date.parse(source.lastSyncAt));
 const mess=all.json().items.find((item:{id:string})=>item.id===owned!.id);
 assert.equal(mess.health,'DEGRADED');assert.equal(mess.requiredAction,'REVIEW');assert.equal(mess.lastErrorCode,'SENDER_DISCOVERY_FAILED');
 const isPrivate=(item:{id:string})=>item.id===restricted!.id;
 const global=await request(path,admin);
 assert.deepEqual(new Set(global.json().items.map((item:{id:string})=>item.id)),new Set([meta,owned!.id,restricted!.id,accountEmail]));
 assert.equal(global.json().items.find(isPrivate).lastErrorCode,null);
 assert.equal(global.json().items.find((item:{id:string})=>item.id===accountEmail).workspace,'IDENTITY_EMAIL');
 assert.equal((await request(path,agent)).statusCode,403);
 assert.deepEqual((await request(path,otherManager)).json().items.map((item:{id:string})=>item.id),[restricted!.id]);
 assert.deepEqual((await request(path,foreign)).json().items.map((item:{id:string})=>item.id),[external!.id]);
 assert.equal((await request(path+'?branchId='+otherBranch!.id)).statusCode,403);
 assert.deepEqual((await request(path+'?kind=META')).json().items.map((item:{id:string})=>item.id),[meta]);
 const first=(await request(path+'?limit=1')).json();
 const second=(await request(path+'?limit=1&cursor='+encodeURIComponent(first.nextCursor))).json();
 assert.deepEqual(new Set([...first.items,...second.items].map((item:{id:string})=>item.id)),new Set([meta,owned!.id]));
 assert.equal(second.nextCursor,null);

 const historyPath=`${path}/${owned!.id}/history`;
 const history=await request(historyPath+'?limit=1');
 assert.equal(history.statusCode,200,history.body);assert.equal(history.headers['cache-control'],'no-store');
 assert.ok(!history.body.includes(privateValue));
 assert.deepEqual(history.json().items.map((item:{action:string})=>item.action),['MESSAGING_CONNECTION_UPDATED']);
 const older=await request(historyPath+'?before='+history.json().nextBefore);
 assert.deepEqual(older.json().items.map((item:{action:string})=>item.action),['MESSAGING_CONNECTION_CREATED']);
 assert.equal((await request(historyPath,agent)).statusCode,403);
 assert.equal((await request(historyPath,otherManager)).statusCode,404);
 assert.equal((await request(historyPath,foreign)).statusCode,404);
 assert.equal((await request(historyPath+'?before=9999999999999999999')).statusCode,400);
 assert.deepEqual((await request('/api/messaging/connections?id='+restricted!.id)).json().items,[]);
 assert.deepEqual((await request(`${metaPath}?id=${meta}`)).json().items.map((item:{id:string})=>item.id),[meta]);
 assert.deepEqual((await request(`${metaPath}?id=${meta}`,otherManager)).json().items,[]);
 await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE user_id=${manager.id}`;
 assert.equal((await request(path)).statusCode,401);
});
