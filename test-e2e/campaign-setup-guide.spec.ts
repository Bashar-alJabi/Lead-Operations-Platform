import {readFile} from 'node:fs/promises';
import {createHmac,randomUUID} from 'node:crypto';
import {test,expect,type APIResponse} from '@playwright/test';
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
  await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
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

test('Campaign guide reports Stripe currency drift in Payment and Review before activation',async({page})=>{
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;testToken:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  const {branchId}=await (await page.request.get('/api/auth/me')).json();
  const name='Guided Stripe currency readiness';
  const checked=async(response:APIResponse,status=200)=>{
    expect(response.status(),await response.text()).toBe(status);
    return response.json();
  };
  const post=async(path:string,data?:object,status=200)=>checked(await page.request.post(path,{headers,data}),status);
  const control=async(data:object)=>checked(await page.request.post('/__test__/control',{
    headers:{...headers,authorization:'Bearer '+testToken},data,
  }));
  try {
    await control({paymentChargesEnabled:true,paymentCurrencies:['USD','EUR']});
    const campaign=await post('/api/campaigns',{branchId,name,routingMethod:'MANUAL'},201);
    const path='/api/campaigns/'+campaign.id;
    await checked(await page.request.patch(path,{headers,data:{version:1,name,
      sourceKind:'MANUAL',routingMethod:'MANUAL',messagingEnabled:false,aiEnabled:false,paymentWorkflow:'TEST'}}));
    const connection=await post('/api/payments/connections',{name:'Stripe currency readiness',provider:'STRIPE',
      config:{mode:'TEST'},credentials:{apiKey:'rk_test_'+'GuidedCurrencySynthetic'.repeat(3)}},201);
    const root='/api/payments/connections/'+connection.id;
    const refresh=()=>post(root+'/test',{version:1,inspectOptions:true});
    await refresh();
    const hook=await post(root+'/webhooks',{connectionVersion:1,reason:'Synthetic trusted callbacks'},201);
    const webhook=root+'/webhooks/'+hook.id,secret='whsec_'+'GuidedCurrencySynthetic'.repeat(3);
    await post(webhook+'/configure',{version:1,endpointId:'we_GuidedCurrencySynthetic',signingSecret:secret,reason:'Synthetic callback setup'});
    await post(webhook+'/test',{version:2,connectionVersion:1});
    const now=Math.floor(Date.now()/1000);
    const payload=JSON.stringify({id:'evt_GuidedCurrencySynthetic',object:'event',livemode:false,type:'checkout.session.expired',created:now,
      data:{object:{id:'cs_test_GuidedCurrencySynthetic',object:'checkout.session'}}});
    const signature='t='+now+',v1='+createHmac('sha256',secret).update(now+'.'+payload).digest('hex');
    await checked(await page.request.post(new URL(hook.callback_url).pathname,{data:payload,
      headers:{...headers,'content-type':'application/json','stripe-signature':signature}}));
    const method={branchId,connectionId:connection.id,name:'USD test payment',
      active:true,currencies:['USD'],campaigns:{mode:'SELECTED',ids:[campaign.id]},agents:{mode:'ALL',ids:[]},reason:'Enable the test payment method'};
    await post('/api/payments/methods',method,201);

    await page.getByRole('button',{name:'Campaigns',exact:true}).click();
    await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
    await (await campaignRow(page,name)).getByRole('button',{name:'Details',exact:true}).click();
    await page.getByRole('button',{name:'Guided campaign setup',exact:true}).click();
    const guide=page.locator('[data-campaign-guide]');
    await guide.getByRole('button',{name:'Review and activate',exact:true}).click();
    const activate=page.getByRole('button',{name:'Activate',exact:true});
    await expect(activate).toBeEnabled();

    await control({paymentCurrencies:['EUR']});
    await refresh();
    const rejection=page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith(path+'/activate'));
    await activate.click();
    expect((await rejection).status()).toBe(409);
    const reason=page.getByText('Configured payment currencies are incompatible with current provider options',{exact:true});
    await expect(reason).toBeVisible();
    await expect(activate).toBeDisabled();
    await guide.getByRole('button',{name:'Payment',exact:true}).click();
    await expect(page.locator('[data-campaign-payment-readiness]').getByText('Configured payment currencies are incompatible with current provider options',{exact:true})).toBeVisible();

    await post('/api/payments/methods',{ ...method,name:'EUR test payment',currencies:['EUR'] },201);
    await guide.getByRole('button',{name:'Review and activate',exact:true}).click();
    await expect(activate).toBeEnabled();
    await activate.click();
    await expect(page.getByRole('button',{name:'Deactivate',exact:true})).toBeVisible();
  } finally { await control({paymentChargesEnabled:false,paymentCurrencies:['USD','EUR']}); }
});
