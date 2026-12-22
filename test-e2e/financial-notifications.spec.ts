import { visitWorkspace } from './workspace-navigation.js';
import { verifyAccountMenu,notificationPreferences } from './account-menu.js';
import {test,expect,type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
test('Trusted payment and separate enrollment reach the current Lead owner inbox with independent preferences, wording, history and localized safe UI',async({browser})=>{
 const fixture=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;testToken:string},headers={origin:'http://127.0.0.1:4100'},errors:string[]=[];
 const mc=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}}),ac=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}}),manager=await mc.newPage(),agent=await ac.newPage();
 async function login(p:Page,user:string){await p.goto('/');await p.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');await p.getByLabel('Email',{exact:true}).fill(user+'@browser.test');await p.getByLabel('Password',{exact:true}).fill(fixture.password);await p.getByRole('button',{name:'Sign in',exact:true}).click();await verifyAccountMenu(p);}
 for(const p of [manager,agent]){p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error'&&/same key|unique.*key/i.test(m.text()))errors.push(m.text());});}
 try{
  await login(manager,'manager');await login(agent,'agent');const me=await(await manager.request.get('/api/auth/me')).json(),owner=await(await agent.request.get('/api/auth/me')).json();
  const c=await manager.request.post('/api/campaigns',{headers,data:{branchId:me.branchId,name:'Financial notice campaign',routingMethod:'MANUAL'}});expect(c.status()).toBe(201);const campaign=(await c.json()).id;expect((await manager.request.post('/api/campaigns/'+campaign+'/activate',{headers})).status()).toBe(200);
  await visitWorkspace(manager,'Automations');
  const automations=manager.locator('[data-automation-workspace]'),automationEditor=automations.locator('[data-automation-editor]');
  async function financialRule(name:string,trigger:string,action:string,paymentCondition='ANY',enrollmentCondition='ANY'){
   await automations.getByRole('button',{name:'New automation',exact:true}).first().click();
   await automationEditor.getByLabel('Rule name',{exact:true}).fill(name);
   await automationEditor.getByLabel('Campaign scope',{exact:true}).selectOption(campaign);
   await automationEditor.getByLabel('Trigger',{exact:true}).selectOption(trigger);
   await automationEditor.getByLabel('Action',{exact:true}).selectOption(action);
   await automationEditor.getByLabel('Payment condition',{exact:true}).selectOption(paymentCondition);
   await automationEditor.getByLabel('Enrollment condition',{exact:true}).selectOption(enrollmentCondition);
   if(action==='CREATE_FOLLOW_UP')await automationEditor.getByLabel('Minutes after source event',{exact:true}).fill('0');
   await automationEditor.getByLabel('Task note or internal notification text',{exact:true}).fill(name);
   await automationEditor.getByLabel('Enable this rule',{exact:true}).check();
   await automationEditor.getByLabel('Approval reason',{exact:true}).fill('Approve synthetic financial automation');
   await automationEditor.getByRole('button',{name:'Approve and save automation',exact:true}).click();
   await expect(automationEditor).toHaveCount(0);
  }
  await financialRule('Browser confirmed payment rule','PAYMENT_CONFIRMED','SEND_IN_APP_NOTIFICATION','TEST_CONFIRMED','LIVE_UNCONFIRMED');
  await financialRule('Browser confirmed enrollment rule','ENROLLMENT_CONFIRMED','CREATE_FOLLOW_UP','ANY','TEST_CONFIRMED');
  await financialRule('Browser live payment condition','PAYMENT_CONFIRMED','SEND_IN_APP_NOTIFICATION','LIVE_CONFIRMED');
  await financialRule('Browser due follow-up rule','FOLLOW_UP_DUE','CREATE_FOLLOW_UP');
  const created=await manager.request.post('/api/leads',{headers,data:{branchId:me.branchId,campaignId:campaign,contact:{name:'Synthetic financial notice',phone:'+15553337920'}}});expect(created.status()).toBe(201);const lead=(await created.json()).id;
  expect((await manager.request.post('/api/leads/'+lead+'/assignment',{headers,data:{version:1,agentId:owner.id,reason:'Financial notification journey'}})).status()).toBe(200);
  const account=await manager.request.post('/api/payments/bank-accounts',{headers,data:{name:'Synthetic notice bank',branchId:me.branchId,mode:'TEST',beneficiary:'Synthetic company',accountIdentifier:'BROWSER-NOTICE-ONLY',bankName:'Synthetic bank',instructions:'Use exact reference',currencies:['EUR'],active:true,reason:'Synthetic isolated notification test'}});expect(account.status()).toBe(201);const accountId=(await account.json()).id;
  const method=await manager.request.post('/api/payments/methods',{headers,data:{name:'Notice transfer',branchId:me.branchId,connectionId:accountId,currencies:['EUR'],active:true,agents:{mode:'ALL',ids:[]},campaigns:{mode:'SELECTED',ids:[campaign]},reason:'Enable synthetic transfer path'}});expect(method.status()).toBe(201);const methodId=(await method.json()).id;
  const request=await agent.request.post('/api/leads/'+lead+'/bank-transfers',{headers,data:{requestId:randomUUID(),methodId,methodVersion:1,amount:'19.00',currency:'EUR'}});expect(request.status()).toBe(201);const transfer=await request.json();
  const events=async()=>(await(await agent.request.get('/api/notifications?language=en&limit=50')).json()).items.filter((n:any)=>n.leadId===lead&&['PAYMENT_CONFIRMED','ENROLLMENT_CONFIRMED'].includes(n.eventType));
  expect(await events()).toEqual([]);const proof={transactionId:'BROWSER-NOTICE-'+randomUUID(),accountIdentifier:transfer.account_identifier,reference:transfer.reference,amount:transfer.amount,currency:transfer.currency,settledAt:new Date(Date.parse(transfer.created_at)+1).toISOString(),reason:'Reviewed synthetic independent bank record',bankVerified:true};
  expect((await agent.request.post('/api/leads/'+lead+'/bank-transfers/'+transfer.id+'/confirm',{headers,data:proof})).status()).toBe(403);expect(await events()).toEqual([]);
  const approved=await manager.request.post('/api/leads/'+lead+'/bank-transfers/'+transfer.id+'/confirm',{headers,data:proof});expect(approved.status()).toBe(200);const paid=await approved.json();expect((await manager.request.post('/api/leads/'+lead+'/bank-transfers/'+transfer.id+'/confirm',{headers,data:proof})).status()).toBe(200);
  const recorded=await events();expect(recorded.length).toBe(2);const payment=recorded.find((n:any)=>n.eventType==='PAYMENT_CONFIRMED'),enrollment=recorded.find((n:any)=>n.eventType==='ENROLLMENT_CONFIRMED');expect(payment.paymentId).toBe(paid.payment_id);expect(payment.enrollmentId).toBeNull();expect(enrollment.enrollmentId).toBe(paid.enrollment_id);
  const control={...headers,authorization:'Bearer '+fixture.testToken};
  async function runAutomation(){
   for(const phase of ['MATCH','EXECUTE']){
    const run=await manager.request.post('/__test__/automation',{headers:control,data:{phase}});
    expect(run.status(),await run.text()).toBe(200);
   }
  }
  await runAutomation();
  const executions=(await(await manager.request.get('/api/automation/executions?limit=50')).json()).items as {id:string;lead_id:string;state:string}[];
  const applied=executions.filter(item=>item.lead_id===lead&&item.state==='SUCCEEDED');
  expect(applied).toHaveLength(2);
  await automations.getByRole('button',{name:'Refresh processing',exact:true}).click();
  for(const item of applied)await expect(automations.locator(`[data-automation-processing-id="${item.id}"]`)).toContainText('Action applied');
  await expect(automations.locator('[data-automation-processing-id]').filter({hasText:'Browser live payment condition'})).toContainText('Conditions do not match');
  const followups=await agent.request.get('/api/leads/'+lead+'/followups');
  expect((await followups.json()).items.filter((item:{kind:string})=>item.kind==='AUTOMATION')).toHaveLength(1);
  for(let cycle=0;cycle<2;cycle++){
   expect((await manager.request.post('/__test__/follow-up-notifications',{headers:control,data:{process:true}})).status()).toBe(200);
   await runAutomation();
  }
  await automations.getByRole('button',{name:'Refresh processing',exact:true}).click();
  await expect(automations.locator('[data-automation-processing]')).toContainText('Rule already ran in this chain');
  const finishedFollowups=await agent.request.get('/api/leads/'+lead+'/followups');
  expect((await finishedFollowups.json()).items.filter((item:{kind:string})=>item.kind==='AUTOMATION')).toHaveLength(2);
  await visitWorkspace(agent,'Notifications');const center=agent.locator('[data-notification-center]'),pc=center.locator('[data-notification="'+payment.id+'"]'),ec=center.locator('[data-notification="'+enrollment.id+'"]');await center.getByRole('button',{name:'Refresh notifications',exact:true}).click();
  await expect(pc).toContainText('Payment confirmed');await expect(ec).toContainText('Enrollment confirmed');await expect(pc).toContainText('Recorded operational event');
  await pc.getByRole('button',{name:'Mark read',exact:true}).click();
  await expect(pc.getByRole('button',{name:'Mark unread',exact:true})).toBeVisible();
  await expect(pc.getByRole('button',{name:'Read status history',exact:true})).toHaveCount(0);
  const history=await agent.request.get('/api/notifications/'+payment.id+'/history');
  expect(history.status()).toBe(200);
  expect((await history.json()).items[0]).toMatchObject({version:1,is_read:true});
  await notificationPreferences(agent);
  const pref=agent.locator('[data-financial-notification-preferences]');await pref.getByLabel('Enable this In-App notification',{exact:true}).uncheck();
  await Promise.all([agent.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/notification-preferences/PAYMENT_CONFIRMED')&&r.ok()),pref.getByRole('button',{name:'Save financial notification preference',exact:true}).click()]);
  await visitWorkspace(agent,'Notifications');await expect(ec).toBeVisible();
  await expect(pc).toHaveCount(0);await expect(ec).toBeVisible();
  await notificationPreferences(agent);await pref.getByLabel('Enable this In-App notification',{exact:true}).check();
  await Promise.all([agent.waitForResponse(r=>r.request().method()==='PUT'&&r.url().endsWith('/notification-preferences/PAYMENT_CONFIRMED')&&r.ok()),pref.getByRole('button',{name:'Save financial notification preference',exact:true}).click()]);
  await visitWorkspace(agent,'Notifications');await expect(ec).toBeVisible();
  await expect(pc).toBeVisible();
  await visitWorkspace(manager,'Notifications');const editor=manager.locator('[data-notification-templates]');await editor.getByLabel('Notification event',{exact:true}).selectOption('PAYMENT_CONFIRMED');await editor.getByRole('button',{name:'Load wording',exact:true}).click();await editor.getByLabel('Use this wording',{exact:true}).check();await editor.getByLabel('Notification title',{exact:true}).fill('Trusted payment {{campaign}}');await editor.getByLabel('Notification body',{exact:true}).fill('Current owner {{owner}} <img src=x onerror="window.financialXss=1">');await editor.getByLabel('Wording change reason',{exact:true}).fill('Approve financial notice wording');await editor.getByRole('button',{name:'Save notification wording',exact:true}).click();await expect(editor.getByLabel('Wording change reason',{exact:true})).toHaveValue('');
  await editor.getByRole('button',{name:'Wording history',exact:true}).click();await expect(editor).toContainText('Approve financial notice wording');await center.getByRole('button',{name:'Refresh notifications',exact:true}).click();await expect(pc).toContainText('Trusted payment Financial notice campaign');await expect(pc).toContainText('<img');await expect(pc.locator('img')).toHaveCount(0);await expect(ec).toContainText('Enrollment confirmed');
  await notificationPreferences(agent);await pref.getByLabel('Financial notification preference event',{exact:true}).selectOption('ENROLLMENT_CONFIRMED');await expect(pref.getByLabel('Enable this In-App notification',{exact:true})).toBeChecked();
  await visitWorkspace(agent,'Notifications');await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');await expect(pc).toContainText('Paiement confirmé');await expect(ec).toContainText('Inscription confirmée');await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');await agent.setViewportSize({width:390,height:844});await expect(pc).toContainText('تأكيد دفع');await expect(ec).toContainText('تأكيد تسجيل');await center.screenshot({path:'.local/e2e/financial-notifications-ar.png'});expect(await agent.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  expect((await manager.request.post('/api/leads/'+lead+'/assignment',{headers,data:{version:2,agentId:null,reason:'Revoke current financial notice access'}})).status()).toBe(200);await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');await center.getByRole('button',{name:'Refresh notifications',exact:true}).click();await expect(pc).toHaveCount(0);await expect(ec).toHaveCount(0);
  expect((await agent.request.get('/api/notifications/'+payment.id+'/history')).status()).toBe(404);expect((await agent.request.put('/api/notifications/'+payment.id+'/state',{headers,data:{version:1,isRead:false}})).status()).toBe(404);
  await notificationPreferences(agent);await pref.getByLabel('Financial notification preference event',{exact:true}).selectOption('ENROLLMENT_CONFIRMED');await expect(pref.getByLabel('Enable this In-App notification',{exact:true})).toBeChecked();
  await agent.route('**/api/notification-preferences/ENROLLMENT_CONFIRMED',r=>r.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:'NOTIFICATION_ACCESS_REVOKED'})}));await pref.getByRole('button',{name:'Reload financial notification preference',exact:true}).click();await expect(pref.getByRole('alert')).toBeVisible();await expect(pref.getByLabel('Enable this In-App notification',{exact:true})).toHaveCount(0);
  expect(errors).toEqual([]);expect(await agent.evaluate(()=>Boolean((window as unknown as {financialXss?:unknown}).financialXss))).toBe(false);
 }finally{await mc.close();await ac.close();}
});
