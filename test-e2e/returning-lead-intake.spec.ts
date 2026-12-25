import { expect,test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { campaignRow } from './campaign-table.js';
import { createCampaign,headers,login,showConversation } from './returning-conversation-fixture.js';
import { said } from './wording.js';

for (const threaded of [true,false]) test(threaded?'A verified returning ad creates a separately routed Lead with scoped intake history'
  :'A verified returning ad creates a separately routed Lead when the closed Lead has no conversation',async({page})=>{
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8'));
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  const name=threaded?'Browser Returning Ad Campaign':'Browser Unthreaded Returning Ad Campaign';
  const {branchId,campaignId}=await createCampaign(page,name);
  await page.getByRole('button',{name:'Campaigns',exact:true}).click();
  await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
  await (await campaignRow(page,name)).getByRole('button',{name:'Details',exact:true}).click();
  const policy=page.locator('[data-ai-behavior-scope="CAMPAIGN"]');
  await policy.getByLabel('Campaign AI behavior · Configure explicitly Returning-contact policy',{exact:true}).check();
  await policy.getByLabel('Campaign AI behavior · Return to closed Lead',{exact:true}).selectOption('CREATE_NEW');
  await policy.getByLabel('Campaign AI behavior · AI behavior edit reason',{exact:true}).fill('Accept new opportunities from verified ad context');
  await policy.getByRole('button',{name:'Save AI behavior',exact:true}).click();
  await expect(policy).toContainText('Version: 1');
  const nameOfContact=threaded?'Browser verified returning ad contact':'Browser first-thread returning ad contact';
  const previousLead=await page.request.post('/api/leads',{headers,data:{branchId,campaignId,
    contact:{name:nameOfContact,phone:threaded?'+15558765481':'+15558895482'}}});
  expect(previousLead.status(),await previousLead.text()).toBe(201);
  const {id:leadId}=await previousLead.json();
  let conversationId:string|undefined;
  if(threaded){
    const opened=await page.request.post(`/api/leads/${leadId}/conversations`,{headers});
    expect(opened.status(),await opened.text()).toBe(201);
    conversationId=(await opened.json()).id;
  }
  async function receive(body:string,returningAd=false) {
    const response=await page.request.post('/__test__/ai-customer-inbound',{
      headers:{...headers,authorization:`Bearer ${testToken}`},data:{...(conversationId?{conversationId}:{leadId}),body,returningAd}});
    expect(response.status(),await response.text()).toBe(200);
    expect((await response.json()).processed).toBe(true);
  }
  const oldMessage='Historical thread remains on the old Lead';
  const returningMessage='Returning from the campaign ad';
  if(threaded)await receive(oldMessage);
  const closed=await page.request.post(`/api/leads/${leadId}/lifecycle`,{headers,data:{lifecycle:'CLOSED'}});
  expect(closed.status(),await closed.text()).toBe(200);
  await receive(returningMessage,true);
  await page.getByRole('button',{name:'Leads',exact:true}).click();
  const search=page.locator('.lead-search-form');
  await search.getByRole('textbox',{name:'Name, phone, email or lead ID',exact:true}).fill(nameOfContact);
  await search.getByRole('combobox',{name:'Source',exact:true}).selectOption('MESSAGING_INBOUND');

  const row=page.locator('[data-lead-row]').filter({hasText:nameOfContact});
  await expect(row).toHaveCount(1);
  const successorId=await row.getAttribute('data-lead-row');
  expect(successorId).toBeTruthy();
  expect(successorId).not.toBe(leadId);
  await row.getByRole('button',{name:'Details',exact:true}).click();
  const origin=page.locator('[data-lead-intake-origin]');
  await origin.getByRole('button',{name:'Review intake origin',exact:true}).click();
  await expect(origin).toContainText('Created from a returning customer message');
  await expect(origin).toContainText('Routing at intake: Manual assignment · '+said('NO_ELIGIBLE_AGENT'));
  await page.getByRole('tab',{name:'Conversations',exact:true}).click();
  const panel=page.getByRole('heading',{name:'Customer conversations',exact:true}).locator('..');
  await panel.getByRole('button',{name:'View messages',exact:true}).click();
  await expect(panel.getByText(returningMessage,{exact:true})).toBeVisible();
  await expect(panel.getByText(oldMessage,{exact:true})).toHaveCount(0);
  await expect(panel.getByRole('row').filter({hasText:'Browser Intake Sender'})).toContainText('Waiting for staff');
  const originalLead=await (await page.request.get(`/api/leads/${leadId}`)).json();
  expect(originalLead.lead.lifecycle).toBe('CLOSED');
  if(conversationId){
    const original=await (await page.request.get(`/api/conversations/${conversationId}/messages`)).json();
    expect(original.items.map((item:{body:string})=>item.body)).toEqual([oldMessage]);
    await page.getByRole('button',{name:'Back',exact:true}).click();
    await search.getByRole('combobox',{name:'Source',exact:true}).selectOption('');
    const previous=await showConversation(page,leadId);
    await expect(previous.thread).toContainText('Closed');
    await expect(previous.panel.getByText(oldMessage,{exact:true})).toBeVisible();
  } else {
    const original=await (await page.request.get(`/api/leads/${leadId}/conversations`)).json();
    expect(original.items).toHaveLength(0);
  }
});
