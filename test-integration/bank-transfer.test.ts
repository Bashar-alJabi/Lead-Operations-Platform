import test,{ type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac,randomBytes,randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { sha256 } from '../src/security.js';
import { processOneBankSettlement } from '../src/payments/bank-worker.js';
import { processOneAutomationExecution, processOneAutomationMatch } from '../src/automation.js';
import { processOneOperationalNotification } from '../src/operational-notifications.js';
const url=process.env.TEST_DATABASE_URL;if(!url || new URL(url).pathname!=='/lead_operations_test')throw new Error('Isolated TEST_DATABASE_URL required');
async function fixture(t:TestContext) {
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
  const request=async(id=lead)=>{ const r=await api('POST',`/api/leads/${id}/bank-transfers`,requestInput(),'agent');assert.equal(r.statusCode,201,r.body);return r.json(); };
  const approval=(r:{ reference:string;created_at:string })=>({ transactionId:'MANUAL-'+randomUUID(),accountIdentifier:accountInput.accountIdentifier,reference:r.reference,amount:'25.00',currency:'EUR',settledAt:new Date(Date.parse(r.created_at)+1).toISOString(),reason:'Reviewed settled transaction directly in bank records',bankVerified:true });
  return { db,app,org,branch,otherBranch,users,lead,lead2,api,accountId,accountInput,methodId,methodInput,requestInput,request,approval };
}
test('Campaign activation requires an authorized ready method only in its declared payment mode',async t=>{
  const f=await fixture(t),{db,api,lead,otherBranch,accountId,accountInput}=f;
  const subject=(await api('GET',`/api/leads/${lead}`)).json().lead;
  const campaign=`/api/campaigns/${subject.campaign_id}`;
  const other=await api('POST','/api/campaigns',{branchId:otherBranch,name:'Optional payment campaign'},'other');
  assert.equal(other.statusCode,201,other.body);
  assert.equal((await api('POST',`/api/campaigns/${other.json().id}/activate`,undefined,'other')).statusCode,200);
  const read=async()=> (await api('GET',campaign)).json();
  const configure=async(paymentWorkflow:'NONE'|'TEST'|'LIVE',actor='manager')=>{
    const c=(await read()).campaign;
    return api('PATCH',campaign,{version:c.version,name:c.name,sourceKind:'MANUAL',routingMethod:'MANUAL',
      messagingEnabled:false,aiEnabled:false,paymentWorkflow},actor);
  };
  assert.equal((await configure('LIVE','agent')).statusCode,403);
  assert.equal((await configure('LIVE')).statusCode,200);
  assert.deepEqual((await api('GET',campaign+'/readiness')).json().issues,['LIVE_PAYMENT_METHOD_NOT_READY']);
  const blocked=await api('POST',campaign+'/activate');
  assert.equal(blocked.statusCode,409);
  assert.equal((await read()).campaign.status,'DRAFT');
  const wrongMode=await api('POST',`/api/leads/${lead}/bank-transfers`,f.requestInput(),'agent');
  assert.equal(wrongMode.statusCode,409,wrongMode.body);
  assert.equal(wrongMode.json().error,'PAYMENT_CAMPAIGN_MODE_MISMATCH');
  assert.deepEqual((await api('GET',`/api/leads/${lead}/payment-methods`,undefined,'agent')).json().items,[]);
  assert.equal((await configure('TEST')).statusCode,200);
  assert.equal((await api('GET',campaign+'/readiness')).json().ready,true);
  assert.equal((await api('POST',campaign+'/activate')).statusCode,200);
  const methodPath=`/api/payments/bank-accounts/${accountId}`;
  assert.equal((await api('PUT',methodPath,{name:accountInput.name,instructions:'',version:1,active:false,
    reason:'Synthetic loss of readiness'})).statusCode,200);
  assert.deepEqual((await api('GET',campaign+'/readiness')).json().issues,['TEST_PAYMENT_METHOD_NOT_READY']);
  assert.equal((await api('POST',`/api/leads/${lead}/bank-transfers`,f.requestInput(),'agent')).statusCode,404);
  assert.equal((await db`SELECT count(*)::int AS n FROM bank_transfer_request`)[0]!.n,0);
  assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE action='CAMPAIGN_ACTIVATED' AND target_id=${subject.campaign_id}`)[0]!.n,1);
});

test('Trusted bank confirmation supplies distinct payment and enrollment automation sources without replay or late rule matching',async t=>{
  const f=await fixture(t),{db,api,branch,lead}=f;
  const campaign=(await db`SELECT campaign_id FROM lead WHERE id=${lead}`)[0]!.campaign_id as string;
  assert.equal((await api('POST',`/api/campaigns/${campaign}/activate`)).statusCode,200);
  const pay={branchId:branch,campaignId:campaign,name:'Notify after confirmed payment',enabled:true,triggerType:'PAYMENT_CONFIRMED',
   lifecycle:'OPEN',ownerCondition:'ASSIGNED',actionType:'SEND_IN_APP_NOTIFICATION',delayMinutes:0,priority:'NORMAL',
   paymentCondition:'TEST_CONFIRMED',note:'Synthetic payment confirmed',reason:'Approve internal payment automation'};
  const enroll={...pay,name:'Follow up after enrollment',triggerType:'ENROLLMENT_CONFIRMED',actionType:'CREATE_FOLLOW_UP',
   enrollmentCondition:'TEST_CONFIRMED',delayMinutes:60,note:'Synthetic enrollment follow-up'};
  assert.equal((await api('POST','/api/automations',pay,'other')).statusCode,404);
  assert.equal((await api('POST','/api/automations',pay,'agent')).statusCode,403);
  const payRule=await api('POST','/api/automations',pay),enrollRule=await api('POST','/api/automations',enroll);
  assert.equal(payRule.statusCode,201,payRule.body);
  assert.equal(enrollRule.statusCode,201,enrollRule.body);
  assert.equal((await api('POST','/api/automations',{...pay,paymentCondition:'CUSTOMER_CLAIM'})).statusCode,400);
  const liveRule=await api('POST','/api/automations',{...pay,name:'Require confirmed live payment',paymentCondition:'LIVE_CONFIRMED'});
  assert.equal(liveRule.statusCode,201,liveRule.body);
  const transfer=await f.request();
  const pendingLeads=(mode:'LIVE'|'TEST',actor='manager')=>
    api('GET',`/api/leads?page=1&lifecycle=OPEN&pendingPayment=YES&paymentMode=${mode}`,undefined,actor);
  const testPending=await pendingLeads('TEST');
  assert.equal(testPending.statusCode,200,testPending.body);
  assert.deepEqual(testPending.json().items.map((item:{id:string})=>item.id),[lead]);
  assert.equal((await api('GET','/api/dashboard?paymentMode=TEST')).json().counts.pendingPayment,String(testPending.json().total));
  assert.deepEqual((await pendingLeads('LIVE')).json().items,[]);
  assert.deepEqual((await pendingLeads('TEST','second')).json().items,[]);
  assert.deepEqual((await pendingLeads('TEST','other')).json().items,[]);
  const proof=f.approval(transfer),path=`/api/leads/${lead}/bank-transfers/${transfer.id}/confirm`;
  const sources=()=>db`SELECT trigger_type,s.id FROM automation_source s JOIN notification_event n ON n.id=s.id
    WHERE s.lead_id=${lead} AND s.trigger_type IN ('PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED') ORDER BY s.trigger_type`;
  assert.equal((await sources()).length,0);
  assert.equal((await api('POST',path,proof,'agent')).statusCode,403);
  assert.equal((await api('POST',path,{...proof,bankVerified:false})).statusCode,400);
  assert.equal((await sources()).length,0);
  const [pending]=await db`SELECT automation_payment_matches(${lead},${f.org},'TEST_CONFIRMED') paid,
   automation_enrollment_matches(${lead},${f.org},'TEST_CONFIRMED') enrolled`;
  assert.equal(pending!.paid,false);
  assert.equal(pending!.enrolled,false);
  // Observe the genuine Payment inside its transaction before the independent Enrollment is written.
  await db`CREATE FUNCTION check_automation_between_financial_writes() RETURNS trigger LANGUAGE plpgsql AS $$
   DECLARE org uuid; BEGIN
    SELECT organization_id INTO org FROM lead WHERE id=NEW.lead_id;
    IF NOT automation_payment_matches(NEW.lead_id,org,'TEST_CONFIRMED')
     OR NOT automation_enrollment_matches(NEW.lead_id,org,'TEST_UNCONFIRMED')
     OR automation_payment_matches(NEW.lead_id,org,'LIVE_CONFIRMED')
    THEN RAISE EXCEPTION 'Unexpected conditional result between financial writes'; END IF;
    RETURN NEW;
   END $$`;
  await db`CREATE TRIGGER check_automation_between_financial_writes BEFORE INSERT ON enrollment
   FOR EACH ROW EXECUTE FUNCTION check_automation_between_financial_writes()`;
  try {
   for(let replay=0;replay<2;replay++){
    const confirmed=await api('POST',path,proof);
    assert.equal(confirmed.statusCode,200,confirmed.body);
    assert.deepEqual((await pendingLeads('TEST')).json().items,[]);
   }
  } finally {
   await db`DROP TRIGGER check_automation_between_financial_writes ON enrollment`;
   await db`DROP FUNCTION check_automation_between_financial_writes()`;
  }
  const captured=await sources();
  assert.deepEqual(captured.map(row=>row.trigger_type),['ENROLLMENT_CONFIRMED','PAYMENT_CONFIRMED']);
  await assert.rejects(db`INSERT INTO automation_source(id) VALUES(${captured[0]!.id})`,/AUTOMATION_TRUSTED_SOURCE_REQUIRED/);
  const late=await api('POST','/api/automations',{...pay,name:'Approved after the financial event'});
  assert.equal(late.statusCode,201,late.body);
  for(let i=0;i<20;i++)if(!await processOneAutomationMatch(db))break;
  for(let i=0;i<20;i++)if(!await processOneAutomationExecution(db))break;
  const effects=await db`SELECT s.trigger_type,e.rule_id,e.state,e.result_code FROM automation_execution e
   JOIN automation_source s ON s.id=e.source_id WHERE s.lead_id=${lead} ORDER BY s.trigger_type,e.state DESC`;
  assert.deepEqual(effects.filter(row=>row.state==='SUCCEEDED').map(row=>[row.trigger_type,row.rule_id,row.state]),[
   ['ENROLLMENT_CONFIRMED',enrollRule.json().id,'SUCCEEDED'],['PAYMENT_CONFIRMED',payRule.json().id,'SUCCEEDED'],
  ]);
  assert.equal(effects.length,3);
  const skipped=effects.find(row=>row.rule_id===liveRule.json().id);
  assert.equal(skipped?.state,'SKIPPED');
  assert.equal(skipped?.result_code,'CONDITIONS_NOT_MET');
  assert.equal((await api('GET','/api/automation/executions',undefined,'other')).json().items.length,0);
  assert.equal((await db`SELECT count(*)::int n FROM follow_up WHERE lead_id=${lead} AND kind='AUTOMATION'`)[0]!.n,1);
  assert.equal((await db`SELECT count(*)::int n FROM notification_event WHERE lead_id=${lead} AND event_type='AUTOMATION_NOTICE'`)[0]!.n,1);
  assert.equal(await processOneAutomationMatch(db),false);
  assert.equal(await processOneAutomationExecution(db),false);
});
test('Bank Transfer manual approval enforces native scope/session/exact money, dedup/concurrency, audit atomicity and independent Enrollment',async(t)=> {
  const f=await fixture(t);const { db,api,users,accountId,accountInput,lead,lead2 }=f;
  assert.equal((await api('POST','/api/payments/bank-accounts',accountInput,'agent')).statusCode,403);
  assert.equal((await api('POST','/api/payments/bank-accounts',accountInput,'other')).statusCode,404);
  assert.equal((await api('POST','/api/payments/bank-accounts',accountInput)).statusCode,409);
  assert.equal((await api('GET','/api/payments/bank-accounts',undefined,'agent')).statusCode,403);
  assert.equal((await api('GET',`/api/payments/bank-accounts/${accountId}/history`,undefined,'other')).statusCode,404);
  assert.equal((await api('GET','/api/payments/bank-accounts',undefined,'foreign')).json().items.length,0);
  assert.equal((await api('GET',`/api/leads/${lead}/payment-methods`,undefined,'agent')).json().items[0].preparationAvailable,true);
  const input=f.requestInput();const races=await Promise.all(Array.from({ length:4 },()=>api('POST',`/api/leads/${lead}/bank-transfers`,input,'agent')));
  assert.deepEqual(races.map((r)=>r.statusCode).sort(),[200,200,200,201]);const r=races[0]!.json();assert.ok(r.reference.startsWith('BT-'));assert.equal(r.payment_id,null);assert.equal(r.enrollment_id,null);
  const dashboard=async(mode:'TEST'|'LIVE',who='agent')=>{
    const snapshot=await api('GET','/api/dashboard?paymentMode='+mode,undefined,who);
    assert.equal(snapshot.statusCode,200,snapshot.body);
    assert.equal(snapshot.body.includes(r.reference),false);
    const {pendingPayment,confirmedPayments,enrollments}=snapshot.json().counts;
    return {pendingPayment,confirmedPayments,enrollments};
  };
  assert.deepEqual(await dashboard('TEST'),{pendingPayment:'1',confirmedPayments:'0',enrollments:'0'});
  assert.deepEqual(await dashboard('LIVE'),{pendingPayment:'0',confirmedPayments:'0',enrollments:'0'});
  assert.equal((await dashboard('TEST','other')).pendingPayment,'0');
  const destination=(await db`INSERT INTO campaign(organization_id,branch_id,name,status)
    VALUES(${f.org},${f.otherBranch},'Bank transfer destination','ACTIVE') RETURNING id`)[0]!.id;
  const leadRoot=`/api/leads/${lead}`, version=(await api('GET',leadRoot)).json().lead.version;
  const blocked=await api('POST',leadRoot+'/branch-transfers',{version,branchId:f.otherBranch,campaignId:destination,
    agentId:null,reason:'Reconcile the original financial scope'},'admin');
  assert.equal(blocked.statusCode,409,blocked.body);
  assert.equal(blocked.json().error,'LEAD_TRANSFER_PAYMENT_REVIEW');
  assert.equal((await api('POST',`/api/leads/${lead}/bank-transfers`,{ ...input,amount:'26' },'agent')).statusCode,409);
  assert.equal((await api('POST',`/api/leads/${lead}/bank-transfers`,{ ...f.requestInput(),paid:true },'agent')).statusCode,400);
  assert.equal((await api('GET',`/api/leads/${lead}/bank-transfers`,undefined,'second')).statusCode,404);
  const path=`/api/leads/${lead}/bank-transfers/${r.id}/confirm`;const proof=f.approval(r);
  assert.equal((await api('POST',path,proof,'agent')).statusCode,403);assert.equal((await api('POST',path,proof,'other')).statusCode,404);
  assert.equal((await api('POST',path,{ ...proof,bankVerified:false })).statusCode,400);
  assert.equal((await api('POST',path,{ ...proof,uploadedReceipt:'customer-proof' })).statusCode,400);
  for(const change of [{ amount:'24.00' },{ currency:'JPY',amount:'25' },{ accountIdentifier:'OTHER-ACCOUNT' },{ reference:'BT-'+'0'.repeat(32) }])assert.equal((await api('POST',path,{ ...proof,...change })).statusCode,409);
  assert.equal((await api('POST',path,{ ...proof,settledAt:'2030-01-01T00:00:00Z' })).statusCode,400);
  assert.equal(Number((await db`SELECT count(*) FROM payment_record`)[0]!.count),0);assert.equal(Number((await db`SELECT count(*) FROM enrollment`)[0]!.count),0);
  const approvals=await Promise.all(Array.from({ length:4 },()=>api('POST',path,proof)));assert.ok(approvals.every((x)=>x.statusCode===200),approvals.map((x)=>x.body).join('\n'));
  const paid=approvals[0]!.json();assert.equal(paid.payment_state,'CONFIRMED');assert.equal(paid.confirmation_source,'AUTHORIZED_MANUAL');assert.ok(paid.payment_id);assert.ok(paid.enrollment_id);
  const [manualProof]=await db`SELECT id,verified_at FROM bank_transfer_confirmation WHERE request_id=${r.id}`;
  assert.deepEqual(paid.enrollmentConfirmation,{source:'AUTHORIZED_MANUAL',reference:manualProof!.id,verifiedAt:manualProof!.verified_at.toISOString()});
  assert.deepEqual(await dashboard('TEST'),{pendingPayment:'0',confirmedPayments:'1',enrollments:'1'});
  assert.equal(Number((await db`SELECT count(*) FROM bank_transfer_confirmation`)[0]!.count),1);assert.equal(Number((await db`SELECT count(*) FROM enrollment`)[0]!.count),1);
  assert.equal((await db`SELECT lifecycle FROM lead WHERE id=${lead}`)[0]!.lifecycle,'OPEN');
  const other=await f.request(lead2);assert.equal((await api('POST',`/api/leads/${lead2}/bank-transfers/${other.id}/confirm`,{ ...f.approval(other),transactionId:proof.transactionId })).statusCode,409);
  await assert.rejects(()=>db`UPDATE bank_transfer_request SET amount='1.00' WHERE id=${r.id}`,/BANK_REQUEST_IMMUTABLE/);
  await assert.rejects(()=>db`UPDATE bank_transfer_confirmation SET reason='rewrite' WHERE request_id=${r.id}`,/BANK_CONFIRMATION_IMMUTABLE/);
  await assert.rejects(()=>db`UPDATE payment_record SET state='PENDING' WHERE bank_request_id=${r.id}`,/BANK_PAYMENT_IMMUTABLE/);
  await assert.rejects(()=>db`UPDATE payment_record SET bank_request_id=NULL WHERE bank_request_id=${r.id}`,/PAYMENT_SOURCE_IMMUTABLE/);
  await assert.rejects(()=>db`INSERT INTO enrollment(lead_id,payment_id) VALUES (${lead2},${paid.payment_id})`,/ENROLLMENT_TRUSTED_PAYMENT_REQUIRED/);
  await assert.rejects(()=>db`UPDATE bank_transfer_account SET beneficiary='different',version=version+1 WHERE id=${accountId}`,/BANK_ACCOUNT_IDENTITY_IMMUTABLE/);
  await assert.rejects(()=>db`DELETE FROM bank_transfer_account_history WHERE account_id=${accountId}`,/BANK_HISTORY_IMMUTABLE/);
  await assert.rejects(()=>db`INSERT INTO bank_transfer_account_history(account_id,version,snapshot) VALUES (${accountId},99,'{}'::jsonb)`,/BANK_ACCOUNT_HISTORY_SNAPSHOT_INVALID/);
  const p2=f.approval(other);
  await db`CREATE FUNCTION synthetic_bank_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='BANK_TRANSFER_CONFIRMED' THEN RAISE EXCEPTION 'synthetic bank audit failure'; END IF; RETURN NEW; END $$`;
  await db`CREATE TRIGGER synthetic_bank_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION synthetic_bank_audit_failure()`;
  try { assert.equal((await api('POST',`/api/leads/${lead2}/bank-transfers/${other.id}/confirm`,p2)).statusCode,500);
    assert.equal(Number((await db`SELECT count(*) FROM bank_transfer_confirmation WHERE request_id=${other.id}`)[0]!.count),0); }
  finally { await db`DROP TRIGGER synthetic_bank_audit ON audit_log`;await db`DROP FUNCTION synthetic_bank_audit_failure()`; }
  await db`UPDATE user_session SET expires_at=now()-interval '1 second' WHERE id=${users.manager!.session}`;
  assert.equal((await api('POST',`/api/leads/${lead2}/bank-transfers/${other.id}/confirm`,p2)).statusCode,401);
  await assert.rejects(()=>db`INSERT INTO bank_transfer_confirmation(request_id,source,transaction_id,account_id,mode,account_identifier,reference,amount,minor,currency,settled_at,actor_id,session_id,reason,bank_verified)
    VALUES (${other.id},'AUTHORIZED_MANUAL',${p2.transactionId},${accountId},'TEST',${accountInput.accountIdentifier},${other.reference},'25.00','2500','EUR',now(),${users.manager!.id},${users.manager!.session},'native expired session',true)`,/BANK_MANUAL_APPROVAL_DENIED/);
  await db`UPDATE user_session SET expires_at=now()+interval '1 hour' WHERE id=${users.manager!.session}`;
  await assert.rejects(()=>db`INSERT INTO bank_transfer_confirmation(request_id,source,transaction_id,account_id,mode,account_identifier,reference,amount,minor,currency,settled_at,actor_id,session_id,reason,bank_verified)
    VALUES (${other.id},'AUTHORIZED_MANUAL',${p2.transactionId},${accountId},'TEST',${accountInput.accountIdentifier},${other.reference},'25.00','2500','EUR',now(),${users.manager!.id},${users.manager!.session},NULL,true)`,/bank_manual_evidence_required/);
  const update={ name:'Disabled bank account',instructions:'Disabled instructions',active:false,version:1,reason:'Bank account disabled for review' };
  assert.equal((await api('PUT',`/api/payments/bank-accounts/${accountId}`,update)).statusCode,200);
  assert.equal((await api('PUT',`/api/payments/bank-accounts/${accountId}`,update)).statusCode,409);
  assert.equal((await api('POST',`/api/leads/${lead2}/bank-transfers/${other.id}/confirm`,p2)).statusCode,409);
  assert.equal((await api('POST',`/api/leads/${lead}/bank-transfers`,f.requestInput(),'agent')).statusCode,404);
  const saved=(await api('GET',`/api/leads/${lead}/bank-transfers`,undefined,'agent')).json().items[0];assert.equal(saved.enrollment_id,paid.enrollment_id);assert.equal(saved.instructions,accountInput.instructions);
  const history=(await api('GET',`/api/payments/bank-accounts/${accountId}/history?limit=1`)).json();assert.equal(history.items[0].version,2);assert.equal(history.nextVersion,2);
  assert.equal((await api('GET',`/api/payments/bank-accounts/${accountId}/history?before=2`)).json().items[0].snapshot.beneficiary,accountInput.beneficiary);
  await db`UPDATE lead SET assigned_agent_id=${users.second!.id},version=version+1 WHERE id=${lead}`;
  assert.equal((await api('GET',`/api/leads/${lead}/bank-transfers`,undefined,'agent')).statusCode,404);
  assert.equal((await api('GET',`/api/leads/${lead}/bank-transfers`,undefined,'second')).json().items[0].confirmation_source,'AUTHORIZED_MANUAL');
});
test('Branch transfer waits for trusted bank reconciliation and protects the original Payment and Enrollment on repeat transfers',async t=>{
  const f=await fixture(t);
  const {db,api,lead,lead2,org,branch,otherBranch,users}=f;
  const root='/api/leads/'+lead;
  const original=(await api('GET',root)).json().lead;
  assert.equal((await api('POST','/api/campaigns/'+original.campaign_id+'/activate')).statusCode,200);
  const [destination]=await db`INSERT INTO campaign(organization_id,branch_id,name,status)
    VALUES(${org},${otherBranch},'Reconciled destination','ACTIVE') RETURNING id`;
  const payment=await f.request();
  const confirm=root+'/bank-transfers/'+payment.id+'/confirm';
  const proof=f.approval(payment);
  const move={version:original.version,branchId:otherBranch,campaignId:destination!.id,agentId:null,reason:'Move after trusted settlement'};
  assert.equal((await api('POST',root+'/branch-transfers',move,'admin')).json().error,'LEAD_TRANSFER_PAYMENT_REVIEW');
  const [confirmation,firstMove]=await Promise.all([
    api('POST',confirm,proof),
    api('POST',root+'/branch-transfers',move,'admin'),
  ]);
  assert.equal(confirmation.statusCode,200,confirmation.body);
  if(firstMove.statusCode!==200)assert.equal(firstMove.json().error,'LEAD_TRANSFER_PAYMENT_REVIEW',firstMove.body);
  const moved=firstMove.statusCode===200 ? firstMove : await api('POST',root+'/branch-transfers',move,'admin');
  assert.equal(moved.statusCode,200,moved.body);
  const paid=confirmation.json();
  async function report(path:string,actor='admin'){
    const response=await api('GET',path,undefined,actor);
    assert.equal(response.statusCode,200,response.body);
    return response.json();
  }
  const sourceReport='/api/analytics/overview?paymentMode=TEST&branchId='+branch+'&campaignId='+original.campaign_id;
  const sourceRows='/api/analytics/financial-records?paymentMode=ALL&branchId='+branch+'&campaignId='+original.campaign_id;
  const destinationReport='/api/analytics/overview?paymentMode=TEST&branchId='+otherBranch;
  const revenue=[{amount:'25.00',mode:'TEST',currency:'EUR',payments:'1'}];
  const initialRow=(await report(sourceRows)).items[0];
  assert.equal(initialRow.id,paid.payment_id);
  assert.equal(initialRow.archived,true);
  assert.deepEqual((await report(sourceReport)).revenue,revenue);
  assert.equal((await report(sourceReport)).enrollment_records,'1');
  assert.deepEqual((await report(destinationReport)).revenue,[]);
  assert.deepEqual((await report('/api/analytics/overview?paymentMode=ALL')).revenue,revenue);
  assert.deepEqual((await report('/api/analytics/overview?paymentMode=LIVE')).revenue,[]);
  assert.equal((await report('/api/dashboard?paymentMode=TEST')).counts.confirmedPayments,'1');
  assert.equal((await report('/api/dashboard?paymentMode=TEST')).counts.enrollments,'1');
  assert.equal((await report(sourceRows+'&payment=CONFIRMED&enrollment=ENROLLED')).items.length,1);
  assert.equal((await report(sourceRows+'&payment=NONE')).items.length,0);
  assert.equal((await report('/api/analytics/financial-records?paymentMode=ALL','foreign')).items.length,0);
  const [history]=await db`SELECT source_branch_id,source_campaign_id,payment_id FROM transferred_financial_history
    WHERE bank_request_id=${payment.id}`;
  assert.deepEqual(history,{source_branch_id:branch,source_campaign_id:original.campaign_id,payment_id:paid.payment_id});
  const [record]=(await api('GET',root+'/bank-transfers',undefined,'admin')).json().items;
  assert.equal(record.archived,true);
  assert.equal(record.origin_branch,'A');
  assert.equal(record.payment_id,paid.payment_id);
  assert.equal(record.enrollment_id,paid.enrollment_id);
  assert.deepEqual((await api('GET',root+'/bank-transfers',undefined,'other')).json().items,[]);
  assert.equal((await api('GET',root+'/bank-transfers',undefined,'manager')).statusCode,404);
  assert.equal((await api('GET',root+'/bank-transfers',undefined,'foreign')).statusCode,404);
  assert.equal((await api('POST',confirm,proof,'admin')).statusCode,404);
  const back=await api('POST',root+'/branch-transfers',{...move,version:moved.json().version,branchId:branch,
    campaignId:original.campaign_id,agentId:users.agent!.id},'admin');
  assert.equal(back.statusCode,200,back.body);
  for(const actor of ['manager','agent']) {
    assert.deepEqual((await api('GET',root+'/bank-transfers',undefined,actor)).json().items,[]);
    assert.equal((await api('GET',root+'/activity',undefined,actor)).body.includes(proof.transactionId),false);
    assert.deepEqual((await report(sourceRows,actor)).items,[]);
    assert.deepEqual((await report(sourceReport,actor)).revenue,[]);
    assert.equal((await report('/api/dashboard?paymentMode=TEST',actor)).counts.confirmedPayments,'0');
    assert.equal((await report('/api/analytics/leads?metric=PAID&paymentMode=TEST',actor)).items.length,0);
    assert.equal((await report('/api/leads?payment=CONFIRMED&paymentMode=TEST',actor)).items.length,0);
  }
  assert.deepEqual((await report('/api/analytics/financial-records?paymentMode=ALL','other')).items,[]);
  const [reported]=(await report(sourceRows)).items;
  assert.equal(reported.archived,true);
  assert.equal(reported.branch_name,'A');
  assert.equal(reported.campaign_name,'Bank campaign');
  assert.ok(reported.enrolled_at);
  assert.equal('transaction_id' in reported,false);
  assert.deepEqual((await report('/api/analytics/overview?paymentMode=TEST')).revenue,revenue);
  assert.deepEqual((await api('GET','/api/audit-events?targetId='+payment.id,undefined,'manager')).json().items,[]);
  assert.ok((await api('GET','/api/audit-events?targetId='+payment.id,undefined,'admin')).json().items.length);
  assert.equal((await db`SELECT count(*)::int AS total FROM enrollment WHERE payment_id=${paid.payment_id}`)[0]!.total,1);
  await assert.rejects(db`DELETE FROM lead_transfer_payment_history WHERE payment_id=${paid.payment_id}`,/IMMUTABLE/);

  const freshRoot='/api/leads/'+lead2;
  const fresh=(await api('GET',freshRoot)).json().lead;
  const [issued,transferred]=await Promise.all([
    api('POST',freshRoot+'/bank-transfers',f.requestInput(),'admin'),
    api('POST',freshRoot+'/branch-transfers',{...move,version:fresh.version},'admin'),
  ]);
  assert.notEqual(issued.statusCode===201,transferred.statusCode===200,issued.body+' '+transferred.body);
  assert.equal((await db`SELECT count(*)::int AS total FROM bank_transfer_request WHERE lead_id=${lead2}`)[0]!.total,issued.statusCode===201 ? 1 : 0);
  if(issued.statusCode===201)assert.equal(transferred.json().error,'LEAD_TRANSFER_PAYMENT_REVIEW');
  else assert.equal(issued.json().error,'BANK_METHOD_NOT_AVAILABLE');
});
test('Historical finance keeps both modes and currencies in the original scope across successive transfers',async t=>{
  const f=await fixture(t),{api,db,org,branch,otherBranch,lead,users}=f;
  const root='/api/leads/'+lead;
  const [source]=await db`SELECT campaign_id FROM lead WHERE id=${lead}`;
  assert.equal((await api('POST','/api/campaigns/'+source!.campaign_id+'/activate')).statusCode,200);
  const [destination]=await db`INSERT INTO campaign(organization_id,branch_id,name,status)
    VALUES(${org},${otherBranch},'Other attributed campaign','ACTIVE') RETURNING id`;
  const liveAccount=await api('POST','/api/payments/bank-accounts',{
    ...f.accountInput,name:'Synthetic LIVE-mode fixture',mode:'LIVE',accountIdentifier:'SYNTHETIC-LIVE-MODE',
  });
  assert.equal(liveAccount.statusCode,201,liveAccount.body);
  const method=await api('POST','/api/payments/methods',{...f.methodInput,connectionId:liveAccount.json().id});
  assert.equal(method.statusCode,201,method.body);
  const pending=await f.request();
  const second=await api('POST',root+'/bank-transfers',{...f.requestInput(),methodId:method.json().id,amount:'2500',currency:'JPY'},'agent');
  assert.equal(second.statusCode,201,second.body);
  for(const [request,override] of [[pending,{}],[second.json(),{amount:'2500',currency:'JPY',accountIdentifier:'SYNTHETIC-LIVE-MODE'}]] as const) {
    const settled=await api('POST',root+'/bank-transfers/'+request.id+'/confirm',{...f.approval(request),...override});
    assert.equal(settled.statusCode,200,settled.body);
  }
  const read=async (path:string)=>{
    const result=await api('GET',path,undefined,'admin');
    assert.equal(result.statusCode,200,result.body);
    return result.json();
  };
  const overview='/api/analytics/overview?paymentMode=ALL';
  const both=await read(overview);
  const revenue=both.revenue;
  assert.deepEqual(revenue,[{currency:'EUR',mode:'TEST',amount:'25.00',payments:'1'},
    {currency:'JPY',mode:'LIVE',amount:'2500',payments:'1'}]);
  assert.deepEqual(both.payments,[{mode:'LIVE',state:'CONFIRMED',count:'1'},{mode:'TEST',state:'CONFIRMED',count:'1'}]);
  assert.equal(both.enrollment_records,null);
  assert.deepEqual(both.financial_by_mode.map((row:{mode:string;paid:string;enrolled:string;enrollmentRecords:string})=>
    [row.mode,row.paid,row.enrolled,row.enrollmentRecords]),[['LIVE','1','1','1'],['TEST','1','1','1']]);
  await t.test('An operational Agent sees LIVE financial evidence only', async () => {
    // Both connections read these synthetic rows. Only the exact test target opts into TEST visibility.
    const operationalUrl = new URL(url);
    operationalUrl.searchParams.set('application_name', 'operational_visibility_fixture');
    const operationalDb = createDatabase(operationalUrl.href);
    const operationalApp = await buildApp(operationalDb, { logger: false });
    try {
      const call = (path: string, method: 'GET' | 'PUT' = 'GET', payload?: object) => operationalApp.inject({
        method, url: path, payload, headers: { cookie: users.agent!.cookie, origin: process.env.APP_ORIGIN! },
      });
      const financialEvents = (result: { items: { id: string; leadId: string; paymentId: string | null }[] }) =>
        result.items.filter(item => item.leadId === lead && item.paymentId);
      const isolated = financialEvents((await api('GET', '/api/notifications?limit=50', undefined, 'agent')).json());
      assert.equal(isolated.length, 4);
      const [testPayment] = await db`SELECT id FROM payment_record WHERE bank_request_id=${pending.id}`;
      const hidden = isolated.filter(item => item.paymentId === testPayment!.id);
      const response = await call('/api/notifications?limit=50');
      assert.equal(response.statusCode, 200, response.body);
      assert.equal(hidden.length, 2);
      assert.deepEqual(financialEvents(response.json()), isolated.filter(item => item.paymentId !== testPayment!.id));
      assert.equal((await call('/api/notifications/indicator')).json().hasUnread, true);
      for (const item of response.json().items) {
        assert.equal((await call(`/api/notifications/${item.id}/state`, 'PUT', { version: item.version, isRead: true })).statusCode, 200);
      }
      assert.equal((await call('/api/notifications/indicator')).json().hasUnread, false);
      for (const item of hidden) {
        assert.equal((await call(`/api/notifications/${item.id}/history`)).statusCode, 404);
        assert.equal((await call(`/api/notifications/${item.id}/state`, 'PUT', { version: 0, isRead: true })).statusCode, 404);
      }
      assert.deepEqual((await call(root+'/bank-transfers')).json().items.map((item:{mode:string})=>item.mode), ['LIVE']);
      assert.equal((await call('/api/dashboard?paymentMode=TEST')).json().paymentMode, 'LIVE');
      assert.deepEqual((await call('/api/analytics/financial-records?paymentMode=ALL')).json().items.map((item:{mode:string})=>item.mode), ['LIVE']);
      assert.equal((await call(root)).body.includes(pending.reference), false);
    } finally { await operationalApp.close(); await operationalDb.end(); }
  });
  const financial='/api/analytics/financial-records?paymentMode=ALL&limit=1';
  const first=await read(financial);
  assert.equal(first.items[0].archived,false);
  assert.ok(first.nextCursor);
  assert.equal((await read(financial+'&cursor='+encodeURIComponent(first.nextCursor))).items[0].archived,false);
  for(const [branchId,campaignId,agentId] of [[otherBranch,destination!.id,null],[branch,source!.campaign_id,users.agent!.id]]) {
    const current=await read(root);
    const transfer=await api('POST',root+'/branch-transfers',{
      version:current.lead.version,branchId,campaignId,agentId,reason:'Verify original financial attribution',
    },'admin');
    assert.equal(transfer.statusCode,200,transfer.body);
    assert.deepEqual((await read(overview)).revenue,revenue);
    assert.deepEqual((await read(overview+'&branchId='+branch+'&campaignId='+source!.campaign_id)).revenue,revenue);
    assert.deepEqual((await read(overview+'&branchId='+otherBranch)).revenue,[]);
    assert.deepEqual((await read(overview)).financial_by_mode.map((row:{mode:string;enrollmentRecords:string})=>
      [row.mode,row.enrollmentRecords]),[['LIVE','1'],['TEST','1']]);
    const result=await read(financial);
    assert.ok(result.items[0].archived);
    const next=await read(financial+'&cursor='+encodeURIComponent(result.nextCursor));
    assert.ok(next.items[0].archived);
    assert.notEqual(next.items[0].id,result.items[0].id);
    assert.equal(next.nextCursor,null);
  }
});
test('Final bank non-settlement permits transfer with original history and quarantines conflicting settlements',async t=> {
  const f=await fixture(t),{db,app,api,org,branch,otherBranch,lead,lead2,accountId,accountInput,users}=f;
  const root='/api/leads/'+lead;
  const original=(await api('GET',root)).json().lead;
  assert.equal((await api('POST','/api/campaigns/'+original.campaign_id+'/activate')).statusCode,200);
  const [destination]=await db`INSERT INTO campaign(organization_id,branch_id,name,status)
    VALUES(${org},${otherBranch},'Final bank destination','ACTIVE') RETURNING id`;
  const move={version:original.version,branchId:otherBranch,campaignId:destination!.id,agentId:null,reason:'Move after final verification'};
  const r=await f.request();
  const path=root+'/bank-transfers/'+r.id;
  // Database guards compare both ends at microsecond precision. A JavaScript timestamp
  // can fall on either side of the valid interval on a fast local connection.
  async function evidenceTime(id:string) {
    const [stamp]=await db`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS instant
      FROM bank_transfer_request WHERE id=${id} AND created_at<=clock_timestamp()`;
    assert.ok(stamp);
    return stamp.instant as string;
  }
  const evidence={requestReference:r.reference,evidenceSource:'BANK_ISSUED_DOCUMENT',evidenceReference:'BANK-FINAL-43178',
    evidenceAt:await evidenceTime(r.id),reason:'Bank confirms cancellation of this exact instruction with no settlement',bankVerified:true,settlementUnavailable:true};
  const resolve=(proof:object=evidence,actor='manager')=>api('POST',path+'/resolve-unpaid',proof,actor);
  assert.equal((await api('POST',root+'/branch-transfers',move,'admin')).json().error,'LEAD_TRANSFER_PAYMENT_REVIEW');
  assert.equal((await resolve({...evidence,settlementUnavailable:false})).statusCode,400);
  assert.equal((await resolve({...evidence,evidenceSource:'CUSTOMER_RECEIPT'})).statusCode,400);
  assert.equal((await resolve({...evidence,evidenceAt:'2000-01-01T00:00:00Z'})).json().error,'BANK_NON_SETTLEMENT_EVIDENCE_INVALID');
  assert.equal((await resolve({...evidence,requestReference:'INCORRECT'})).json().error,'BANK_NON_SETTLEMENT_EVIDENCE_INVALID');
  assert.equal((await resolve(evidence,'agent')).statusCode,403);
  for(const actor of ['other','foreign'])assert.equal((await resolve(evidence,actor)).statusCode,404);
  const [resolved,concurrentMove]=await Promise.all([resolve(),api('POST',root+'/branch-transfers',move,'admin')]);
  assert.equal(resolved.statusCode,200,resolved.body);
  assert.equal(resolved.json().settlement_state,'NOT_SETTLED_FINAL');
  assert.equal(resolved.json().enrollmentConfirmation,null);
  assert.equal(resolved.json().non_settlement_evidence.reference,evidence.evidenceReference);
  if(concurrentMove.statusCode!==200)assert.equal(concurrentMove.json().error,'LEAD_TRANSFER_PAYMENT_REVIEW',concurrentMove.body);
  const moved=concurrentMove.statusCode===200 ? concurrentMove : await api('POST',root+'/branch-transfers',move,'admin');
  assert.equal(moved.statusCode,200,moved.body);
  const dashboard=async(actor:string)=>{
    const response=await api('GET','/api/dashboard?paymentMode=TEST',undefined,actor);
    assert.equal(response.statusCode,200,response.body);
    return response.json().counts.pendingPayment;
  };
  assert.equal(await dashboard('other'),'0');
  assert.equal(await dashboard('admin'),'0');
  const independent=await f.request(lead2);
  assert.ok(independent.id);
  assert.equal(await dashboard('manager'),'1');
  const secret='SyntheticFinalBankProof'.repeat(3);
  const source=(await api('POST',`/api/payments/bank-accounts/${accountId}/sources`,{
    description:'Synthetic independent bank settlement connector',secret,trustedSourceApproved:true,
  })).json();
  const send=async(r:{reference:string;amount:string;currency:string;created_at:string})=>{
    const raw=JSON.stringify({eventId:'evt-'+randomUUID(),transactionId:'REVIEW-'+randomUUID(),mode:'TEST',
      accountIdentifier:accountInput.accountIdentifier,reference:r.reference,amount:r.amount,currency:r.currency,
      settledAt:new Date(Date.parse(r.created_at)+1).toISOString(),status:'SETTLED'}),stamp=Math.floor(Date.now()/1000).toString();
    const signature=createHmac('sha256',secret).update(stamp+'.'+raw).digest('hex');
    return app.inject({method:'POST',url:'/api/webhooks/bank-settlements/'+source.id,payload:raw,
      headers:{'content-type':'application/json','x-bank-signature':`t=${stamp},v1=${signature}`}});
  };
  assert.equal((await send(r)).statusCode,200);
  assert.equal(await processOneBankSettlement(db),true);
  const [job]=await db`SELECT * FROM bank_settlement_job`;
  assert.equal(job!.error_code,'BANK_NON_SETTLEMENT_CONFLICT');
  assert.equal(job!.state,'NEEDS_ATTENTION');
  assert.equal((await api('PUT','/api/notification-preferences/INTEGRATION_ALERT',{version:0,enabled:false},'admin')).statusCode,200);
  const fired=await Promise.all([processOneOperationalNotification(db),processOneOperationalNotification(db)]);
  assert.equal(fired.filter(Boolean).length,1);
  const alerts=async(actor:string)=>(await api('GET','/api/notifications?language=en',undefined,actor)).json().items
    .filter((item:{operational?:{condition:string}})=>item.operational?.condition==='BANK_SETTLEMENT_CONFLICT');
  const [alert]=await alerts('admin');assert.equal(alert.mandatory,true);assert.equal(alert.operational.financialReviewLeadId,lead);
  for(const actor of ['manager','other','agent','foreign'])assert.deepEqual(await alerts(actor),[]);
  assert.equal((await api('POST',`/api/payments/bank-accounts/${accountId}/events/${job!.event_id}/retry`,
    {version:job!.version,reason:'A conflict needs review instead of another match'},'admin')).statusCode,409);
  const manual={...f.approval(r),settledAt:new Date().toISOString()};
  for(const actor of ['manager','other','foreign'])assert.equal((await api('POST',path+'/confirm',manual,actor)).statusCode,404);
  const conflict=await api('POST',path+'/confirm',manual,'admin');
  assert.equal(conflict.statusCode,202,conflict.body);
  assert.equal((await api('POST',path+'/confirm',manual,'admin')).json().duplicate,true);
  assert.equal(await processOneOperationalNotification(db),false);
  assert.equal((await alerts('admin')).length,1);
  const first=(await api('GET',path+'/conflicts?limit=1',undefined,'admin')).json();
  assert.equal(first.items[0].source,'AUTHORIZED_MANUAL');assert.ok(first.nextCursor);
  const next=(await api('GET',path+'/conflicts?limit=1&cursor='+first.nextCursor,undefined,'admin')).json();
  assert.equal(next.items[0].source,'TRUSTED_FEED');assert.equal(next.nextCursor,null);
  assert.equal((await api('GET',path+'/conflicts',undefined,'agent')).statusCode,403);
  const archived=(await api('GET',root+'/bank-transfers',undefined,'admin')).json().items[0];
  assert.equal(archived.archived,true);assert.equal(archived.origin_branch,'A');assert.equal(archived.requires_financial_review,true);
  assert.equal((await api('GET',root+'/bank-transfers',undefined,'other')).json().items.length,0);
  const back=await api('POST',root+'/branch-transfers',{...move,version:moved.json().version,branchId:branch,
    campaignId:original.campaign_id,agentId:users.agent!.id},'admin');
  assert.equal(back.statusCode,200,back.body);
  for(const actor of ['manager','agent'])assert.deepEqual((await api('GET',root+'/bank-transfers',undefined,actor)).json().items,[]);
  for(const actor of ['manager','agent','admin'])assert.equal(await dashboard(actor),'1');
  assert.equal((await api('GET',path+'/conflicts',undefined,'manager')).statusCode,404);
  assert.ok(!(await api('GET',`/api/payments/bank-accounts/${accountId}/events`)).body.includes(r.reference));
  assert.equal((await db`SELECT count(*)::int AS n FROM payment_record`)[0]!.n,0);
  assert.equal((await db`SELECT count(*)::int AS n FROM enrollment`)[0]!.n,0);
  assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE action='BANK_SETTLEMENT_CONFLICT_REQUIRES_REVIEW'`)[0]!.n,2);
  assert.deepEqual((await api('GET','/api/analytics/overview?paymentMode=ALL',undefined,'admin')).json().revenue,[]);
  await assert.rejects(db`UPDATE bank_transfer_non_settlement SET reason='Change the original history' WHERE request_id=${r.id}`,
    /BANK_NON_SETTLEMENT_IMMUTABLE/);
  const pending=await f.request(lead2);
  assert.equal((await send(pending)).statusCode,200);
  const rejected=await api('POST',`/api/leads/${lead2}/bank-transfers/${pending.id}/resolve-unpaid`,
    {...evidence,requestReference:pending.reference,evidenceAt:await evidenceTime(pending.id)});
  assert.equal(rejected.json().error,'BANK_SETTLEMENT_EVIDENCE_EXISTS');
  assert.equal(await processOneBankSettlement(db),true);
  const [observed]=await db`SELECT j.state,j.error_code,j.attempts,a.outcome,
    (extract(epoch FROM e.settled_at-r.created_at)*1000000)::int AS lag_us,p.state AS payment
    FROM bank_settlement_event e JOIN bank_settlement_job j ON j.event_id=e.id
    JOIN bank_transfer_request r ON (r.account_id,r.reference)=(e.account_id,e.reference)
    LEFT JOIN bank_settlement_attempt a ON a.event_id=e.id AND a.number=j.attempts
    LEFT JOIN payment_record p ON p.bank_request_id=r.id WHERE r.id=${pending.id}`;
  t.diagnostic(JSON.stringify(observed));
  assert.ok(observed && observed.lag_us>0 && observed.state==='PROCESSED' && observed.outcome==='PROCESSED'
    && observed.payment==='CONFIRMED' && !observed.error_code,JSON.stringify(observed));

  const race=await f.request(lead2),raceRoot=`/api/leads/${lead2}`;
  const racePath=`${raceRoot}/bank-transfers/${race.id}`;
  const at=await evidenceTime(race.id);
  const current=(await api('GET',raceRoot)).json().lead;
  const [closure,settlement,transfer]=await Promise.all([
    api('POST',racePath+'/resolve-unpaid',{...evidence,requestReference:race.reference,evidenceAt:at},'admin'),
    api('POST',racePath+'/confirm',{...f.approval(race),settledAt:at},'admin'),
    api('POST',raceRoot+'/branch-transfers',{...move,version:current.version},'admin'),
  ]);
  const [outcome]=await db`SELECT EXISTS(SELECT 1 FROM bank_transfer_non_settlement WHERE request_id=${race.id}) AS closed,
    EXISTS(SELECT 1 FROM payment_record WHERE bank_request_id=${race.id}) AS paid`;
  assert.notEqual(outcome!.closed,outcome!.paid);
  assert.equal(closure.statusCode,outcome!.closed ? 200 : 409,closure.body);
  assert.equal(settlement.statusCode,outcome!.paid ? 200 : 202,settlement.body);
  if(transfer.statusCode!==200)assert.equal(transfer.json().error,'LEAD_TRANSFER_PAYMENT_REVIEW',transfer.body);
});

test('Predated authorized bank evidence is retained for review without settlement or enrollment',async t=>{
  const f=await fixture(t),{db,app,api,accountId,accountInput,lead}=f,r=await f.request();
  const path=`/api/leads/${lead}/bank-transfers/${r.id}`;
  const reason='BANK_SETTLEMENT_PREDATES_REQUEST';
  const earlier=new Date(Date.parse(r.created_at)-1).toISOString();
  const manual={...f.approval(r),settledAt:earlier};
  const secret='SyntheticBankFeedOnly'.repeat(3);
  const source=await api('POST',`/api/payments/bank-accounts/${accountId}/sources`,{
    description:'Synthetic independent bank settlement connector',secret,trustedSourceApproved:true,
  });
  assert.equal(source.statusCode,201,source.body);
  const event={eventId:randomUUID(),transactionId:randomUUID(),mode:'TEST',accountIdentifier:accountInput.accountIdentifier,
    reference:r.reference,amount:r.amount,currency:r.currency,settledAt:earlier,status:'SETTLED'};
  const raw=JSON.stringify(event),stamp=Math.floor(Date.now()/1000).toString();
  const accepted=await app.inject({method:'POST',url:'/api/webhooks/bank-settlements/'+source.json().id,payload:raw,headers:{
    'content-type':'application/json','x-bank-signature':`t=${stamp},v1=${createHmac('sha256',secret).update(stamp+'.'+raw).digest('hex')}`,
  }});
  assert.equal(accepted.statusCode,200,accepted.body);
  assert.equal(await processOneBankSettlement(db),true);
  const [job]=await db`SELECT j.state,j.error_code,j.version,j.event_id FROM bank_settlement_job j
    JOIN bank_settlement_event e ON e.id=j.event_id WHERE e.event_id=${event.eventId}`;
  await t.test('signed evidence enters terminal review',async()=>{
    assert.equal(job!.state,'NEEDS_ATTENTION');
    assert.equal(job!.error_code,reason);
    const accountEvent=`/api/payments/bank-accounts/${accountId}/events/${job!.event_id}`;
    assert.equal((await api('POST',accountEvent+'/retry',{version:job!.version,reason:'Reviewed irreconcilable date'})).statusCode,409);
    assert.deepEqual((await api('GET',accountEvent+'/attempts')).json().items.map((item:{error_code:string})=>item.error_code),[reason]);
  });
  await t.test('authorized manual evidence enters the same review',async()=>{
    const approved=await api('POST',path+'/confirm',manual);
    assert.equal(approved.statusCode,202,approved.body);
    assert.equal(approved.json().requires_financial_review,true);
    const repeated=await api('POST',path+'/confirm',manual);
    assert.equal(repeated.statusCode,202,repeated.body);
    assert.equal(repeated.json().duplicate,true);
  });
  for(const who of ['manager','admin']) {
    const review=await api('GET',path+'/conflicts',undefined,who);
    assert.equal(review.statusCode,200,review.body);
    assert.deepEqual(review.json().items.map((item:{review_code:string})=>item.review_code),[reason,reason]);
  }
  assert.equal((await api('GET',path+'/conflicts',undefined,'agent')).statusCode,403);
  assert.equal((await api('GET',path+'/conflicts',undefined,'other')).statusCode,404);
  for(const table of ['bank_transfer_confirmation','payment_record','enrollment'])
    assert.equal((await db.unsafe('SELECT count(*)::int AS n FROM '+table))[0]!.n,0);
  assert.equal((await db`SELECT count(*)::int AS n FROM bank_financial_review WHERE request_id=${r.id}`)[0]!.n,1);
  assert.equal((await db`SELECT count(*)::int AS n FROM operational_notification_source WHERE bank_request_id=${r.id}`)[0]!.n,1);
  await assert.rejects(db`INSERT INTO bank_transfer_confirmation(request_id,source,transaction_id,account_id,mode,account_identifier,
    reference,amount,minor,currency,settled_at,actor_id,session_id,reason,bank_verified)
    SELECT id,'AUTHORIZED_MANUAL',${manual.transactionId},account_id,mode,account_identifier,reference,amount,minor,currency,
      ${earlier}::text::timestamptz,${f.users.manager!.id},${f.users.manager!.session},${manual.reason},true
    FROM bank_transfer_request WHERE id=${r.id}`,/BANK_SETTLEMENT_PREDATES_REQUEST/);
  const [exact]=await db`SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS time FROM bank_transfer_request WHERE id=${r.id}`;
  const legitimate=await api('POST',path+'/confirm',{...manual,settledAt:exact!.time});
  assert.equal(legitimate.statusCode,200,legitimate.body);
  assert.equal(legitimate.json().payment_state,'CONFIRMED');
  assert.ok(legitimate.json().enrollment_id);
  assert.equal((await api('GET',path+'/conflicts')).json().items.length,2);
});

test('Bank signed feed uses durable independent reconciliation, exact original evidence, retries/leases, source rotation and no duplicate Payment/Enrollment',async(t)=> {
  const f=await fixture(t);const { db,app,api,accountId,accountInput,lead }=f;const r=await f.request();
  const secret='SyntheticBankFeedOnly'.repeat(3);const sourcePath=`/api/payments/bank-accounts/${accountId}/sources`;
  const sourceInput={ description:'Synthetic independent bank settlement connector',secret,trustedSourceApproved:true };
  assert.equal((await api('POST',sourcePath,sourceInput,'agent')).statusCode,403);assert.equal((await api('POST',sourcePath,sourceInput,'other')).statusCode,404);
  assert.equal((await api('POST',sourcePath,{ ...sourceInput,trustedSourceApproved:false })).statusCode,400);
  const source=(await api('POST',sourcePath,sourceInput)).json();assert.ok(source.id);assert.match(source.verification,/Pending/);
  const sourceList=(await api('GET',sourcePath)).json();assert.equal(JSON.stringify(sourceList).includes(secret),false);assert.equal(JSON.stringify(sourceList).includes('ciphertext'),false);
  const e={ eventId:'evt-'+randomUUID(),transactionId:'AUTO-'+randomUUID(),mode:'TEST',accountIdentifier:accountInput.accountIdentifier,reference:r.reference,amount:r.amount,currency:r.currency,settledAt:new Date(Date.parse(r.created_at)+1).toISOString(),status:'SETTLED' };
  const send=async(body:object=e,id=source.id,signed=true)=>{ const raw=JSON.stringify(body),stamp=Math.floor(Date.now()/1000).toString();return app.inject({ method:'POST',url:'/api/webhooks/bank-settlements/'+id,payload:raw,headers:{ 'content-type':'application/json','x-bank-signature':`t=${stamp},v1=${signed ? createHmac('sha256',secret).update(stamp+'.'+raw).digest('hex') : '0'.repeat(64)}` } }); };
  assert.equal((await send(e,source.id,false)).statusCode,400);assert.equal((await send({ ...e,status:'PENDING' })).statusCode,400);
  assert.equal((await send({ ...e,customerPaid:true })).statusCode,400);assert.equal((await send({ ...e,accountIdentifier:'CUSTOMER-ACCOUNT' })).statusCode,400);
  const receipts=await Promise.all(Array.from({ length:4 },()=>send()));assert.ok(receipts.every((x)=>x.statusCode===200),receipts.map((x)=>x.body).join('\n'));
  assert.equal(Number((await db`SELECT count(*) FROM bank_settlement_event`)[0]!.count),1);assert.equal(Number((await db`SELECT count(*) FROM payment_record`)[0]!.count),0);
  const reordered=Object.fromEntries(Object.entries(e).reverse());
  assert.deepEqual((await send(reordered)).json(),{accepted:true,duplicate:true});
  assert.equal((await send({ ...e,amount:'26.00' })).statusCode,409);
  const processed=await Promise.all(Array.from({ length:8 },()=>processOneBankSettlement(db)));assert.equal(processed.filter(Boolean).length,1);
  const paid=(await api('GET',`/api/leads/${lead}/bank-transfers`,undefined,'agent')).json().items[0];assert.equal(paid.payment_state,'CONFIRMED');assert.equal(paid.confirmation_source,'TRUSTED_FEED');assert.ok(paid.enrollment_id);
  const [feedProof]=await db`SELECT id FROM bank_transfer_confirmation WHERE request_id=${paid.id}`;
  assert.deepEqual(paid.enrollmentConfirmation,{source:'TRUSTED_FEED',reference:feedProof!.id,verifiedAt:paid.confirmed_at});
  const sameTx={ ...e,eventId:'evt-'+randomUUID() };assert.equal((await send(sameTx)).statusCode,200);await processOneBankSettlement(db);
  assert.equal(Number((await db`SELECT count(*) FROM enrollment`)[0]!.count),1);assert.equal(Number((await db`SELECT count(*) FROM bank_transfer_confirmation`)[0]!.count),1);
  const legacy={...e,eventId:'legacy-'+randomUUID()};
  const legacyHash=sha256(JSON.stringify(Object.fromEntries(Object.entries(legacy).reverse())));
  const [legacyEvent]=await db.begin(async tx=>{
    const [row]=await tx`INSERT INTO bank_settlement_event(source_id,account_id,event_id,transaction_id,mode,account_identifier,reference,amount,currency,settled_at,semantic_hash)
      VALUES(${source.id},${accountId},${legacy.eventId},${legacy.transactionId},${legacy.mode},${legacy.accountIdentifier},${legacy.reference},
        ${legacy.amount},${legacy.currency},${legacy.settledAt},${legacyHash}) RETURNING id`;
    await tx`INSERT INTO bank_settlement_job(event_id) VALUES(${row!.id})`;
    return [row!];
  });
  assert.deepEqual((await send(legacy)).json(),{accepted:true,duplicate:true});
  assert.equal((await send({...legacy,settledAt:new Date(Date.parse(legacy.settledAt)+1000).toISOString()})).statusCode,409);
  assert.equal(await processOneBankSettlement(db),true);
  assert.equal((await db`SELECT state FROM bank_settlement_job WHERE event_id=${legacyEvent!.id}`)[0]!.state,'PROCESSED');
  assert.deepEqual((await db`SELECT semantic_hash FROM bank_settlement_event WHERE id=${legacyEvent!.id}`)[0]!.semantic_hash,legacyHash);
  assert.equal((await db`SELECT count(*)::int AS n FROM enrollment`)[0]!.n,1);
  const unmatched={ ...e,eventId:'evt-'+randomUUID(),transactionId:'unmatched-'+randomUUID(),reference:'BT-'+'F'.repeat(32) };await send(unmatched);await processOneBankSettlement(db);
  const bad=(await db`SELECT e.id,j.version,j.error_code FROM bank_settlement_event e JOIN bank_settlement_job j ON j.event_id=e.id WHERE e.event_id=${unmatched.eventId}`)[0]!;assert.equal(bad.error_code,'BANK_REQUEST_NOT_FOUND');
  assert.equal((await api('POST',`/api/payments/bank-accounts/${accountId}/events/${bad.id}/retry`,{ version:bad.version,reason:'Reviewed unmatched reference' })).statusCode,200);
  assert.equal((await api('POST',`/api/payments/bank-accounts/${accountId}/events/${bad.id}/retry`,{ version:bad.version,reason:'Stale retry' })).statusCode,409);await processOneBankSettlement(db);
  const attempts=(await api('GET',`/api/payments/bank-accounts/${accountId}/events/${bad.id}/attempts`)).json();assert.equal(attempts.items.length,2);
  await assert.rejects(()=>db`UPDATE bank_settlement_event SET amount='1' WHERE id=${bad.id}`,/BANK_HISTORY_IMMUTABLE/);
  await assert.rejects(()=>db`UPDATE bank_settlement_attempt SET outcome='PROCESSED' WHERE event_id=${bad.id}`,/BANK_HISTORY_IMMUTABLE/);
  const r2=await f.request();const e2={ ...e,eventId:'evt-'+randomUUID(),transactionId:'AUTO-'+randomUUID(),reference:r2.reference,settledAt:new Date(Date.parse(r2.created_at)+1).toISOString() };await send(e2);
  await db`CREATE FUNCTION synthetic_bank_feed_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='BANK_TRANSFER_CONFIRMED' THEN RAISE EXCEPTION 'synthetic failure'; END IF; RETURN NEW; END $$`;
  await db`CREATE TRIGGER synthetic_bank_feed_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION synthetic_bank_feed_audit_failure()`;
  try { await processOneBankSettlement(db);assert.equal(Number((await db`SELECT count(*) FROM bank_transfer_confirmation WHERE request_id=${r2.id}`)[0]!.count),0);
    assert.equal((await db`SELECT j.state FROM bank_settlement_job j JOIN bank_settlement_event e ON e.id=j.event_id WHERE e.event_id=${e2.eventId}`)[0]!.state,'RETRY'); }
  finally { await db`DROP TRIGGER synthetic_bank_feed_audit ON audit_log`;await db`DROP FUNCTION synthetic_bank_feed_audit_failure()`; }
  // Explicit expired claim fixture, preserving the actual native transition and attempt count.
  const r3=await f.request();const e3={ ...e,eventId:'evt-'+randomUUID(),transactionId:'AUTO-'+randomUUID(),reference:r3.reference,settledAt:new Date(Date.parse(r3.created_at)+1).toISOString() };await send(e3);
  const job=(await db`SELECT id FROM bank_settlement_event WHERE event_id=${e3.eventId}`)[0]!;
  await db`UPDATE bank_settlement_job SET state='RUNNING',attempts=1,lease_token=${randomUUID()},lease_until=clock_timestamp()-interval '1 second',version=version+1 WHERE event_id=${job.id}`;
  await processOneBankSettlement(db);assert.equal((await db`SELECT state FROM bank_settlement_job WHERE event_id=${job.id}`)[0]!.state,'PROCESSED');
  assert.deepEqual((await db`SELECT outcome FROM bank_settlement_attempt WHERE event_id=${job.id} ORDER BY number`).map((x)=>x.outcome),['INTERRUPTED','PROCESSED']);
  const rotated=await api('POST',sourcePath,{ ...sourceInput,description:'Approved rotated connector' });assert.equal(rotated.statusCode,201);
  assert.equal((await send({ ...e,eventId:'late-old-source' })).statusCode,404);assert.equal((await api('GET',sourcePath)).json().items.length,2);
  assert.equal((await api('GET',`/api/payments/bank-accounts/${accountId}/events?limit=1`)).json().items.length,1);assert.ok((await api('GET',`/api/payments/bank-accounts/${accountId}/events?limit=1`)).json().nextCursor);
  assert.equal((await api('GET',`/api/payments/bank-accounts/${accountId}/events`,undefined,'agent')).statusCode,403);
  assert.equal((await api('GET',`/api/payments/bank-accounts/${accountId}/events`,undefined,'other')).statusCode,404);
});

test('Financial notifications require actual trusted Payment and separate Enrollment, roll back atomically and retain current scoped personal preferences/wording/history',async t=>{
 const f=await fixture(t),{db,api,lead,branch,users}=f,r=await f.request(),path=`/api/leads/${lead}/bank-transfers/${r.id}/confirm`,proof=f.approval(r);
 const feed=async(who='manager')=>{const response=await api('GET','/api/notifications?language=en&limit=50',undefined,who);assert.equal(response.statusCode,200,response.body);return response.json().items.filter((n:any)=>n.eventType==='PAYMENT_CONFIRMED'||n.eventType==='ENROLLMENT_CONFIRMED') as {id:string;eventType:string;paymentId:string;enrollmentId:string|null;title:string;version:number}[];};
 assert.deepEqual(await feed(),[]);assert.equal((await api('POST',path,{...proof,bankVerified:false})).statusCode,400);assert.deepEqual(await feed(),[]);
 await db`CREATE FUNCTION reject_financial_notice_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='IN_APP_NOTIFICATION_RECORDED' AND NEW.detail->>'eventType'='ENROLLMENT_CONFIRMED' THEN RAISE EXCEPTION 'FINANCIAL_NOTICE_AUDIT_FAILURE';END IF;RETURN NEW;END $$`;
 await db`CREATE TRIGGER reject_financial_notice_fixture BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION reject_financial_notice_fixture()`;
 try{assert.equal((await api('POST',path,proof)).statusCode,500);
  for(const table of ['bank_transfer_confirmation','payment_record','enrollment','notification_event'])assert.equal((await db.unsafe('SELECT count(*)::int AS n FROM '+table))[0]!.n,0);
 }finally{await db`DROP TRIGGER reject_financial_notice_fixture ON audit_log`;await db`DROP FUNCTION reject_financial_notice_fixture()`;}
 const approvals=await Promise.all(Array.from({length:8},()=>api('POST',path,proof)));assert.ok(approvals.every(n=>n.statusCode===200));
 const paid=approvals[0]!.json(),items=await feed();assert.deepEqual(items.map(n=>n.eventType).sort(),['ENROLLMENT_CONFIRMED','PAYMENT_CONFIRMED']);
 assert.ok(items.every(n=>n.paymentId===paid.payment_id));assert.equal(items.find(n=>n.eventType==='ENROLLMENT_CONFIRMED')!.enrollmentId,paid.enrollment_id);
 assert.equal(items.find(n=>n.eventType==='PAYMENT_CONFIRMED')!.enrollmentId,null);assert.equal((await feed('agent')).length,2);
 for(const who of ['second','other','foreign']){
  assert.deepEqual(await feed(who),[]);assert.equal((await api('GET','/api/notifications/'+items[0]!.id+'/history',undefined,who)).statusCode,404);
  assert.equal((await api('PUT','/api/notifications/'+items[0]!.id+'/state',{version:0,isRead:true},who)).statusCode,404);
 }
 for(const event of ['PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED']){
  const root='/api/notification-templates/'+event+'/BRANCH/'+branch+'/en',body={version:0,title:event+' {{campaign}}',body:'Current owner {{owner}} <img literal>',active:true,reason:'Approved financial wording'};
  assert.equal((await api('PUT',root,body,'agent')).statusCode,403);assert.equal((await api('PUT',root,body,'other')).statusCode,404);assert.equal((await api('PUT',root,body)).statusCode,200);
  assert.equal((await api('GET',root+'/history')).json().items.length,1);
 }
 assert.ok((await feed()).every(n=>n.title.startsWith(n.eventType)));
 const pref='/api/notification-preferences/PAYMENT_CONFIRMED';assert.equal((await api('PUT',pref,{version:0,enabled:false},'agent')).statusCode,200);
 assert.deepEqual((await feed('agent')).map(n=>n.eventType),['ENROLLMENT_CONFIRMED']);assert.equal((await feed()).length,2);
 assert.equal((await api('PUT',pref,{version:1,enabled:true},'agent')).statusCode,200);
 const event=items[0]!,reads=await Promise.all(Array.from({length:8},()=>api('PUT','/api/notifications/'+event.id+'/state',{version:0,isRead:true},'agent')));
 assert.equal(reads.filter(n=>n.statusCode===200).length,1);assert.equal(reads.filter(n=>n.statusCode===409).length,7);
 assert.equal((await api('GET','/api/notifications/'+event.id+'/history',undefined,'agent')).json().items.length,1);
 for(const type of ['PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED'])await assert.rejects(db`INSERT INTO notification_event(event_type,payment_id,enrollment_id) VALUES(${type},${paid.payment_id},${paid.enrollment_id})`,/FRESH_OPERATION_REQUIRED/);
 await assert.rejects(db`UPDATE notification_event SET created_at=clock_timestamp() WHERE id=${event.id}`,/IMMUTABLE/);
 await assert.rejects(db`DELETE FROM notification_event WHERE id=${event.id}`,/IMMUTABLE/);
 assert.equal((await api('POST','/api/leads/'+lead+'/assignment',{version:1,agentId:users.second!.id,reason:'Financial notice reassignment'})).statusCode,200);
 assert.equal((await feed('agent')).length,0);assert.equal((await feed('second')).length,2);
 assert.equal((await api('PUT','/api/notifications/'+event.id+'/state',{version:1,isRead:false},'agent')).statusCode,404);
 assert.equal((await api('GET','/api/notifications/'+event.id+'/history',undefined,'agent')).statusCode,404);
 await db`UPDATE user_session SET revoked_at=clock_timestamp() WHERE id=${users.manager!.session}`;
 assert.equal((await api('GET','/api/notifications')).statusCode,401);
});
