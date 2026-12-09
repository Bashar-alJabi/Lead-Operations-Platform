import { expect, test, type APIResponse } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

test('Financial reports keep the transferred payment and enrollment in the original campaign for Super Admin only', async ({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  const headers={origin:'http://127.0.0.1:4100'};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  async function login(name:string) {
    await page.getByLabel('Email',{exact:true}).fill(name+'@browser.test');
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
  }
  async function result(response:APIResponse,status=200) {
    expect(response.status(),await response.text()).toBe(status);
    return response.json();
  }
  await page.goto('/');
  await page.getByRole('combobox',{name:'Language'}).selectOption('en');
  await login('admin');
  const {items:branches}=await result(await page.request.get('/api/branches'));
  const source=branches.find((b:{name:string})=>b.name==='Browser Branch');
  const destination=branches.find((b:{name:string})=>b.name==='Other Branch');
  const originalName='Financial attribution original campaign';
  async function campaign(branchId:string,name:string) {
    const {id}=await result(await page.request.post('/api/campaigns',{headers,data:{branchId,name}}),201);
    await result(await page.request.post('/api/campaigns/'+id+'/activate',{headers}));
    return id;
  }
  const original=await campaign(source.id,originalName);
  const target=await campaign(destination.id,'Financial attribution destination');
  const {id:lead}=await result(await page.request.post('/api/leads',{headers,data:{
    branchId:source.id,campaignId:original,contact:{name:'Synthetic financial attribution lead',email:randomUUID()+'@browser.test'},
  }}),201);
  const {id:account}=await result(await page.request.post('/api/payments/bank-accounts',{headers,data:{
    name:'Synthetic financial history bank',branchId:source.id,mode:'TEST',beneficiary:'Synthetic operations',
    accountIdentifier:'SYNTHETIC-FINANCIAL-HISTORY',bankName:'Synthetic bank',instructions:'Synthetic example',
    currencies:['EUR'],active:true,reason:'Isolated financial report test',
  }}),201);
  const {id:method}=await result(await page.request.post('/api/payments/methods',{headers,data:{
    name:'Synthetic attribution method',branchId:source.id,connectionId:account,currencies:['EUR'],active:true,
    agents:{mode:'ALL',ids:[]},campaigns:{mode:'SELECTED',ids:[original]},reason:'Permit this scoped synthetic transfer',
  }}),201);
  const root='/api/leads/'+lead;
  const request=await result(await page.request.post(root+'/bank-transfers',{headers,data:{
    requestId:randomUUID(),methodId:method,methodVersion:1,amount:'41.63',currency:'EUR',
  }}),201);
  const proof=await result(await page.request.post(root+'/bank-transfers/'+request.id+'/confirm',{headers,data:{
    transactionId:'TEST-ATTRIBUTION-'+randomUUID(),accountIdentifier:'SYNTHETIC-FINANCIAL-HISTORY',
    reference:request.reference,amount:'41.63',currency:'EUR',settledAt:new Date(Date.parse(request.created_at)+1).toISOString(),
    reason:'Independently reconciled synthetic settlement',bankVerified:true,
  }}));
  const detail=await result(await page.request.get(root));
  await result(await page.request.post(root+'/branch-transfers',{headers,data:{
    version:detail.lead.version,branchId:destination.id,campaignId:target,agentId:null,reason:'Audit original attribution',
  }}));

  async function openAnalytics() {
    await page.getByRole('button',{name:'Analytics',exact:true}).click();
    const panel=page.locator('[data-analytics-workspace]');
    const branch=panel.getByLabel('Branch',{exact:true});
    if (await branch.count()) await branch.selectOption(source.id);
    await panel.getByLabel('Campaign',{exact:true}).selectOption(original);
    await panel.getByLabel('Financial record mode',{exact:true}).selectOption('TEST');
    await panel.getByRole('button',{name:'Load analytics',exact:true}).click();
    await expect(panel.locator('[data-analytics-report]')).toBeVisible();
    await panel.getByRole('button',{name:'View payment and enrollment records',exact:true}).click();
    await expect(panel.locator('[data-financial-records]')).toBeVisible();
    return panel;
  }
  const admin=await openAnalytics();
  await expect(admin.locator('[data-analytics-revenue] tbody tr')).toHaveCount(1);
  await expect(admin.locator('[data-analytics-revenue]')).toContainText('41.63');
  await expect(admin.locator('[data-financial-records]')).toContainText(originalName);
  await expect(admin.locator('[data-financial-records]')).toContainText('Protected record from the original branch');
  await expect(admin.locator('[data-financial-records]')).toContainText('Leads with enrollment');
  const rows=await result(await page.request.get('/api/analytics/financial-records?paymentMode=TEST&campaignId='+original));
  expect(rows.items.map((item:{id:string})=>item.id)).toEqual([proof.payment_id]);

  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await login('manager');
  const manager=await openAnalytics();
  await expect(manager.locator('[data-analytics-revenue] tbody tr')).toHaveCount(0);
  await expect(manager.locator('[data-financial-records] article')).toHaveCount(0);
  expect((await page.request.get(root)).status()).toBe(404);
});
