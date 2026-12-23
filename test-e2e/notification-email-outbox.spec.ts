import { accountChannel } from './account-menu.js';
import { visitWorkspace } from './workspace-navigation.js';
import { verifyAccountMenu } from './account-menu.js';
import {test,expect,type Page} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
test('Fresh opted-in emails expose SMTP acceptance and ambiguous outcomes with no replay and current Lead access',async({browser})=>{
 const f=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;testToken:string},headers={origin:'http://127.0.0.1:4100'},errors:string[]=[];
 const manager=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}}),agentContext=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}}),page=await manager.newPage(),agent=await agentContext.newPage();
 for(const p of [page,agent]){p.on('pageerror',e=>errors.push(e.message));p.on('console',m=>{if(m.type()==='error'&&/same key|unique.*key/i.test(m.text()))errors.push(m.text());});}
 const login=async(p:Page,name:string)=>{await p.goto('/');await p.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');await p.getByLabel('Email',{exact:true}).fill(name+'@browser.test');await p.getByLabel('Password',{exact:true}).fill(f.password);await p.getByRole('button',{name:'Sign in',exact:true}).click();await verifyAccountMenu(p);};
 const control=()=>page.request.post('/__test__/email-publications',{headers:{...headers,authorization:'Bearer '+f.testToken},data:{steps:100}});
 let branch:string|undefined;
 try{
  await login(page,'manager');await login(agent,'agent');branch=(await(await page.request.get('/api/auth/me')).json()).branchId;const owner=(await(await agent.request.get('/api/auth/me')).json()).id;
  const campaign=await page.request.post('/api/campaigns',{headers,data:{branchId:branch,name:'Queued Email <svg onload="window.queueXss=1"> '+randomUUID(),routingMethod:'MANUAL'}});expect(campaign.status()).toBe(201);const cid=(await campaign.json()).id;expect((await page.request.post('/api/campaigns/'+cid+'/activate',{headers})).status()).toBe(200);
  const create=async()=>{const r=await page.request.post('/api/leads',{headers,data:{branchId:branch,campaignId:cid,contact:{name:'Synthetic queue '+randomUUID().slice(0,8),phone:'+1555'+String(Date.now()).slice(-7)}}});expect(r.status(),await r.text()).toBe(201);return(await r.json()).id as string;};
  const historical=await create(),made=await page.request.post('/api/email/connections',{headers,data:{name:'Browser queue account',settings:{host:'queue.smtp.example.test',port:465,secure:true,username:'synthetic',fromAddress:'notices@example.test'},password:'BrowserSyntheticEmail_Queue',reason:'Synthetic queue Browser setup'}});expect(made.status()).toBe(201);const connection=(await made.json()).id;expect((await page.request.post('/api/email/connections/'+connection+'/test',{headers,data:{version:1}})).status()).toBe(200);
  await visitWorkspace(page,'Notifications');
  await page.locator('[data-email-settings-disclosure] > summary').click();
  const channel=page.locator('[data-email-channel]');await channel.getByLabel('Email channel connection',{exact:true}).selectOption(connection);await channel.getByLabel('Enable branch email channel',{exact:true}).check();await channel.getByLabel('Email channel change reason',{exact:true}).fill('Explicit new events only');await channel.getByRole('button',{name:'Save branch email channel',exact:true}).click();await expect(channel.getByLabel('Email channel change reason',{exact:true})).toHaveValue('');
  await visitWorkspace(agent,'Notifications');
  await expect(agent.locator('[data-email-settings-disclosure]')).toHaveCount(0);
  for(const p of [page,agent]){await accountChannel(p,'Email');const pref=p.locator('[data-email-preferences]');await pref.getByLabel('Email notification event',{exact:true}).selectOption('LEAD_CREATED');await pref.getByLabel('Email delivery language',{exact:true}).selectOption('fr');await pref.getByLabel('Enable this email notification',{exact:true}).check();const saved=p.waitForResponse(r=>r.url().endsWith('/preferences/LEAD_CREATED')&&r.request().method()==='PUT');await pref.getByRole('button',{name:'Save email preference',exact:true}).click();expect((await saved).status()).toBe(200);await expect(pref.getByRole('button',{name:'Save email preference',exact:true})).toBeEnabled();}
  const lead=await create();expect((await page.request.post('/api/leads/'+lead+'/assignment',{headers,data:{version:1,agentId:owner,reason:'Current queued recipient'}})).status()).toBe(200);
  await expect.poll(async()=>{const r=await control();expect(r.status()).toBe(200);expect((await r.json()).sends).toBe(0);return(await(await agent.request.get('/api/notification-email/deliveries')).json()).items.some((x:{leadId:string})=>x.leadId===lead);},{timeout:10000,intervals:[50,100,250]}).toBe(true);
  const queue=agent.locator('[data-email-outbox]');await queue.getByRole('button',{name:'Refresh email queue',exact:true}).click();await expect(queue.locator('[data-email-outbox-item]')).toHaveCount(1);await expect(queue).toContainText('Waiting to send');await expect(queue).toContainText('fr');const feed=await(await agent.request.get('/api/notification-email/deliveries')).json();expect(feed.items.some((x:{leadId:string})=>x.leadId===historical)).toBe(false);expect(feed.items[0].leadId).toBe(lead);
  await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');await expect(queue).toContainText('En attente d’envoi');await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');await agent.setViewportSize({width:390,height:844});await expect(queue).toContainText('بانتظار الإرسال');expect(await agent.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await queue.screenshot({path:'.local/e2e/notification-email-outbox-ar.png'});
  const dispatch=()=>page.request.post('/__test__/email-dispatch',{headers:{...headers,authorization:'Bearer '+f.testToken},data:{}});
  const result=await dispatch();expect(result.status()).toBe(200);expect((await result.json()).sends).toBe(2);
  const replay=await dispatch();expect(replay.status()).toBe(200);expect((await replay.json()).sends).toBe(0);
  await queue.getByRole('button',{name:'تحديث قائمة البريد',exact:true}).click();
  await expect(queue).toContainText('نتيجة الإرسال غير معروفة');
  await expect(queue.getByRole('button',{name:'إعادة التجهيز',exact:true})).toHaveCount(0);
  await queue.getByText('آخر تغيّرات الحالة',{exact:true}).click();await expect(queue).toContainText('قيد الإرسال');
  await visitWorkspace(page,'Notifications');await page.locator('[data-email-settings-disclosure] > summary').click();
  const managerQueue=page.locator('[data-email-outbox]');
  await managerQueue.getByRole('button',{name:'Refresh email queue',exact:true}).click();
  await expect(managerQueue).toContainText('Accepted by mail provider');
  await agent.route('**/api/notification-email/deliveries',r=>r.fulfill({status:403,contentType:'application/json',body:JSON.stringify({error:'EMAIL_NOTIFICATION_ACCESS_REVOKED'})}));await queue.getByRole('button',{name:'تحديث قائمة البريد',exact:true}).click();await expect(queue.getByRole('alert')).toBeVisible();await expect(queue.locator('[data-email-outbox-detail]')).toHaveCount(0);await agent.unroute('**/api/notification-email/deliveries');
  expect((await page.request.post('/api/leads/'+lead+'/assignment',{headers,data:{version:2,agentId:null,reason:'Remove current email recipient access'}})).status()).toBe(200);await queue.getByRole('button',{name:'تحديث قائمة البريد',exact:true}).click();await expect(queue.locator('[data-email-outbox-item]')).toHaveCount(0);expect((await(await agent.request.get('/api/notification-email/deliveries')).json()).items).toEqual([]);expect(await agent.evaluate(()=>Boolean((window as unknown as Record<string,unknown>).queueXss))).toBe(false);expect(errors).toEqual([]);
 }finally{
  if(branch){const r=await page.request.get('/api/notification-email/branches/'+branch);if(r.ok()){const b=await r.json();expect((await page.request.put('/api/notification-email/branches/'+branch,{headers,data:{version:b.version,enabled:false,connectionId:b.connectionId,reason:'End synthetic queue Browser activation'}})).status()).toBe(200);}}
  for(const p of [page,agent]){const r=await p.request.get('/api/notification-email/preferences');if(r.ok()){const pref=(await r.json()).items.find((x:{eventType:string})=>x.eventType==='LEAD_CREATED');if(pref)expect((await p.request.put('/api/notification-email/preferences/LEAD_CREATED',{headers,data:{version:pref.version,enabled:false,language:pref.language}})).status()).toBe(200);}}
  await manager.close();await agentContext.close();
 }
});
