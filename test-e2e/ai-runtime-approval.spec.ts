import { visitWorkspace } from './workspace-navigation.js';
import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { emptyAIOperationalConfig } from '../src/ai/operational-config.js';
import { campaignRow } from './campaign-table.js';
import { headers,login } from './returning-conversation-fixture.js';

test('AI runtime approval is campaign-scoped, explicit, versioned and revocable from the existing administration UI',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'admin@browser.test',password);
  const name='AI Runtime approval evidence';
  const branches=(await (await page.request.get('/api/branches')).json()).items as {name:string;id:string}[];
  const branchId=branches.find(branch=>branch.name==='Browser Branch')!.id;
  const campaign=await page.request.post('/api/campaigns',{headers,data:{branchId,name}});
  expect(campaign.status(),await campaign.text()).toBe(201);
  const {id:campaignId}=await campaign.json();
  const connected=await page.request.post('/api/ai/connections',{headers,data:{branchId,name:'Isolated approval connection',
    provider:'OPENAI',credential:'BrowserSyntheticAI_ApprovalOnly12345',reason:'Configure isolated approval fixture'}});
  expect(connected.status(),await connected.text()).toBe(201);
  const {id:connectionId}=await connected.json();
  const tested=await page.request.post('/api/ai/connections/'+connectionId+'/test',{headers,data:{version:1}});
  expect(tested.ok(),await tested.text()).toBeTruthy();
  expect((await tested.json()).state).toBe('VERIFIED');
  const profile=await page.request.post('/api/ai/profiles',{headers,data:{connectionId,name:'Approval summary',task:'SUMMARIZATION',
    modelId:'Browser-synthetic-model-a',maxOutputTokens:20000,reasoningEffort:'low',active:true,reason:'Allow scoped local inference'}});
  expect(profile.status(),await profile.text()).toBe(201);
  const config=emptyAIOperationalConfig();config.profiles.SUMMARIZATION=(await profile.json()).id;
  const root=`/api/ai/campaigns/${campaignId}`;
  const saved=await page.request.put(root+'/configuration',{headers,data:{version:0,definition:config,reason:'Select a scoped profile'}});
  expect(saved.status(),await saved.text()).toBe(200);

  await visitWorkspace(page,'Campaigns');
  await page.locator('.workspace-header').getByRole('button',{name:'Refresh',exact:true}).click();
  await (await campaignRow(page,name)).getByRole('button',{name:'Details',exact:true}).click();
  const panel=page.locator('[data-campaign-ai-runtime]');
  await expect(panel).toContainText('Isolated synthetic transport');
  await expect(panel).toContainText('Human Copilot · Approval inactive');
  // Each request reserves its full output limit, so the screen says how many requests an hour the budget really allows.
  await expect(panel).toContainText('Each request reserves up to 20,000 tokens, so this limit allows about 1 requests an hour.');
  await panel.getByLabel('Output tokens per hour').fill('100000');
  await expect(panel).toContainText('this limit allows about 5 requests an hour.');
  const future=new Date(Date.now()+8*3600000);
  const local=new Date(future.getTime()-future.getTimezoneOffset()*60000).toISOString().slice(0,16);
  await panel.getByLabel('Approval expires',{exact:true}).fill(local);
  await panel.getByLabel('Decision reason',{exact:true}).fill('Permit this synthetic Copilot connection only');
  await panel.getByRole('button',{name:'Approve inference',exact:true}).click();
  await expect(panel).toContainText('Human Copilot · Approval current');
  await expect(panel).toContainText('Operations analysis · Approval inactive');
  // The server rules for a pause are covered in the integration test; here only its presentation is checked.
  await page.route('**'+root+'/runtime',async route=>{const response=await route.fetch(),body=await response.json();
    body.items[0].pausedReason='AI_PROFILE_NOT_READY';await route.fulfill({response,json:body});},{times:1});
  await panel.getByRole('button',{name:'Refresh AI approvals',exact:true}).click();
  await expect(panel.locator('[data-reason="AI_PROFILE_NOT_READY"]')).toContainText('Paused now: The chosen AI model is not available now.');
  await expect(panel).toContainText('Human Copilot · Approval current');
  await panel.getByLabel('Decision reason',{exact:true}).fill('Withdraw this synthetic approval');
  await panel.getByRole('button',{name:'Revoke approval',exact:true}).click();
  await expect(panel).toContainText('Human Copilot · Approval inactive');
  const status=await page.request.get(root+'/runtime');
  expect((await status.json()).items.find((item:{capability:string})=>item.capability==='COPILOT')).toMatchObject({enabled:false,version:2,current:false});
});
