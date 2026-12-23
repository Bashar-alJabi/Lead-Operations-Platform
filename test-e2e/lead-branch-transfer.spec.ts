import { openFixtureLead } from './fixture-lead.js';
import { verifyAccountMenu, signOutFromMenu } from './account-menu.js';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { createCampaign } from './returning-conversation-fixture.js';

test('Super Admin moves a lead to another branch and reviews its scoped transfer history', async ({ page }) => {
  const {password,testToken} = JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;testToken:string};
  const headers = {origin:'http://127.0.0.1:4100'};
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await page.goto('/');
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
  async function signIn(email: string) {
    await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
    await page.getByLabel('Email',{exact:true}).fill(email);
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await verifyAccountMenu(page);
  }
  await signIn('admin@browser.test');
  const branches = (await (await page.request.get('/api/branches')).json()).items as Array<{id:string;name:string}>;
  const source = branches.find(item => item.name==='Browser Branch')!;
  const destination = branches.find(item => item.name==='Other Branch')!;
  const original = await createCampaign(page,'Protected transfer source',source.id);
  const transferCampaign = await page.request.post('/api/campaigns', {headers,data:{branchId:destination.id,name:'Transfer browser destination'}});
  expect(transferCampaign.ok(), await transferCampaign.text()).toBeTruthy();
  const campaign = (await transferCampaign.json()).id;
  const activated = await page.request.post(`/api/campaigns/${campaign}/activate`, {headers});
  expect(activated.ok(), await activated.text()).toBeTruthy();
  const newLead = await page.request.post('/api/leads', {headers,data:{...original,
    contact:{name:'Browser branch transfer lead',email:randomUUID()+'@browser.test',phone:'+15558839101'}}});
  expect(newLead.ok(), await newLead.text()).toBeTruthy();
  const lead = (await newLead.json()).id;
  const root='/api/leads/'+lead;
  const opened=await page.request.post(root+'/conversations',{headers});
  expect(opened.ok(),await opened.text()).toBeTruthy();
  const conversation=(await opened.json()).id;
  const message='<img src=x onerror=alert(1)> Protected original conversation';
  const seeded=await page.request.post('/__test__/ai-copilot-inbound',{
    headers:{...headers,authorization:'Bearer '+testToken},data:{conversationId:conversation,body:message}
  });
  expect(seeded.status(),await seeded.text()).toBe(200);
  const account = await page.request.post('/api/payments/bank-accounts',{headers,data:{
    name:'Synthetic transfer bank',branchId:source.id,mode:'TEST',beneficiary:'Synthetic operations',
    accountIdentifier:'SYNTHETIC-TRANSFER-ACCOUNT',bankName:'Synthetic bank',instructions:'Use the generated reference',
    currencies:['EUR'],active:true,reason:'Isolated browser transfer validation',
  }});
  expect(account.ok(),await account.text()).toBeTruthy();
  const method=await page.request.post('/api/payments/methods',{headers,data:{
    name:'Original bank transfer',branchId:source.id,connectionId:(await account.json()).id,currencies:['EUR'],active:true,
    agents:{mode:'ALL',ids:[]},campaigns:{mode:'SELECTED',ids:[original.campaignId]},reason:'Permit tested bank reconciliation',
  }});
  expect(method.ok(),await method.text()).toBeTruthy();
  const payment=await page.request.post(root+'/bank-transfers',{headers,data:{
    requestId:randomUUID(),methodId:(await method.json()).id,methodVersion:1,amount:'25.00',currency:'EUR',
  }});
  expect(payment.ok(),await payment.text()).toBeTruthy();
  const pending=await payment.json();
  await page.reload();
  await openFixtureLead(page,lead);
  const panel = page.locator('[data-lead-branch-transfer]');
  await panel.getByRole('combobox',{name:'Destination branch'}).selectOption(destination.id);
  await panel.getByRole('combobox',{name:'Destination campaign'}).selectOption(campaign);
  const reason = '<svg onload=alert(1)> Destination workflow';
  await panel.getByRole('textbox',{name:'Transfer reason'}).fill(reason);
  await panel.getByRole('button',{name:'Transfer lead',exact:true}).click();
  await expect(panel.getByRole('alert')).toContainText('trusted evidence');
  expect((await (await page.request.get(root)).json()).lead.branch_id).toBe(source.id);
  const settled=await page.request.post(root+'/bank-transfers/'+pending.id+'/confirm',{headers,data:{
    transactionId:'TEST-VERIFIED-'+randomUUID(),accountIdentifier:'SYNTHETIC-TRANSFER-ACCOUNT',
    reference:pending.reference,amount:'25.00',currency:'EUR',settledAt:new Date(Date.parse(pending.created_at)+1).toISOString(),
    reason:'Reviewed matching settled synthetic transaction',bankVerified:true,
  }});
  expect(settled.ok(),await settled.text()).toBeTruthy();
  await panel.getByRole('button',{name:'Transfer lead',exact:true}).click();
  await expect(panel.getByRole('heading',{name:'Transfer history',exact:true})).toBeVisible();
  await expect(panel).toContainText('Transfer browser destination');
  await expect(panel).toContainText(reason);
  await expect(panel.locator('svg')).toHaveCount(0);
  expect((await (await page.request.get(`/api/leads/${lead}`)).json()).lead.branch_id).toBe(destination.id);
  await page.getByRole('tab',{name:'Payments and enrollment',exact:true}).click();
  const bank=page.locator(`[data-bank-transfer="${pending.id}"]`);
  await expect(bank).toContainText('Original branch history · Browser Branch');
  await expect(bank).toContainText(pending.reference);
  await page.getByRole('tab',{name:'Conversations',exact:true}).click();
  const conversations=page.getByRole('heading',{name:'Customer conversations',exact:true}).locator('..');
  await conversations.getByRole('button',{name:'View messages',exact:true}).click();
  await expect(conversations).toContainText(message);
  await expect(conversations).toContainText('Original branch history · read-only');
  await expect(conversations.locator('img')).toHaveCount(0);
  await page.getByRole('tab',{name:'Overview',exact:true}).click();
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');
  await page.setViewportSize({width:390,height:844});
  await expect(panel.getByRole('heading',{name:'سجل النقل',exact:true})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
  await signOutFromMenu(page);
  await signIn('manager@browser.test');
  expect((await page.request.get(`/api/leads/${lead}`)).status()).toBe(404);
  await expect(page.getByRole('heading',{name:'Browser branch transfer lead',exact:true})).toHaveCount(0);
  await signOutFromMenu(page);
  await signIn('other@browser.test');
  await expect(page.getByRole('heading',{name:'Browser branch transfer lead',exact:true})).toHaveCount(0);
  await openFixtureLead(page,lead);
  await expect(panel).toHaveCount(0);
  await page.getByRole('tab',{name:'Payments and enrollment',exact:true}).click();
  await expect(bank).toHaveCount(0);
  await page.getByRole('tab',{name:'Conversations',exact:true}).click();
  await expect(conversations.getByRole('button',{name:'View messages',exact:true})).toHaveCount(0);
  expect((await page.request.get('/api/conversations/'+conversation+'/messages')).status()).toBe(404);
  expect((await page.request.get(`/api/leads/${lead}/branch-transfers`)).status()).toBe(403);
});
