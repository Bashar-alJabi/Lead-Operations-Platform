import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac,randomBytes,randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { dispatchIssue } from '../src/payments/dispatch-worker.js';
import { stripePaymentEvents } from '../src/payments/providers.js';
import { sha256 } from '../src/security.js';

const url=process.env.TEST_DATABASE_URL;
if(!url || new URL(url).pathname!=='/lead_operations_test')throw new Error('Isolated TEST_DATABASE_URL required');

test('Campaign activation and issued payments use the latest Stripe currencies, including during a concurrent provider refresh',async t=>{
  process.env.APP_ORIGIN='http://127.0.0.1:5173';
  process.env.CREDENTIAL_ENCRYPTION_KEY=randomBytes(32).toString('hex');
  const db=createDatabase(url);
  let offered=['USD','EUR'];
  let beforeInspectionReturns=async()=>{};
  const app=await buildApp(db,{ logger:false,globalRateLimitMax:10000,paymentConnectionAdapters:{ STRIPE:{
    verify:async config=>({ mode:config.mode }),
    inspect:async config=>{
      await beforeInspectionReturns();
      return { mode:config.mode,options:{ accountRef:'acct_CurrencyChangeSynthetic',country:'US',defaultCurrency:offered[0]!,
        currencies:offered,paymentMethods:['card'],chargesEnabled:true,cardPayments:'ACTIVE' } };
    },
    inspectWebhook:async(config,_credentials,id)=>({
      mode:config.mode,endpointId:id,enabled:true,enabledEvents:[...stripePaymentEvents],
      url:(await db`SELECT callback_url FROM payment_webhook WHERE external_endpoint_id=${id}`)[0]!.callback_url,
    }),
  } } });
  t.after(async()=>{ await app.close();await db.end(); });
  const [org]=await db`INSERT INTO organization(name) VALUES('Synthetic currency refresh') RETURNING id`;
  const [branch]=await db`INSERT INTO branch(organization_id,name) VALUES(${org!.id},'Payment readiness branch') RETURNING id`;
  const [manager]=await db`INSERT INTO user_account(organization_id,branch_id,name,role,email,password_hash)
    VALUES(${org!.id},${branch!.id},'Synthetic Manager','MANAGER',${randomUUID()+'@currency.test'},'synthetic') RETURNING id`;
  const token=randomBytes(32).toString('hex');
  await db`INSERT INTO user_session(user_id,token_hash,expires_at) VALUES(${manager!.id},${sha256(token)},now()+interval '1 hour')`;
  const headers={ origin:process.env.APP_ORIGIN,cookie:'lop_session='+token };
  const api=async(method:'GET'|'POST'|'PATCH'|'PUT',path:string,status:number,body?:object)=>{
    const response=await app.inject({ method,url:path,payload:body,headers });
    assert.equal(response.statusCode,status,path+' '+response.body);
    return response.json();
  };

  const connection=await api('POST','/api/payments/connections',201,{ name:'Stripe options',provider:'STRIPE',
    config:{ mode:'TEST' },credentials:{ apiKey:'rk_test_'+'OnlySyntheticNoNetwork'.repeat(3) } });
  const paymentPath='/api/payments/connections/'+connection.id;
  const refresh=()=>api('POST',paymentPath+'/test',200,{ version:1,inspectOptions:true });
  await refresh();
  const hook=await api('POST',paymentPath+'/webhooks',201,{ connectionVersion:1,reason:'Synthetic trusted callbacks' });
  const hookPath=paymentPath+'/webhooks/'+hook.id,secret='whsec_'+'SyntheticCurrencyOnly'.repeat(3);
  await api('POST',hookPath+'/configure',200,{ version:1,endpointId:'we_Currency'+randomBytes(8).toString('hex'),signingSecret:secret,reason:'Synthetic callback setup' });
  await api('POST',hookPath+'/test',200,{ version:2,connectionVersion:1 });
  const now=Math.floor(Date.now()/1000);
  const payload=JSON.stringify({ id:'evt_'+randomUUID().replaceAll('-',''),object:'event',livemode:false,type:'checkout.session.expired',created:now,
    data:{ object:{ id:'cs_test_CurrencyProbe123',object:'checkout.session' } } });
  const signature=createHmac('sha256',secret).update(now+'.'+payload).digest('hex');
  const receipt=await app.inject({ method:'POST',url:new URL(hook.callback_url).pathname,payload,
    headers:{ 'content-type':'application/json','stripe-signature':'t='+now+',v1='+signature } });
  assert.equal(receipt.statusCode,200,receipt.body);

  const campaign=await api('POST','/api/campaigns',201,{ branchId:branch!.id,name:'Payment required',routingMethod:'MANUAL' });
  const path='/api/campaigns/'+campaign.id;
  await api('PATCH',path,200,{ version:1,name:'Payment required',sourceKind:'MANUAL',routingMethod:'MANUAL',
    messagingEnabled:false,aiEnabled:false,paymentWorkflow:'TEST' });
  const methodInput={ name:'USD only',branchId:branch!.id,connectionId:connection.id,currencies:['USD'],
    active:true,agents:{ mode:'ALL',ids:[] },campaigns:{ mode:'SELECTED',ids:[campaign.id] },reason:'Synthetic scope' };
  const usd=await api('POST','/api/payments/methods',201,methodInput);
  const ready=()=>api('GET',path+'/readiness',200);
  const expected=['TEST_PAYMENT_METHOD_NOT_READY','PAYMENT_CURRENCY_NOT_OFFERED'];
  assert.equal((await ready()).ready,true);

  const inspectStarted=Promise.withResolvers<void>();
  const finishInspection=Promise.withResolvers<void>();
  beforeInspectionReturns=()=>{ inspectStarted.resolve();return finishInspection.promise; };
  offered=['EUR'];
  const refreshing=refresh();
  // Wait for the probe claim to commit before holding the Connection through the two competing operations.
  await Promise.race([inspectStarted.promise,refreshing.then(()=>assert.fail('The refresh did not wait for inspection'))]);
  const locked=Promise.withResolvers<number>(),unlock=Promise.withResolvers<void>();
  const lock=db.begin(async tx=>{
    await tx`SELECT id FROM integration_connection WHERE id=${connection.id} FOR UPDATE`;
    locked.resolve((await tx`SELECT pg_backend_pid() AS pid`)[0]!.pid);
    await unlock.promise;
  });
  const pid=await Promise.race([locked.promise,lock.then(()=>assert.fail('The test did not hold the connection'))]);
  let activating:ReturnType<typeof api>|undefined;
  const waitForLock=async(query:string)=>{
    for(let i=0;i<200;i++){
      const [row]=await db`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid()
        AND wait_event_type='Lock' AND query LIKE ${query} AND cardinality(pg_blocking_pids(pg_stat_activity.pid))>0) AS waiting`;
      if(row!.waiting)return;
      await delay(15);
    }
    assert.fail('Expected a blocked PostgreSQL operation for '+query);
  };
  try {
    assert.equal((await db`SELECT pid FROM pg_stat_activity WHERE pid=${pid}`).length,1);
    finishInspection.resolve();
    await waitForLock('%SELECT * FROM integration_connection WHERE id=%FOR UPDATE%');
    activating=api('POST',path+'/activate',409);
    await waitForLock('%ORDER BY c.id FOR UPDATE OF c%');
  } finally {
    unlock.resolve();
    await lock;
    await Promise.all([refreshing,activating]);
  }
  assert.equal((await activating)!.error,'CAMPAIGN_NOT_READY');
  const blocked=await ready();
  assert.equal(blocked.status,'DRAFT');assert.equal(blocked.ready,false);assert.deepEqual(blocked.issues,expected);
  assert.deepEqual((await api('GET',paymentPath,200)).capabilities.paymentOptions.currencies,['EUR']);
  assert.equal((await db`SELECT count(*)::int AS n FROM audit_log WHERE action='CAMPAIGN_ACTIVATED' AND target_id=${campaign.id}`)[0]!.n,0);

  offered=['USD','EUR'];await refresh();
  assert.equal((await api('POST',path+'/activate',200)).status,'ACTIVE');
  const lead=await api('POST','/api/leads',201,{ branchId:branch!.id,campaignId:campaign.id,
    contact:{ name:'Synthetic contact',email:randomUUID()+'@currency.test' } });
  const leadPath='/api/leads/'+lead.id;
  const request=(methodId:string,currency:string,status:number)=>api('POST',leadPath+'/payment-link-requests',status,{
    requestId:randomUUID(),methodId,methodVersion:1,amount:'12.50',currency,
  });
  offered=['EUR'];await refresh();
  assert.deepEqual((await ready()).issues,expected);
  assert.equal((await request(usd.id,'USD',400)).error,'PAYMENT_CURRENCY_NOT_OFFERED');
  assert.equal((await db`SELECT count(*)::int AS n FROM payment_link_intent WHERE lead_id=${lead.id}`)[0]!.n,0);

  offered=['USD','EUR'];await refresh();
  const mixed=await api('POST','/api/payments/methods',201,{ ...methodInput,name:'USD and EUR',currencies:['USD','EUR'] });
  offered=['EUR'];await refresh();
  assert.deepEqual((await ready()).issues,[]);
  const options=(await api('GET',leadPath+'/payment-link-options',200)).items;
  assert.deepEqual(options.find((m:{id:string})=>m.id===usd.id).issues,['PAYMENT_CURRENCY_NOT_OFFERED']);
  assert.deepEqual(options.find((m:{id:string})=>m.id===mixed.id).currencies,['EUR']);
  assert.equal(options.find((m:{id:string})=>m.id===mixed.id).preparationAvailable,true);
  assert.equal((await request(mixed.id,'USD',400)).error,'PAYMENT_CURRENCY_NOT_OFFERED');
  const queued=await request(mixed.id,'EUR',201);
  const [intent]=await db`SELECT * FROM payment_link_intent WHERE id=${queued.id}`;
  assert.equal(await db.begin(tx=>dispatchIssue(tx,intent!)),null);

  offered=['GBP'];await refresh();
  const current=await ready();
  assert.equal(current.status,'ACTIVE');assert.equal(current.ready,false);assert.deepEqual(current.issues,expected);
  assert.equal((await request(mixed.id,'EUR',400)).error,'PAYMENT_CURRENCY_NOT_OFFERED');
  assert.equal(await db.begin(tx=>dispatchIssue(tx,intent!)),'PAYMENT_CONNECTION_CHANGED');

  offered=['BHD'];await refresh();
  const unsupported=await api('POST','/api/payments/methods',201,{ ...methodInput,name:'Unsupported amount profile',currencies:['BHD'] });
  assert.deepEqual((await ready()).issues,[...expected,'PAYMENT_CURRENCY_PROFILE_UNSUPPORTED']);
  assert.equal((await request(unsupported.id,'BHD',400)).error,'PAYMENT_CURRENCY_PROFILE_UNSUPPORTED');
  assert.equal((await db`SELECT count(*)::int AS n FROM payment_link_intent WHERE lead_id=${lead.id}`)[0]!.n,1);
});
