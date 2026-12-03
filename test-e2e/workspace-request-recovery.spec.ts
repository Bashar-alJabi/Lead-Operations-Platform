import {expect,test} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {headers,login} from './returning-conversation-fixture.js';

const limitResponse = {status:429,headers:{'Retry-After':'1'},json:{error:'RATE_LIMITED'}};

test.beforeEach(async ({context}) => {
  await context.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
});

test('a throttled session probe can recover the current session without resubmitting sign-in',async ({page}) => {
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  let logins=0;
  page.on('request',request=>{
    if (request.method()==='POST' && new URL(request.url()).pathname==='/api/auth/login') logins++;
  });
  await login(page,'admin@browser.test',password);
  await page.route('**/api/auth/me',route=>route.fulfill(limitResponse));
  await page.reload();
  const recovery=page.locator('.session-recovery');
  await expect(recovery.getByRole('heading')).toHaveText('Could not verify your session');
  await expect(recovery.getByRole('alert')).toContainText('Try again in 1 second.');
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toHaveCount(0);
  await page.unroute('**/api/auth/me');
  await recovery.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
  expect(logins).toBe(1);

  await page.context().clearCookies();
  await page.reload();
  await expect(page.getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
});

test('navigation does not poll unread state again and throttled refresh keeps the lead list and session',async ({page}) => {
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  let indicatorRequests=0;
  page.on('request',request=>{
    if (new URL(request.url()).pathname==='/api/notifications/indicator') indicatorRequests++;
  });
  await login(page,'manager@browser.test',password);
  await expect.poll(()=>indicatorRequests).toBe(1);
  const nav=page.locator('.sidebar nav');
  for (const destination of ['Dashboard','Follow-ups','Contacts','Leads']) {
    await nav.getByRole('button',{name:destination,exact:true}).click();
    await expect(page.getByRole('heading',{name:destination,level:1,exact:true})).toBeVisible();
  }
  expect(indicatorRequests).toBe(1);
  await nav.getByRole('button',{name:'Notifications',exact:true}).click();
  await expect.poll(()=>indicatorRequests).toBe(2);
  await nav.getByRole('button',{name:'Leads',exact:true}).click();
  const {branchId} = await (await page.request.get('/api/auth/me')).json();
  const campaign = await page.request.post('/api/campaigns',{
    headers,data:{branchId,name:'Request recovery campaign',routingMethod:'MANUAL'},
  });
  expect(campaign.status()).toBe(201);
  const {id:campaignId} = await campaign.json();
  expect((await page.request.post(`/api/campaigns/${campaignId}/activate`,{headers})).status()).toBe(200);
  const name = `Request recovery ${randomUUID()}`;
  const lead = await page.request.post('/api/leads',{
    headers,data:{branchId,campaignId,contact:{name,email:`${randomUUID()}@browser.test`}},
  });
  expect(lead.status()).toBe(201);
  const {id:leadId} = await lead.json();
  await page.getByRole('textbox',{name:'Name, phone, email or lead ID',exact:true}).fill(name);
  await page.getByRole('button',{name:'Apply filters',exact:true}).click();
  const customer=page.locator(`[data-lead-row="${leadId}"]`);
  await expect(customer).toBeVisible();
  const leadListURL = (url:URL)=>url.pathname==='/api/leads';
  await page.route(leadListURL,route=>route.fulfill(limitResponse));
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'The request limit was reached temporarily.'})).toBeVisible();
  await expect(customer).toBeVisible();
  await expect(page.getByRole('button',{name:'Sign out',exact:true})).toBeVisible();
  await page.unroute(leadListURL);
  await page.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(page.getByRole('alert').filter({hasText:'The request limit was reached temporarily.'})).toHaveCount(0);
  await expect(customer).toBeVisible();
});
