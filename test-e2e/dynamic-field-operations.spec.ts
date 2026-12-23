import { visitWorkspace } from './workspace-navigation.js';
import {expect,test} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {headers,login} from './returning-conversation-fixture.js';

test('Saved search and Operations Assistant recheck permissions for current campaign fields',async({browser})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  const mc=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
  const ac=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
  try {
    const manager=await mc.newPage(),agent=await ac.newPage();
    await login(manager,'manager@browser.test',password);
    await login(agent,'agent@browser.test',password);
    const {id:agentId,branchId}=await (await agent.request.get('/api/auth/me')).json();
    const created=await manager.request.post('/api/campaigns',{headers,data:{branchId,name:'Current field evidence campaign',routingMethod:'MANUAL'}});
    expect(created.status(),await created.text()).toBe(201);
    const {id:campaignId}=await created.json();
    const options={active:true,position:0,visibleToAgent:true,editableByAgent:false,visibleToManager:true,editableByManager:true,
      showInTable:true,showInDetails:true,filterable:true,usableByAutomation:false,usableByAi:false};
    const field=async(key:string,label:string,requiredStage:string,visibleToAgent=true)=>{
      const d=await manager.request.post('/api/fields',{headers,data:{scope:'CAMPAIGN',branchId,campaignId,
        key,label,fieldType:'TEXT',valueMode:'MANUAL',options:[],validation:{}}});
      expect(d.status(),await d.text()).toBe(201);
      const {id}=await d.json(),url=`/api/campaigns/${campaignId}/fields/${id}`;
      const b=await manager.request.put(url,{headers,data:{...options,requiredStage,visibleToAgent}});
      expect(b.status(),await b.text()).toBe(200);
      return {id,url};
    };
    const visible=await field('searchable','Current venue name','NONE');
    await field('needed','Availability for closing','CLOSE');
    await field('limited','Internal verification phrase','CLOSE',false);
    expect((await manager.request.post(`/api/campaigns/${campaignId}/activate`,{headers})).status()).toBe(200);
    const lead=await manager.request.post('/api/leads',{headers,data:{branchId,campaignId,
      contact:{name:'Current field customer',email:randomUUID()+'@browser.test'}}});
    expect(lead.status(),await lead.text()).toBe(201);
    const {id}=await lead.json();
    expect((await manager.request.post(`/api/leads/${id}/assignment`,{
      headers,data:{version:1,agentId,reason:'Browser field scope decision'},
    })).status()).toBe(200);
    expect((await manager.request.put(`/api/leads/${id}/fields/${visible.id}`,{
      headers,data:{value:'Unique programme at Atelier du Nord'},
    })).status()).toBe(200);
    await agent.reload();
    await visitWorkspace(agent,'Leads');
    const search=agent.locator('.lead-search-form');
    const row=agent.locator(`[data-lead-row="${id}"]`);
    await search.getByLabel('Name, phone, email or lead ID',{exact:true}).fill('atelier du nord');

    await expect(row).toContainText('Current field customer');
    await agent.getByRole('button',{name:'Saved views',exact:true}).click();
    await agent.locator('.saved-view-editor > summary').click();
    await agent.getByLabel('View name',{exact:true}).fill('Venue value search');
    await agent.getByRole('button',{name:'Save view',exact:true}).click();
    const saved=agent.locator('.saved-view-controls').getByRole('button',{name:'Venue value search',exact:true});
    await expect(saved).toBeVisible();
    expect((await manager.request.put(visible.url,{headers,data:{...options,requiredStage:'NONE',visibleToAgent:false,version:1}})).status()).toBe(200);
    await saved.click();
    await expect(row).toHaveCount(0);

    await visitWorkspace(agent,'Operations Assistant');
    const ops=agent.locator('[data-operations-facts]');
    await ops.getByRole('combobox',{name:'Supported questions',exact:true}).selectOption('LEAD_MISSING_DATA');
    await ops.getByRole('searchbox',{name:'Find a lead by name or phone',exact:true}).fill('Current field customer');
    await ops.getByRole('combobox',{name:'Lead',exact:true}).selectOption(id);
    await ops.getByRole('button',{name:'Show answer',exact:true}).click();
    const answer=ops.locator('[data-operations-missing-data]');
    await expect(answer).toContainText('Availability for closing');
    await expect(answer).toContainText('Your permissions prevent assessing some requirements.');
    await expect(answer).not.toContainText('Internal verification phrase');
    await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');
    await expect(answer).toContainText('Données manquantes du prospect');
    await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
    expect((await manager.request.post(`/api/leads/${id}/assignment`,{
      headers,data:{version:2,agentId:null,reason:'Withdraw current lead access'},
    })).status()).toBe(200);
    await ops.getByRole('button',{name:'Show answer',exact:true}).click();
    await expect(ops.getByRole('alert')).toContainText('No lead is available with that ID in your current scope.');
    await expect(answer).toHaveCount(0);
  }finally{await mc.close();await ac.close();}
});
