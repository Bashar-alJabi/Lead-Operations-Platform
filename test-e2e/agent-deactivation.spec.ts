import { expect, test, type APIResponse } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

test('A manager previews active work and disables an Agent using localized management review with current access', async ({page,browser}) => {
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  const origin='http://127.0.0.1:4100', headers={origin};
  const agentEmail='offboarding-agent@browser.test';
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  async function expectResult(response:APIResponse,status=200) {
    expect(response.status(),await response.text()).toBe(status);
    return response.json();
  }
  await page.goto('/');
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
  await page.getByLabel('Email',{exact:true}).fill('manager@browser.test');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByRole('button',{name:'Users',exact:true}).click();
  const {items}=await expectResult(await page.request.get('/api/users'));
  const agent=items.find((item:{email:string})=>item.email===agentEmail);
  const {id:campaign}=await expectResult(await page.request.post('/api/campaigns',{headers,data:{
    name:'Synthetic offboarding',branchId:agent.branch_id,routingMethod:'ROUND_ROBIN',
  }}),201);
  await expectResult(await page.request.put('/api/campaigns/'+campaign+'/agents',{headers,data:{agentId:agent.id}}));
  await expectResult(await page.request.post('/api/campaigns/'+campaign+'/activate',{headers}));
  const {id:lead}=await expectResult(await page.request.post('/api/leads',{headers,data:{
    branchId:agent.branch_id,campaignId:campaign,contact:{name:'Synthetic pending customer',email:randomUUID()+'@browser.test'},
  }}),201);
  await expectResult(await page.request.post('/api/leads/'+lead+'/followups',{headers,data:{
    dueAt:new Date(Date.now()+3600000).toISOString(),ownerUserId:agent.id,
  }}),201);
  const agentContext=await browser.newContext({baseURL:origin,extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
  try {
    await expectResult(await agentContext.request.post('/api/auth/login',{headers,data:{email:agentEmail,password}}));
    expect((await agentContext.request.get('/api/leads/'+lead)).status()).toBe(200);
    const account=page.getByRole('row').filter({has:page.getByRole('cell',{name:agentEmail,exact:true})});
    await account.getByRole('button',{name:'Disable',exact:true}).click();
    const panel=page.locator('[data-staff-deactivation]');
    await expect(panel).toContainText('Assigned open leads · 1');
    await expect(panel).toContainText('Open follow-ups · 1');
    await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');
    await expect(panel).toContainText('Prospects ouverts attribués · 1');
    await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');
    await expect(panel).toContainText('المتابعات المفتوحة · 1');
    await panel.getByLabel('سبب التعطيل',{exact:true}).fill('إحالة الأعمال الاصطناعية إلى المدير');
    await panel.getByRole('button',{name:'تأكيد التعطيل',exact:true}).click();
    await expect(panel.getByRole('status')).toContainText('المحالة للمراجعة: 1');
    expect((await agentContext.request.get('/api/auth/me')).status()).toBe(401);
    const detail=await expectResult(await page.request.get('/api/leads/'+lead));
    expect(detail.lead.assigned_agent_id).toBeNull();
    expect(detail.lead.needs_attention_reason).toBe('UNASSIGNED_BY_MANAGER');
  } finally {
    await agentContext.close();
  }
});
