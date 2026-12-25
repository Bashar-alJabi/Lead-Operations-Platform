import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes,randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sha256 } from '../src/security.js';
const url=process.env.TEST_DATABASE_URL;if(!url || new URL(url).pathname!=='/lead_operations_test')throw new Error('Isolated TEST_DATABASE_URL required');
export async function bankFixture(t:TestContext) {
  process.env.APP_ORIGIN='http://127.0.0.1:5173';process.env.CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  const db=createDatabase(url),app=await buildApp(db,{ logger:false,globalRateLimitMax:10000 });t.after(async()=>{ await app.close();await db.end(); });
  await db.begin(async(tx)=>{ await tx`SET LOCAL client_min_messages TO warning`;await tx`TRUNCATE background_job CASCADE`;await tx`TRUNCATE organization CASCADE`; });
  const org=(await db`INSERT INTO organization(name) VALUES ('Bank tests') RETURNING id`)[0]!.id;
  const foreign=(await db`INSERT INTO organization(name) VALUES ('Foreign bank tests') RETURNING id`)[0]!.id;
  const branch=(await db`INSERT INTO branch(organization_id,name) VALUES (${org},'A') RETURNING id`)[0]!.id;
  const otherBranch=(await db`INSERT INTO branch(organization_id,name) VALUES (${org},'B') RETURNING id`)[0]!.id;
  const users:Record<string,{ id:string;cookie:string;session:string }>={};
  for(const [name,role,scope,o] of [['manager','MANAGER',branch,org],['other','MANAGER',otherBranch,org],['agent','AGENT',branch,org],['second','AGENT',branch,org],['admin','SUPER_ADMIN',null,org],['foreign','SUPER_ADMIN',null,foreign]] as const) {
    const id=(await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash) VALUES (${o},${scope},${name},${role},${name+'@bank.test'},'synthetic-only') RETURNING id`)[0]!.id;
    const token=randomBytes(32).toString('hex');const session=(await db`INSERT INTO user_session(user_id,token_hash,created_at,expires_at) VALUES (${id},${sha256(token)},now()-interval '1 hour',now()+interval '1 hour') RETURNING id`)[0]!.id;users[name]={ id,session,cookie:'lop_session='+token };
  }
  const campaign=(await db`INSERT INTO campaign(organization_id,branch_id,name) VALUES (${org},${branch},'Bank campaign') RETURNING id`)[0]!.id;
  const lead=(await db`INSERT INTO lead(organization_id,branch_id,campaign_id,assigned_agent_id,source_kind) VALUES (${org},${branch},${campaign},${users.agent!.id},'MANUAL') RETURNING id`)[0]!.id;
  const lead2=(await db`INSERT INTO lead(organization_id,branch_id,campaign_id,assigned_agent_id,source_kind) VALUES (${org},${branch},${campaign},${users.agent!.id},'MANUAL') RETURNING id`)[0]!.id;
  const api=(method:'GET'|'POST'|'PUT'|'PATCH',path:string,payload?:object,actor='manager')=>app.inject({ method,url:path,payload,headers:{ origin:process.env.APP_ORIGIN!,cookie:users[actor]!.cookie } });
  const accountInput={ name:'Bank account',branchId:branch,mode:'TEST',beneficiary:'Synthetic company',accountIdentifier:'SYNTHETIC-ACCOUNT-A',bankName:'Synthetic bank',instructions:'Use the exact reference <img src=x onerror=alert(1)>',currencies:['EUR','JPY'],active:true,reason:'Verified configuration from independent bank records' };
  const accountResponse=await api('POST','/api/payments/bank-accounts',accountInput);assert.equal(accountResponse.statusCode,201,accountResponse.body);const accountId=accountResponse.json().id;
  const methodInput={ name:'Synthetic transfer',branchId:branch,connectionId:accountId,currencies:['EUR','JPY'],active:true,agents:{ mode:'ALL',ids:[] },campaigns:{ mode:'ALL',ids:[] },reason:'Allow bank method' };
  const method=await api('POST','/api/payments/methods',methodInput);assert.equal(method.statusCode,201,method.body);const methodId=method.json().id;
  const requestInput=()=>({ requestId:randomUUID(),methodId,methodVersion:1,amount:'25.00',currency:'EUR' });
  // Asks as a person who has already read the repeated-payment warnings. bank-oversight.test.ts covers the warnings themselves.
  const request=async(id=lead)=>{ const r=await api('POST',`/api/leads/${id}/bank-transfers`,{ ...requestInput(),acknowledged:['PAYMENT_SAME_AMOUNT_PAID','PAYMENT_SAME_AMOUNT_OPEN'] },'agent');assert.equal(r.statusCode,201,r.body);return r.json(); };
  const approval=(r:{ reference:string;created_at:string })=>({ transactionId:'MANUAL-'+randomUUID(),accountIdentifier:accountInput.accountIdentifier,reference:r.reference,amount:'25.00',currency:'EUR',settledAt:new Date(Date.parse(r.created_at)+1).toISOString(),reason:'Reviewed settled transaction directly in bank records',bankVerified:true });
  return { db,app,org,branch,otherBranch,users,lead,lead2,api,accountId,accountInput,methodId,methodInput,requestInput,request,approval };
}
