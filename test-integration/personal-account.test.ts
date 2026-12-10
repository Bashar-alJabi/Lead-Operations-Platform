import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { passwordHash, sha256 } from '../src/security.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || new URL(url).pathname !== '/lead_operations_test') throw new Error('Isolated test DB is required');

test('Personal account uses live identity and saves only personal choices', async t => {
  process.env.APP_ORIGIN = 'http://127.0.0.1:5173';
  const db = createDatabase(url);
  const app = await buildApp(db, { logger: false, mediaScanner: { scan: async () => ({clean:true,version:'test'}) } });
  t.after(async () => { try { await app.close(); } finally { await db.end(); } });
  const [org] = await db`INSERT INTO organization(name) VALUES('Synthetic profile org') RETURNING id`;
  const [branch] = await db`INSERT INTO branch(organization_id,name,timezone) VALUES(${org!.id},'Synthetic branch','Asia/Damascus') RETURNING id`;
  const makeUser = async (name: string) => {
    const [user] = await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash)
      VALUES(${org!.id},${branch!.id},'AGENT',${name},${randomBytes(12).toString('hex')+'@fixture.test'},'fixture-only') RETURNING id`;
    return String(user!.id);
  };
  const user = await makeUser('Synthetic person');
  const other = await makeUser('Synthetic peer');
  const makeSession = async (id:string) => {
    const token = randomBytes(32).toString('hex');
    const [session] = await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${id},${sha256(token)},now()+interval '1 hour') RETURNING id`;
    return {id: String(session!.id), headers: {origin:process.env.APP_ORIGIN,cookie:'lop_session='+token}};
  };
  const current = await makeSession(user), second = await makeSession(user), third = await makeSession(other);
  const root = '/api/auth/account';
  const account = await app.inject({url:root, headers: current.headers});
  assert.equal(account.statusCode, 200);
  assert.equal(account.json().branch.name, 'Synthetic branch');
  assert.equal(account.json().branch.timezone, 'Asia/Damascus');
  const patch = (payload:object) => app.inject({method:'PATCH',url:root+'/preferences',headers:current.headers,payload});
  assert.equal((await patch({role:'SUPER_ADMIN'})).statusCode, 400);
  assert.equal((await patch({appearance:'system'})).statusCode, 400);
  assert.equal((await patch({locale:'fr'})).statusCode, 200);
  assert.deepEqual((await patch({appearance:'dark'})).json(), {locale:'fr',appearance:'dark'});
  assert.deepEqual((await app.inject({url:'/api/auth/me',headers:second.headers})).json().preferences, {locale:'fr',appearance:'dark'});
  assert.deepEqual((await app.inject({url:'/api/auth/me',headers:third.headers})).json().preferences, {locale:null,appearance:null});

  const sessions = (await app.inject({url:root+'/sessions',headers:current.headers})).json().items;
  assert.deepEqual(sessions.map((s:{id:string})=>s.id).sort(), [current.id,second.id].sort());
  assert.equal(sessions.find((s:{id:string})=>s.id===current.id).current,true);
  assert.ok(sessions.every((s:object)=>!('token_hash' in s)));
  const revoke = (id:string) => app.inject({method:'DELETE',url:root+'/sessions/'+id,headers:current.headers});
  assert.equal((await revoke(third.id)).statusCode,404);
  assert.equal((await revoke(second.id)).statusCode,200);
  assert.equal((await app.inject({url:'/api/auth/me',headers:second.headers})).statusCode,401);
  assert.equal((await app.inject({url:'/api/auth/me',headers:third.headers})).statusCode,200);

  const picture = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jlpEAAAAASUVORK5CYII=';
  const savePhoto = (data:string) => app.inject({method:'PUT',url:root+'/photo',headers:current.headers,payload:{data}});
  assert.equal((await savePhoto(Buffer.from('<svg></svg>').toString('base64'))).statusCode,400);
  const saved = await savePhoto(picture);
  assert.equal(saved.statusCode,200);
  const photoUrl = saved.json().profilePhotoUrl;
  const photo = await app.inject({url:photoUrl,headers:current.headers});
  assert.equal(photo.headers['content-type'],'image/png');
  assert.equal(photo.rawPayload.toString('base64'),picture);
  assert.equal((await app.inject({url:photoUrl,headers:third.headers})).statusCode,404);
  assert.equal((await app.inject({method:'DELETE',url:root+'/photo',headers:current.headers})).statusCode,200);
  assert.equal((await app.inject({url:photoUrl,headers:current.headers})).statusCode,404);

  assert.equal((await revoke(current.id)).statusCode,200);
  assert.equal((await app.inject({url:root,headers:current.headers})).statusCode,401);
});

function currentCode(secret:string) {
  const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bytes=Buffer.from((secret.match(/.{8}/g)??[]).flatMap(part=>{
    const value=part.split('').reduce((sum,letter)=>sum*32+alphabet.indexOf(letter),0);
    return [32,24,16,8,0].map(shift=>Math.floor(value/2**shift)&255);
  }));
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30_000)));
  const mac=createHmac('sha1',bytes).update(counter).digest();
  return String((mac.readUInt32BE(mac[19]!&15)&0x7fff_ffff)%1_000_000).padStart(6,'0');
}

test('Authenticator enrollment, role enforcement and recovery codes gate real sessions',async t=>{
  process.env.APP_ORIGIN='http://127.0.0.1:5173';
  process.env.CREDENTIAL_ENCRYPTION_KEY='aa'.repeat(32);
  const db=createDatabase(url),app=await buildApp(db,{logger:false,rateLimitKeyGenerator:request=>request.id});
  t.after(async()=>{try{await app.close();}finally{await db.end();}});
  const password='Synthetic MFA password 42!';
  const encoded=await passwordHash(password);
  const email=randomBytes(12).toString('hex')+'@fixture.test';
  const [org]=await db`INSERT INTO organization(name) VALUES('Synthetic authenticator') RETURNING id`;
  const [admin]=await db`INSERT INTO user_account(organization_id,role,name,email,password_hash)
    VALUES(${org!.id},'SUPER_ADMIN','Synthetic owner',${email},${encoded}) RETURNING id`;
  const headers={origin:process.env.APP_ORIGIN};
  const root='/api/auth/account/authenticator';
  const login=(code?:string,address=email)=>app.inject({method:'POST',url:'/api/auth/login',headers,
    payload:{email:address,password,...(code?{authenticatorCode:code}:{})}});
  const first=await login(),previous=await login();
  assert.equal(first.statusCode,200);
  const cookie=(reply:typeof first)=>String(reply.headers['set-cookie']).split(';')[0]!;
  const authenticated={...headers,cookie:cookie(first)};
  const send=(path:string,payload:object,verb:'POST'|'PATCH'='POST')=>app.inject({method:verb,url:path,headers:authenticated,payload});
  const setup=await send(root+'/setup',{password});
  assert.equal(setup.statusCode,200,setup.body);
  const code=currentCode(setup.json().secret);
  const enabled=await send(root+'/confirm',{authenticatorCode:code});
  assert.equal(enabled.statusCode,200,enabled.body);
  const recovery:string[]=enabled.json().recoveryCodes;
  assert.equal(recovery.length,10);
  assert.equal((await app.inject({url:'/api/auth/me',headers:{cookie:cookie(previous)}})).statusCode,401);
  assert.equal((await login()).json().error,'AUTHENTICATOR_REQUIRED');
  assert.equal((await login(code)).json().error,'INVALID_AUTHENTICATOR_CODE');
  assert.equal((await login(recovery[0])).statusCode,200);
  assert.equal((await login(recovery[0])).json().error,'INVALID_AUTHENTICATOR_CODE');

  const policy=await send(root+'-policy',{role:'AGENT',required:true,password,authenticatorCode:recovery[1]},'PATCH');
  assert.equal(policy.statusCode,200,policy.body);
  const [branch]=await db`INSERT INTO branch(organization_id,name) VALUES(${org!.id},'Synthetic branch') RETURNING id`;
  const agentEmail=randomBytes(12).toString('hex')+'@fixture.test';
  const [agent]=await db`INSERT INTO user_account(organization_id,branch_id,role,name,email,password_hash,credential_state)
    VALUES(${org!.id},${branch!.id},'AGENT','Synthetic invitee',${agentEmail},NULL,'INVITED') RETURNING id`;
  const invitation=randomBytes(32).toString('base64url');
  await db`INSERT INTO credential_token(user_id,token_hash,purpose,expires_at)
    VALUES(${agent!.id},${sha256(invitation)},'INVITATION',now()+interval '10 minutes')`;
  const accepted=await app.inject({method:'POST',url:'/api/auth/invitations/accept',headers,payload:{password,token:invitation}});
  assert.equal(accepted.statusCode,200,accepted.body);
  const setupGrant:string=accepted.json().setupGrant;
  assert.equal(setupGrant.length,43);
  assert.equal((await login(undefined,agentEmail)).json().error,'AUTHENTICATOR_SETUP_REQUIRED');
  const enrollment='/api/auth/authenticator-enrollment';
  const inviteAction=(path:string,payload:object)=>app.inject({method:'POST',url:enrollment+path,headers,payload});
  const agentSetup=await inviteAction('/setup',{setupGrant});
  assert.equal(agentSetup.statusCode,200,agentSetup.body);
  const agentConfirm=await inviteAction('/confirm',{setupGrant,authenticatorCode:currentCode(agentSetup.json().secret)});
  assert.equal(agentConfirm.statusCode,200,agentConfirm.body);
  assert.equal((await inviteAction('/setup',{setupGrant})).statusCode,400);
  const agentRecovery:string[]=agentConfirm.json().recoveryCodes;
  const agentLogin=await login(agentRecovery[0],agentEmail);
  assert.equal(agentLogin.statusCode,200,agentLogin.body);
  const agentHeaders={...headers,cookie:cookie(agentLogin)};
  const disable=await app.inject({method:'POST',url:root+'/disable',headers:agentHeaders,payload:{password,authenticatorCode:agentRecovery[1]}});
  assert.equal(disable.json().error,'AUTHENTICATOR_POLICY_REQUIRED');
  assert.equal((await app.inject({url:root+'-policy',headers:agentHeaders})).statusCode,403);
  assert.equal((await db`SELECT 1 FROM user_authenticator_recovery WHERE user_id=${admin!.id} AND used_at IS NOT NULL`).length,2);
});
