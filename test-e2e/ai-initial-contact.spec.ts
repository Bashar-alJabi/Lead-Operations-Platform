import { showConversationHistory } from './fixture-lead.js';
import { visitWorkspace } from './workspace-navigation.js';
import {test,expect} from '@playwright/test';
import {configureInitialContact} from './initial-contact-fixture.js';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { login } from './returning-conversation-fixture.js';
import { campaignRow } from './campaign-table.js';
import { said } from './wording.js';

test('Scoped approval admits initial delivery independently and revocation blocks a queued send',async({page,browser})=>{
 const name='Managed Browser initial permission';
 const {fixtureHeaders,create}=await configureInitialContact(page,{campaignName:name,templateName:'managed_initial_test',
  phone:'+15556667954',customerName:'Browser managed initial customer',followupEnabled:false});
 const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
 const adminContext=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
 try{
  const admin=await adminContext.newPage();
  await login(admin,'admin@browser.test',password);
  await visitWorkspace(admin,'Campaigns');
  await (await campaignRow(admin,name)).getByRole('button',{name:'Details',exact:true}).click();
  const panel=admin.locator('[data-campaign-ai-runtime]');
  const origin=async(id:string)=> (await (await page.request.get('/api/leads/'+id+'/intake-origin')).json()).origin.initialAI;
  const launch=async(id:string,state:'APPLIED'|'BLOCKED')=> {
   await expect.poll(async()=>{
    const response=await page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders,data:{managed:true}});
    expect(response.status(),await response.text()).toBe(200);
    return (await origin(id)).runtime?.actionState;
   }).toBe(state);
  };
  const send=async(id:string,state:'SENT'|'FAILED')=>{
   await expect.poll(async()=>{
    const response=await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{managed:true,dispatch:true}});
    expect(response.status(),await response.text()).toBe(200);
    return (await origin(id)).runtime?.deliveryState;
   }).toBe(state);
  };
  const denied=await create();await launch(denied,'BLOCKED');
  expect((await origin(denied)).runtime.errorCode).toBe('AI_LIVE_DATA_TRANSFER_DISABLED');
  await panel.getByLabel('AI runtime approvals',{exact:true}).selectOption('CUSTOMER_DISPATCH');
  const future=new Date(Date.now()+8*3600000);
  const local=new Date(future.getTime()-future.getTimezoneOffset()*60000).toISOString().slice(0,16);
  await panel.getByLabel('Approval expires',{exact:true}).fill(local);
  await panel.getByLabel('Decision reason',{exact:true}).fill('Approve synthetic first-message delivery');
  await panel.getByRole('button',{name:'Approve delivery',exact:true}).click();
  await expect(panel).toContainText('Customer message delivery · Approval current');
  await expect(panel).toContainText('Customer conversation inference · Approval inactive');
  const first=await create();await launch(first,'APPLIED');await send(first,'SENT');
  expect((await origin(first)).runtime.deliveryState).toBe('SENT');
  const pending=await create();await launch(pending,'APPLIED');
  await panel.getByLabel('Decision reason',{exact:true}).fill('Withdraw synthetic approval before dispatch');
  await panel.getByRole('button',{name:'Revoke approval',exact:true}).click();
  await expect(panel).toContainText('Customer message delivery · Approval inactive');
  await send(pending,'FAILED');
  const result=await origin(pending);
  expect(result.runtime.deliveryState).toBe('FAILED');
  expect(result.runtime.errorCode).toBe('AI_RUNTIME_APPROVAL_REVOKED');
 }finally{await adminContext.close();}
});

test('First AI contact uses managed approved template UI, fresh real intake, trusted consent and durable mocked delivery with localized history',async({page})=>{
 const {cid,headers,fixtureHeaders,create,old,errors}=await configureInitialContact(page,{campaignName:'Browser first contact flow',
  templateName:'browser_initial_flow',phone:'+15556667901',customerName:'Browser actual initial customer',followupEnabled:true});
 const lead=await create();expect((await page.request.post('/__test__/ai-initial-process')).status()).toBe(403);expect((await page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders})).status()).toBe(200);
 const freshOrigin=(await(await page.request.get('/api/leads/'+lead+'/intake-origin')).json()).origin.initialAI;
 expect(freshOrigin.state).toBe('ADMITTED');expect(freshOrigin.runtime.deliveryState).toBe('QUEUED');
 expect((await(await page.request.get('/api/leads/'+old+'/intake-origin')).json()).origin.initialAI).toBeNull();
 // The earlier consent Lead shares this Contact/name. Wait for the exact newly created
 // Lead rather than selecting a cached row while the list refresh is still pending.
 await page.getByRole('button',{name:'Leads',exact:true}).click();await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();await page.locator('[data-lead-row="'+lead+'"]').getByRole('button',{name:'Details',exact:true}).click();
 const panel=page.locator('[data-lead-intake-origin]');await panel.getByRole('button',{name:'Review intake origin',exact:true}).click();await expect(panel.locator('[data-initial-ai-runtime]')).toContainText(said('QUEUED'));
 expect((await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}})).status()).toBe(200);await panel.getByRole('button',{name:'Review intake origin',exact:true}).click();await expect(panel.locator('[data-initial-ai-runtime]')).toContainText(said('SENT'));
 const dto=(await(await page.request.get('/api/leads/'+lead+'/intake-origin')).json()).origin.initialAI;expect(dto.runtime.deliveryState).toBe('SENT');expect(dto.liveTransferEnabled).toBe(false);
 await page.getByRole('tab',{name:'Follow-ups',exact:true}).click();
 const scheduled=page.locator('[data-ai-followup-schedule]');
 await scheduled.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(scheduled.getByRole('listitem')).toContainText('Scheduled');
 expect((await page.request.post('/__test__/ai-followup-process')).status()).toBe(403);
 await expect.poll(async()=>{
  const action=await page.request.post('/__test__/ai-followup-process',{headers:fixtureHeaders});
  return action.ok() && (await action.json()).queued;
 }).toBe(true);
 await scheduled.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(scheduled.getByRole('listitem')).toContainText('Queued to send');
 const takeover=await page.request.post(`/api/conversations/${dto.runtime.conversationId}/takeover`,{headers,data:{version:1,reason:'Manager stops the scheduled follow-up'}});
 expect(takeover.ok(),await takeover.text()).toBeTruthy();
 expect((await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}})).status()).toBe(200);
 await scheduled.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(scheduled.getByRole('listitem')).toContainText('Conversation control changed');
 const completedLead=await create();
 expect((await page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders})).ok()).toBeTruthy();
 expect((await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}})).ok()).toBeTruthy();
 await expect.poll(async()=>{
  const action=await page.request.post('/__test__/ai-followup-process',{headers:fixtureHeaders});
  return action.ok() && (await action.json()).queued;
 }).toBe(true);
 expect((await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}})).ok()).toBeTruthy();
 const final=await page.request.post('/__test__/ai-followup-process',{headers:fixtureHeaders});
 expect(final.ok(),await final.text()).toBeTruthy();expect((await final.json()).finalized).toBe(true);
 await page.getByRole('button',{name:'Leads',exact:true}).click();await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
 await page.locator('[data-lead-row="'+completedLead+'"]').getByRole('button',{name:'Details',exact:true}).click();
 await page.getByRole('tab',{name:'Follow-ups',exact:true}).click();
 await scheduled.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(scheduled.getByRole('listitem')).toContainText('Follow-up cycle completed');
 await page.getByRole('tab',{name:'Overview',exact:true}).click();
 await panel.getByRole('button',{name:'Review intake origin',exact:true}).click();
 const delayedLead=await create();
 expect((await page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders})).ok()).toBeTruthy();
 expect((await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}})).ok()).toBeTruthy();
 const policyPath='/api/messaging/campaigns/'+cid+'/policy',policy=(await (await page.request.get(policyPath)).json());
 expect((await page.request.put(policyPath,{headers,data:{version:policy.version,sendingWindow:null,maxAttempts:null,minIntervalSeconds:20}})).ok()).toBeTruthy();
 await expect.poll(async()=>{
  const action=await page.request.post('/__test__/ai-followup-process',{headers:fixtureHeaders});
  return action.ok() && (await action.json()).queued;
 }).toBe(true);
 await page.getByRole('button',{name:'Leads',exact:true}).click();await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
 await page.locator('[data-lead-row="'+delayedLead+'"]').getByRole('button',{name:'Details',exact:true}).click();
 await page.getByRole('tab',{name:'Follow-ups',exact:true}).click();
 await scheduled.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(scheduled.getByRole('listitem')).toContainText('Next policy check');
 await expect(scheduled.getByRole('listitem')).toContainText('Waiting for the minimum sending interval');
 await page.getByRole('tab',{name:'Overview',exact:true}).click();
 await panel.getByRole('button',{name:'Review intake origin',exact:true}).click();
 await page.getByRole('combobox',{name:'Language'}).selectOption('fr');await expect(panel).toContainText('La mise en file ne prouve pas');await page.getByRole('combobox',{name:'Language'}).selectOption('ar');await page.setViewportSize({width:390,height:844});await expect(panel).toContainText('الإدراج في قائمة الإرسال');await panel.screenshot({path:'.local/e2e/ai-initial-contact-ar.png'});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
 // Complete the real dispatch after its policy delay. A later scenario must not consume this send.
 await expect.poll(async()=>{
  const dispatch=await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}});
  expect(dispatch.ok()).toBeTruthy();
  return (await dispatch.json()).processed;
 },{timeout:30_000,intervals:[250,500,1000]}).toBe(true);
 const completed=await page.request.post('/__test__/ai-followup-process',{headers:fixtureHeaders});
 expect(completed.ok(),await completed.text()).toBeTruthy();
 expect((await completed.json()).finalized).toBe(true);
 await page.getByRole('combobox',{name:'Language'}).selectOption('en');
 await page.getByRole('tab',{name:'Follow-ups',exact:true}).click();
 await scheduled.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(scheduled.getByRole('listitem')).toContainText('Follow-up cycle completed');
 expect(errors).toEqual([]);
});

test('An approved Automation starts AI follow-up from a delivery receipt and staff takeover cancels the queued send',async({page})=>{
 const {cid,headers,fixtureHeaders,create,errors}=await configureInitialContact(page,{campaignName:'Browser automation AI follow-up',
  templateName:'browser_automation_ai_followup',phone:'+15556667947',customerName:'Browser automation follow-up customer',followupEnabled:false});
 await visitWorkspace(page,'Automations');
 const workspace=page.locator('[data-automation-workspace]'),editor=workspace.locator('[data-automation-editor]');
 await workspace.getByRole('button',{name:'New automation',exact:true}).first().click();
 await editor.getByLabel('Rule name',{exact:true}).fill('Approved AI follow-up rule');
 await editor.getByLabel('Campaign scope',{exact:true}).selectOption(cid);
 await editor.getByLabel('Trigger',{exact:true}).selectOption('LEAD_CREATED');
 await editor.getByLabel('Owner condition',{exact:true}).selectOption('ANY');
 await editor.getByLabel('Action',{exact:true}).selectOption({label:'Start AI follow-up'});
 await editor.getByLabel('Enable this rule',{exact:true}).check();
 await editor.getByLabel('Approval reason',{exact:true}).fill('Manager approves the campaign follow-up');
 await editor.getByRole('button',{name:'Approve and save automation',exact:true}).click();
 await expect(editor).toHaveCount(0);

 const lead=await create();
 const path=`/api/leads/${lead}`;
 const initial=await page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders});
 expect(initial.ok(),await initial.text()).toBeTruthy();
 const dispatch=()=>page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}});
 const sent=await dispatch();expect(sent.ok(),await sent.text()).toBeTruthy();
 const receipt=await page.request.get(`${path}/intake-origin`);
 expect(receipt.ok(),await receipt.text()).toBeTruthy();
 const runtime=(await receipt.json()).origin.initialAI.runtime;
 expect(runtime.deliveryState).toBe('SENT');
 const before=await page.request.get(`${path}/ai-followups`);
 expect(before.ok(),await before.text()).toBeTruthy();expect((await before.json()).items).toHaveLength(0);
 const timing=await page.request.put(`/api/ai/campaigns/${cid}/followup-policy`,{headers,data:{version:1,definition:{enabled:true,
  initialDelaySeconds:0,delaysSeconds:[1],stopOnReply:true,finalAction:'COMPLETE'},reason:'Enable approved campaign follow-up'}});
 expect(timing.ok(),await timing.text()).toBeTruthy();
 for(const phase of ['MATCH','EXECUTE']){
  const response=await page.request.post('/__test__/automation',{headers:fixtureHeaders,data:{phase}});
  expect(response.ok(),await response.text()).toBeTruthy();
 }
 await workspace.getByRole('button',{name:'Refresh processing',exact:true}).click();
 const execution=workspace.locator('[data-automation-processing-id]').filter({hasText:'Approved AI follow-up rule'});
 await expect(execution).toContainText('Action applied');
 await execution.getByRole('button',{name:'Open lead',exact:true}).click();
 await page.getByRole('tab',{name:'Follow-ups',exact:true}).click();
 const schedule=page.locator('[data-ai-followup-schedule]');
 await schedule.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(schedule.getByRole('listitem')).toHaveCount(1);
 await expect(schedule.getByRole('listitem')).toContainText('Started by automation');
 await expect.poll(async()=>{
  const action=await page.request.post('/__test__/ai-followup-process',{headers:fixtureHeaders});
  expect(action.ok(),await action.text()).toBeTruthy();
  return (await action.json()).queued;
 }).toBe(true);
 await schedule.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(schedule.getByRole('listitem')).toContainText('Queued to send');
 const takeover=await page.request.post(`/api/conversations/${runtime.conversationId}/takeover`,{headers,
  data:{version:1,reason:'Staff takes over the scheduled conversation'}});
 expect(takeover.ok(),await takeover.text()).toBeTruthy();
 const blocked=await dispatch();expect(blocked.ok(),await blocked.text()).toBeTruthy();
 await schedule.getByRole('button',{name:'Review AI follow-ups',exact:true}).click();
 await expect(schedule.getByRole('listitem')).toContainText('Conversation control changed');
 await page.getByRole('combobox',{name:'Language'}).selectOption('ar');
 await expect(schedule.getByRole('listitem')).toContainText('بدأت بواسطة Automation');
 expect(errors).toEqual([]);
});

test('A completed follow-up sequence starts the configured human response SLA and escalates once in the browser',async({page})=>{
 const {cid,headers,fixtureHeaders,create}=await configureInitialContact(page,{campaignName:'Browser follow-up response target',
  templateName:'browser_followup_response_target',phone:'+15556667973',customerName:'Synthetic timed follow-up handoff',followupEnabled:true});
 const policyPath=`/api/ai/campaigns/${cid}/followup-policy`,policy=await (await page.request.get(policyPath)).json();
 expect((await page.request.put(policyPath,{headers,data:{version:policy.version,definition:{...policy.definition,finalAction:'HANDOFF'},
  reason:'Escalate the verified last follow-up to staff'}})).ok()).toBeTruthy();
 const configPath=`/api/ai/campaigns/${cid}/configuration`,config=await (await page.request.get(configPath)).json();
 expect((await page.request.put(configPath,{headers,data:{version:config.version,definition:{...config.definition,handoffSlaMinutes:1},
  reason:'Configure a one-minute target for synthetic handoff'}})).ok()).toBeTruthy();
 const lead=await create();
 const initial=()=>page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders});
 const dispatch=()=>page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}});
 const followup=()=>page.request.post('/__test__/ai-followup-process',{headers:fixtureHeaders});
 expect((await initial()).ok()).toBeTruthy();
 expect((await dispatch()).ok()).toBeTruthy();
 await expect.poll(async()=>{const response=await followup();return response.ok()&&(await response.json()).queued;}).toBe(true);
 expect((await dispatch()).ok()).toBeTruthy();
 const final=await followup();
 expect(final.ok(),await final.text()).toBeTruthy();
 expect((await final.json()).finalized).toBe(true);
 await page.getByRole('button',{name:'Leads',exact:true}).click();
 await page.getByRole('textbox',{name:'Name, phone, email or lead ID',exact:true}).fill(lead);

 await page.locator(`[data-lead-row="${lead}"]`).getByRole('button',{name:'Details',exact:true}).click();
 await page.getByRole('tab',{name:'Conversations',exact:true}).click();
 const conversations=page.getByRole('heading',{name:'Customer conversations',exact:true}).locator('..');
 await conversations.getByRole('button',{name:'View messages',exact:true}).click();
 await showConversationHistory(page);
 const timer=conversations.locator('[data-handoff-sla]');
 await timer.getByRole('button',{name:'Review response timer',exact:true}).click();
 await conversations.getByRole('button',{name:'Review handoff requests',exact:true}).click();
 await expect(conversations).toContainText('Follow-up attempts ended without a reply');
 try {
  const process=()=>page.request.post('/__test__/handoff-sla',{headers:fixtureHeaders,data:{offsetSeconds:121,process:true}});
  expect((await process()).ok()).toBeTruthy();
  expect((await process()).ok()).toBeTruthy();
  await timer.getByRole('button',{name:'Review response timer',exact:true}).click();
  await expect(timer).toContainText('Response target exceeded');
  const notices=(await (await page.request.get('/api/notifications?language=en')).json()).items as Array<{leadId:string;eventType:string}>;
  expect(notices.filter(item=>item.leadId===lead&&item.eventType==='AI_HANDOFF_SLA_EXCEEDED')).toHaveLength(1);
 } finally {
  await page.request.post('/__test__/handoff-sla',{headers:fixtureHeaders,data:{offsetSeconds:0}}).catch(()=>undefined);
 }
});

test('A Manager recovers exhausted local initial processing and sees queued work before mock delivery',async({page})=>{
 test.setTimeout(90_000);
 const {headers,fixtureHeaders,create}=await configureInitialContact(page,{campaignName:'Browser initial local recovery',
  templateName:'browser_initial_recovery',phone:'+15556668249',customerName:'Synthetic initial recovery lead',followupEnabled:false});
 const lead=await create();
 const path=`/api/leads/${lead}/intake-origin`;
 const runtime=async()=>{
  const result=await page.request.get(path);
  expect(result.ok(),await result.text()).toBeTruthy();
  return (await result.json()).origin.initialAI.runtime;
 };
 const fail=(failed:boolean)=>page.request.post('/__test__/ai-initial-local-failure',{headers:fixtureHeaders,data:{leadId:lead,fail:failed}});
 expect((await fail(true)).ok()).toBeTruthy();
 try{
  for(let attempt=1;attempt<=5;attempt++){
   await expect.poll(async()=>{
    const result=await page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders});
    expect(result.ok(),await result.text()).toBeTruthy();
    return (await runtime()).failureCount;
   },{timeout:20_000,intervals:[250,500,1000]}).toBe(attempt);
  }
 }finally{
  expect((await fail(false)).ok()).toBeTruthy();
 }
 expect(await runtime()).toMatchObject({jobState:'DEAD_LETTER',actionState:null,messageId:null,canRequestRecovery:true});
 await page.getByRole('button',{name:'Leads',exact:true}).click();
 await page.getByRole('textbox',{name:'Name, phone, email or lead ID',exact:true}).fill(lead);

 await page.locator(`[data-lead-row="${lead}"]`).getByRole('button',{name:'Details',exact:true}).click();
 const panel=page.locator('[data-lead-intake-origin]');
 await panel.getByRole('button',{name:'Review intake origin',exact:true}).click();
 const button=panel.getByRole('button',{name:'Retry initial processing',exact:true});
 await expect(button).toBeDisabled();
 await panel.getByLabel('Reason for retrying initial processing',{exact:true}).fill('Confirmed the isolated processing service recovered');
 const retried=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname.startsWith(path+'/initial-ai/'));
 await button.click();
 const response=await retried;
 expect(response.ok(),await response.text()).toBeTruthy();
 await expect(panel.locator('[data-initial-ai-runtime]')).toContainText(said('WAITING'));
 await expect(button).toHaveCount(0);
 expect(await runtime()).toMatchObject({jobState:'WAITING',failureCount:0,actionState:null,messageId:null});
 await expect.poll(async()=>{
  const result=await page.request.post('/__test__/ai-initial-process',{headers:fixtureHeaders});
  expect(result.ok(),await result.text()).toBeTruthy();
  return (await runtime()).deliveryState;
 }).toBe('QUEUED');
 await panel.getByRole('button',{name:'Review intake origin',exact:true}).click();
 await expect(panel.locator('[data-initial-ai-runtime]')).toContainText('Queuing does not prove delivery.');
 await expect.poll(async()=>{
  const result=await page.request.post('/__test__/ai-customer-send',{headers:fixtureHeaders,data:{dispatch:true}});
  expect(result.ok(),await result.text()).toBeTruthy();
  return (await runtime()).deliveryState;
 }).toBe('SENT');
 const completed=await runtime();
 const denied=await page.request.post(new URL(response.url()).pathname,{headers,data:{version:completed.jobVersion,reason:'Attempt after a real dispatch'}});
 expect(denied.status()).toBe(409);
});
