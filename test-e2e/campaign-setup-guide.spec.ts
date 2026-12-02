import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {test,expect} from '@playwright/test';
import {campaignRow} from './campaign-table.js';
import {headers,login} from './returning-conversation-fixture.js';

test('Campaign guide resumes current settings and requires a method only in the declared payment mode',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  const {branchId}=await (await page.request.get('/api/auth/me')).json();
  const name='Guided payment requirement';
  const created=await page.request.post('/api/campaigns',{headers,data:{branchId,name,routingMethod:'MANUAL'}});
  expect(created.status(),await created.text()).toBe(201);
  const {id}=await created.json();
  await page.getByRole('button',{name:'Campaigns',exact:true}).click();
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await (await campaignRow(page,name)).getByRole('button',{name:'Details',exact:true}).click();
  await page.getByRole('button',{name:'Guided campaign setup',exact:true}).click();
  const guide=page.locator('[data-campaign-guide]');
  await guide.getByRole('button',{name:'Next step',exact:true}).click();
  await expect(page.locator('.field-workspace')).toBeVisible();
  await guide.getByRole('button',{name:'Skip optional step',exact:true}).click();
  await expect(guide.getByRole('heading',{name:'Lead intake',exact:true})).toBeVisible();
  await guide.getByRole('button',{name:'Campaign settings',exact:true}).click();
  await page.getByLabel('Campaign payment requirement',{exact:true}).selectOption('TEST');
  const save=page.waitForResponse(response=>response.request().method()==='PATCH' && response.url().endsWith(`/api/campaigns/${id}`));
  await page.getByRole('button',{name:'Save settings',exact:true}).click();
  expect((await save).status()).toBe(200);
  await guide.getByRole('button',{name:'Review and activate',exact:true}).click();
  await expect(page.getByRole('button',{name:'Activate',exact:true})).toBeDisabled();
  await expect(page.getByText('An authorized test payment method is required',{exact:true})).toBeVisible();
  expect((await page.request.post(`/api/campaigns/${id}/activate`,{headers})).status()).toBe(409);
  await guide.getByRole('button',{name:'Payment',exact:true}).click();
  await page.getByRole('button',{name:'Open payment setup',exact:true}).click();
  await expect(page.locator('[data-bank-setup]')).toBeVisible();
  const bank=await page.request.post('/api/payments/bank-accounts',{headers,data:{branchId,mode:'TEST',name:'Guided synthetic account',
    beneficiary:'Synthetic payee',accountIdentifier:'GUIDED-SYNTHETIC-'+randomUUID(),bankName:'Synthetic bank',instructions:'Use the approved reference',
    currencies:['EUR'],active:true,reason:'Synthetic account for activation verification'}});
  expect(bank.status(),await bank.text()).toBe(201);
  const {id:connectionId}=await bank.json();
  const method=await page.request.post('/api/payments/methods',{headers,data:{branchId,connectionId,name:'Guided approved payment',
    active:true,currencies:['EUR'],campaigns:{mode:'SELECTED',ids:[id]},agents:{mode:'ALL',ids:[]},reason:'Enable the authorized campaign method'}});
  expect(method.status(),await method.text()).toBe(201);
  await page.getByRole('button',{name:'Return to campaign setup',exact:true}).click();
  await expect(guide.getByRole('heading',{name:'Payment',exact:true})).toBeVisible();
  await guide.getByRole('button',{name:'Automation',exact:true}).click();
  await guide.getByRole('button',{name:'Skip optional step',exact:true}).click();
  await expect(page.getByText('Ready to activate',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Activate',exact:true}).click();
  await expect(page.getByRole('button',{name:'Deactivate',exact:true})).toBeVisible();
});
