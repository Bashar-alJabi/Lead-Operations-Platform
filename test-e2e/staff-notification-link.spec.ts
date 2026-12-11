import { expect,test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { headers,login } from './returning-conversation-fixture.js';

test('A staff notification link resumes after sign-in and opens only the assigned Lead',async({browser,page})=>{
  const {password,testToken}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8'));
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  const {branchId}=await (await page.request.get('/api/auth/me')).json();
  const {items}=await (await page.request.get('/api/users')).json();
  const userId=items.find((user:{email:string})=>user.email==='agent@browser.test').id as string;
  const campaign=await page.request.post('/api/campaigns',{headers,data:{branchId,name:'Secure staff link',routingMethod:'MANUAL'}});
  expect(campaign.status()).toBe(201);
  const {id:campaignId}=await campaign.json();
  expect((await page.request.post(`/api/campaigns/${campaignId}/activate`,{headers})).status()).toBe(200);
  const lead=await page.request.post('/api/leads',{headers,data:{branchId,campaignId,contact:{name:'Secure link Lead',phone:'+15559900467'}}});
  expect(lead.status()).toBe(201);
  const {id:leadId}=await lead.json();
  expect((await page.request.post(`/api/leads/${leadId}/assignment`,{headers,data:{version:1,agentId:userId,reason:'Scoped link browser fixture'}})).status()).toBe(200);
  const feed=await (await page.request.get('/api/notifications?language=en&limit=50')).json();
  const eventId=feed.items.find((row:{leadId:string;eventType:string})=>row.leadId===leadId&&row.eventType==='LEAD_ASSIGNED').id;
  const minted=await page.request.post('/__test__/notification-link',{headers:{...headers,authorization:'Bearer '+testToken},data:{eventId,userId}});
  expect(minted.status()).toBe(200);
  const {token}=await minted.json();
  const agent=await browser.newPage({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
  try{
    await agent.goto('/#notice='+token);
    await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
    await agent.getByLabel('Email',{exact:true}).fill('agent@browser.test');
    await agent.getByLabel('Password',{exact:true}).fill(password);
    await agent.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(agent.getByRole('tab',{name:'Overview',exact:true})).toBeVisible();
    await expect(agent.getByText('Secure link Lead',{exact:true}).first()).toBeVisible();
    expect(new URL(agent.url()).hash).toBe('');
    await expect.poll(async()=> (await (await agent.request.get('/api/notifications?link='+token)).json()).items[0].isRead).toBe(true);

    await page.goto('/#notice='+token);
    await expect(page.getByRole('alert')).toContainText('no longer available to your account');
    await expect(page.getByRole('tab',{name:'Overview',exact:true})).toHaveCount(0);
    expect((await page.request.post(`/api/leads/${leadId}/assignment`,{headers,data:{version:2,agentId:null,reason:'Verify reassignment fences the link'}})).status()).toBe(200);
    await agent.goto('/#notice='+token);
    await expect(agent.getByRole('alert')).toContainText('no longer available to your account');
  }finally{await agent.close();}
});
