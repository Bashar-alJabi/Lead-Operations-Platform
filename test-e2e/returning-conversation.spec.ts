import { expect, test } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { campaignRow } from './campaign-table.js';

import { createCampaign,headers,login,showConversation } from './returning-conversation-fixture.js';
import { emptyAIBehaviorPolicy } from '../src/ai/behavior-policy.js';

test('Only the current controller closes a conversation and keeps its history visible', async ({page,browser}) => {
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8'));
  const context=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
  const manager=await context.newPage();
  try {
    await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
    await login(manager,'manager@browser.test',password);
    await login(page,'agent@browser.test',password);
    const {id:agentId}=await (await page.request.get('/api/auth/me')).json();
    const {branchId,campaignId}=await createCampaign(manager,'Browser Conversation Closure');
    const made=await manager.request.post('/api/leads',{headers,data:{branchId,campaignId,
      contact:{name:'Browser closure customer',phone:'+15558765478'}}});
    expect(made.status(),await made.text()).toBe(201);
    const {id:leadId}=await made.json();
    const details=(await (await manager.request.get('/api/leads/'+leadId)).json()).lead;
    const assignment=await manager.request.post(`/api/leads/${leadId}/assignment`,{headers,data:{
      version:details.version,agentId,reason:'Assign closure journey owner'}});
    expect(assignment.status(),await assignment.text()).toBe(200);
    const opened=await page.request.post(`/api/leads/${leadId}/conversations`,{headers});
    expect(opened.status(),await opened.text()).toBe(201);
    const {id:conversationId}=await opened.json();
    const root=`/api/conversations/${conversationId}`;
    const savedMessage='Historical customer message';
    const inserted=await page.request.post('/__test__/ai-copilot-inbound',{
      headers:{...headers,authorization:`Bearer ${testToken}`},data:{conversationId,body:savedMessage}});
    expect(inserted.ok(),await inserted.text()).toBeTruthy();
    const reason='<img src=x onerror=alert(1)> Customer completed the discussion';
    const denied=await manager.request.post(root+'/close',{headers,data:{version:1,reason}});
    expect(denied.status(),await denied.text()).toBe(403);

    const {panel,thread}=await showConversation(page,leadId);
    await expect(panel.getByText(savedMessage,{exact:true})).toBeVisible();
    await expect(panel.getByRole('button',{name:'Queue message',exact:true})).toBeVisible();
    const close=panel.getByRole('button',{name:'Close conversation',exact:true});
    await expect(close).toBeDisabled();
    await panel.getByLabel('Reason for closing the conversation',{exact:true}).fill(reason);
    await close.click();
    await expect(thread).toContainText('Closed');
    expect((await (await page.request.get('/api/conversations/'+conversationId)).json()).conversation.state).toBe('CLOSED');
    await expect(close).toHaveCount(0);
    await expect(panel.getByRole('button',{name:'Queue message',exact:true})).toHaveCount(0);
    await expect(panel.getByText(savedMessage,{exact:true})).toBeVisible();
    await page.getByRole('tab',{name:'Activity',exact:true}).click();
    const activity=page.getByRole('heading',{name:'Activity',exact:true}).locator('..');
    await expect(activity).toContainText('Conversation closed');
    await expect(activity).toContainText(reason);
    await expect(activity.locator('img')).toHaveCount(0);
    const history=await (await page.request.get(root+'/messages')).json();
    expect(history.items.map((item:{body:string})=>item.body)).toEqual([savedMessage]);
    expect((await (await page.request.get('/api/leads/'+leadId)).json()).lead.lifecycle).toBe('OPEN');
  } finally { await context.close(); }
});

test('A signed returning message restores the same conversation for an explicit human takeover',async({page})=>{
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8'));
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  const name='Browser Returning Customer Policy';
  const {branchId,campaignId}=await createCampaign(page,name);
  await page.getByRole('button',{name:'Campaigns',exact:true}).click();
  await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
  await (await campaignRow(page,name)).getByRole('button',{name:'Details',exact:true}).click();
  const policy=page.locator('[data-ai-behavior-scope="CAMPAIGN"]');
  const label=(field:string)=>'Campaign AI behavior · '+field;
  await policy.getByLabel(label('Configure explicitly Returning-contact policy'),{exact:true}).check();
  await policy.getByLabel(label('Return to closed conversation with open Lead'),{exact:true}).selectOption('REOPEN_EXISTING');
  await policy.getByLabel(label('AI behavior edit reason'),{exact:true}).fill('Return customers to their existing thread for human review');
  await policy.getByRole('button',{name:'Save AI behavior',exact:true}).click();
  await expect(policy).toContainText('Version: 1');
  const lead=await page.request.post('/api/leads',{headers,data:{branchId,campaignId,
    contact:{name:'Browser returning customer',phone:'+15558765479'}}});
  expect(lead.status(),await lead.text()).toBe(201);
  const {id:leadId}=await lead.json();
  const opened=await page.request.post(`/api/leads/${leadId}/conversations`,{headers});
  expect(opened.status(),await opened.text()).toBe(201);
  const {id:conversationId}=await opened.json();
  async function inbound(body:string){
    const response=await page.request.post('/__test__/ai-customer-inbound',{
      headers:{...headers,authorization:`Bearer ${testToken}`},data:{conversationId,body}});
    expect(response.status(),await response.text()).toBe(200);
    expect((await response.json()).processed).toBe(true);
  }
  const originalMessage='Question before closing';
  const returnMessage='<img src=x onerror=alert(1)> Returning customer question';
  await inbound(originalMessage);
  let {panel,thread}=await showConversation(page,leadId);
  await expect(panel.getByText(originalMessage,{exact:true})).toBeVisible();
  await panel.getByLabel('Reason for closing the conversation',{exact:true}).fill('Original discussion completed');
  await panel.getByRole('button',{name:'Close conversation',exact:true}).click();
  await expect(thread).toContainText('Closed');
  expect((await (await page.request.get('/api/conversations/'+conversationId)).json()).conversation.state).toBe('CLOSED');
  await inbound(returnMessage);
  await page.getByRole('button',{name:'Back',exact:true}).click();
  ({panel,thread}=await showConversation(page,leadId));
  await expect(thread).toHaveCount(1);
  await expect(thread).toContainText('Waiting for staff');
  expect((await (await page.request.get('/api/conversations/'+conversationId)).json()).conversation.state).toBe('WAITING_FOR_HUMAN');
  await expect(panel.getByText(originalMessage,{exact:true})).toBeVisible();
  await expect(panel.getByText(returnMessage,{exact:true})).toBeVisible();
  await expect(panel.locator('img')).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Queue message',exact:true})).toHaveCount(0);
  const history=await (await page.request.get(`/api/conversations/${conversationId}/messages`)).json();
  expect(history.items).toHaveLength(2);
  expect(history.items.every((item:{direction:string})=>item.direction==='INBOUND')).toBe(true);
  await panel.getByLabel('Takeover reason',{exact:true}).fill('Staff member reviewed the returning message');
  await panel.getByRole('button',{name:'Take over conversation',exact:true}).click();
  await expect(thread).toContainText('Staff active');
  expect((await (await page.request.get('/api/conversations/'+conversationId)).json()).conversation.state).toBe('HUMAN_ACTIVE');
  await expect(panel.getByRole('button',{name:'Queue message',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Activity',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Activity',exact:true}).locator('..')).toContainText('Conversation reopened by an incoming message');
});

test('An approved returning policy reopens the existing closed Lead and preserves its conversation',async({page})=>{
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8'));
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  const name='Browser Closed Lead Return';
  const {branchId,campaignId}=await createCampaign(page,name);
  await page.getByRole('button',{name:'Campaigns',exact:true}).click();
  await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
  await (await campaignRow(page,name)).getByRole('button',{name:'Details',exact:true}).click();
  const policy=page.locator('[data-ai-behavior-scope="CAMPAIGN"]');
  await policy.getByLabel('Campaign AI behavior · Configure explicitly Returning-contact policy',{exact:true}).check();
  await policy.getByLabel('Campaign AI behavior · Return to closed Lead',{exact:true}).selectOption('REOPEN_EXISTING');
  await policy.getByLabel('Campaign AI behavior · AI behavior edit reason',{exact:true}).fill('Restore an existing closed Lead for human follow-up');
  await policy.getByRole('button',{name:'Save AI behavior',exact:true}).click();
  await expect(policy).toContainText('Version: 1');

  const created=await page.request.post('/api/leads',{headers,data:{branchId,campaignId,
    contact:{name:'Browser returning closed Lead',phone:'+15558765480'}}});
  expect(created.status(),await created.text()).toBe(201);
  const {id:leadId}=await created.json();
  const opened=await page.request.post(`/api/leads/${leadId}/conversations`,{headers});
  expect(opened.status(),await opened.text()).toBe(201);
  const {id:conversationId}=await opened.json();
  const closed=await page.request.post(`/api/leads/${leadId}/lifecycle`,{headers,data:{lifecycle:'CLOSED'}});
  expect(closed.status(),await closed.text()).toBe(200);
  const {panel,thread}=await showConversation(page,leadId);
  await expect(page.locator('.facts')).toContainText('Closed');
  const customerText='Customer returns to the previously closed Lead';
  const received=await page.request.post('/__test__/ai-customer-inbound',{
    headers:{...headers,authorization:`Bearer ${testToken}`},data:{conversationId,body:customerText}});
  expect(received.status(),await received.text()).toBe(200);
  expect((await received.json()).processed).toBe(true);
  await page.getByRole('button',{name:'Back',exact:true}).click();
  await showConversation(page,leadId);
  await expect(page.locator('.facts')).toContainText('Open');
  await expect(thread).toHaveCount(1);
  await expect(thread).toContainText('Waiting for staff');
  expect((await (await page.request.get('/api/conversations/'+conversationId)).json()).conversation.state).toBe('WAITING_FOR_HUMAN');
  await expect(panel.getByText(customerText,{exact:true})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Queue message',exact:true})).toHaveCount(0);
  await page.getByRole('tab',{name:'Activity',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Activity',exact:true}).locator('..')).toContainText('Lead reopened by an incoming message');
});

test('A signed returning message reopens a uniquely matched Lead and creates its first conversation for staff',async({page,request})=>{
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8'));
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  const campaign=await createCampaign(page,'Browser First Conversation Return');
  const policy=await page.request.put(`/api/ai/campaigns/${campaign.campaignId}/behavior-policy`,{headers,data:{
    version:0,reason:'Reopen a uniquely matched closed lead',definition:{...emptyAIBehaviorPolicy(),
      returningContact:{closedConversation:'REVIEW',closedLead:'REOPEN_EXISTING'}}}});
  expect(policy.status(),await policy.text()).toBe(200);
  const phone='+15558895481';
  const created=await page.request.post('/api/leads',{headers,data:{...campaign,contact:{name:'Customer without a previous conversation',phone}}});
  expect(created.status(),await created.text()).toBe(201);
  const {id:leadId}=await created.json();
  const conversations=async()=>(await (await page.request.get(`/api/leads/${leadId}/conversations`)).json()).items;
  expect(await conversations()).toHaveLength(0);
  const closed=await page.request.post(`/api/leads/${leadId}/lifecycle`,{headers,data:{lifecycle:'CLOSED'}});
  expect(closed.status(),await closed.text()).toBe(200);
  const {items:connections}=await (await page.request.get('/api/messaging/connections',{params:{limit:100}})).json();
  const connection=connections.find((item:{name:string})=>item.name==='Browser Intake Messaging Connection');
  expect(connection).toBeTruthy();
  const message='I would like to talk to the team again.';
  const payload=JSON.stringify({object:'whatsapp_business_account',entry:[{id:'5621275203',changes:[{field:'messages',value:{
    messaging_product:'whatsapp',metadata:{phone_number_id:'15550001834'},messages:[{id:'wamid.first-return.'+randomUUID(),
      from:phone.slice(1),timestamp:String(Math.floor(Date.now()/1000)),type:'text',text:{body:message}}]
  }}]}]});
  const signature=createHmac('sha256','test-intake-returning-e2e-secret').update(payload).digest('hex');
  const webhook=()=>request.post(`/api/webhooks/messaging/meta/${connection.id}`,{data:payload,
    headers:{'content-type':'application/json','x-hub-signature-256':'sha256='+signature}});
  const inbound=await webhook();expect(inbound.status(),await inbound.text()).toBe(200);expect((await inbound.json()).created).toBe(1);
  const duplicate=await webhook();expect(duplicate.status()).toBe(200);expect((await duplicate.json()).created).toBe(0);
  const processed=await request.post('/__test__/operational-alerts',{headers:{authorization:'Bearer '+testToken}});
  expect(processed.status(),await processed.text()).toBe(200);
  expect(await conversations()).toMatchObject([{state:'WAITING_FOR_HUMAN',controller_type:'NONE'}]);

  const {panel,thread}=await showConversation(page,leadId);
  await expect(page.locator('.facts')).toContainText('Open');
  await expect(thread).toHaveCount(1);
  await expect(panel.getByText(message,{exact:true})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Queue message',exact:true})).toHaveCount(0);
  await page.getByRole('tab',{name:'Activity',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Activity',exact:true}).locator('..')).toContainText('Lead reopened by an incoming message');
});
