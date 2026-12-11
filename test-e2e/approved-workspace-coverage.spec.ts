import {expect, test} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {headers,login} from './returning-conversation-fixture.js';

const screens=process.env.FULL_UX_SCREEN_DIR;

test('Role workspaces preserve scoped navigation, layout and working drill-downs',async({browser})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  if(screens)await mkdir(screens,{recursive:true});
  const pages=await Promise.all(['manager','agent','admin'].map(async name=>{
    const context=await browser.newContext({viewport:{width:1440,height:1000},
      reducedMotion:'reduce',colorScheme:'light',extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
    return {name,context,page:await context.newPage()};
  }));
  const [manager,agent,admin]=pages.map(item=>item.page);
  const errors:string[]=[];
  try{
    await Promise.all(pages.map(async item=>{
      item.page.on('pageerror',error=>errors.push(error.message));
      await login(item.page,item.name+'@browser.test',password);
      await expect(item.page.locator('[data-dashboard-metric="newToday"]')).toBeVisible();
    }));
    const scope=(await (await manager!.request.get('/api/auth/me')).json()).branchId;
    const agentId=(await (await agent!.request.get('/api/auth/me')).json()).id;
    const campaigns=await (await manager!.request.get('/api/campaigns')).json();
    const campaign=campaigns.items.find((item:{name:string})=>item.name==='Browser Campaign');
    const contacts=['Maya Haddad','Karim Mansour','Leila Rahman'];
    for(const [index,name] of contacts.entries()){
      const response=await manager!.request.post('/api/leads',{headers,data:{branchId:scope,campaignId:campaign.id,
        contact:{name,email:randomUUID()+'@preview.example.test'}}});
      expect(response.status(),await response.text()).toBe(201);
      if(index===0){
        const {id}=await response.json();
        const lead=await (await manager!.request.get('/api/leads/'+id)).json();
        const assignment=await manager!.request.post('/api/leads/'+id+'/assignment',{headers,
          data:{agentId,version:lead.lead.version,reason:'Synthetic visual verification'}});
        expect(assignment.ok(),await assignment.text()).toBeTruthy();
        const dueAt=new Date(Date.now()+3600_000).toISOString();
        const task=await agent!.request.post('/api/leads/'+id+'/followups',{headers,
          data:{dueAt,priority:'HIGH',note:'Confirm preferred appointment time'}});
        expect(task.status(),await task.text()).toBe(201);
      }
    }
    const nav=(page:typeof manager)=>page!.locator('.sidebar nav');
    await expect(nav(manager).getByRole('button')).toHaveCount(8);
    await expect(nav(agent).getByRole('button')).toHaveCount(5);
    await expect(nav(admin).getByRole('button')).toHaveCount(7);
    await manager!.getByRole('button',{name:'Refresh dashboard',exact:true}).click();
    await expect(manager!.locator('.dashboard-data').getByRole('button',{name:contacts[0],exact:true}).first()).toBeVisible();
    if(screens)await manager!.screenshot({path:join(screens,'manager-en-light.png'),fullPage:true,animations:'disabled'});
    await manager!.locator('[data-dashboard-metric=unassigned]').first().click();
    await expect(manager!.locator('[data-workspace=leads]')).toBeVisible();
    await expect(manager!.locator('.lead-quick-views').getByRole('button',{name:'Unassigned',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(manager!.locator('.lead-pagination')).toContainText('Matching leads');
    await expect(manager!.getByRole('row').filter({hasText:contacts[0]})).toHaveCount(0);
    await expect(manager!.getByRole('row').filter({hasText:contacts[1]})).toBeVisible();
    if(screens)await manager!.screenshot({path:join(screens,'manager-leads-filtered.png'),animations:'disabled'});
    const search=manager!.getByRole('textbox',{name:'Name, phone, email or lead ID'});
    await search.fill(contacts[1]!);
    await expect(manager!.locator('.lead-pagination')).toContainText(/Matching leads · 1/);
    await manager!.getByRole('row').filter({hasText:contacts[1]}).getByRole('button',{name:'Details',exact:true}).click();
    await expect(manager!.getByRole('tab',{name:'Overview'})).toBeVisible();
    await manager!.getByRole('tab',{name:'Overview'}).press('ArrowRight');
    await expect(manager!.getByRole('tab',{name:'Conversations'})).toHaveAttribute('aria-selected','true');
    await expect(manager!.getByRole('tab',{name:'Conversations'})).toBeFocused();
    if(screens)await manager!.screenshot({path:join(screens,'manager-lead-conversations.png'),animations:'disabled'});
    await nav(manager).getByRole('button',{name:'Branch dashboard',exact:true}).click();
    const pending=manager!.waitForResponse(r=>new URL(r.url()).pathname==='/api/leads'&&new URL(r.url()).searchParams.get('pendingPayment')==='YES');
    await manager!.locator('[data-dashboard-metric=pendingPayment]').click();
    const pendingResponse=await pending;
    expect(pendingResponse.ok()).toBe(true);
    expect(new URL(pendingResponse.url()).searchParams.get('paymentMode')).toBe('LIVE');
    await expect(manager!.locator('.lead-query-panel')).toContainText('Payment pending');
    await nav(manager).getByRole('button',{name:'Branch dashboard',exact:true}).click();
    const alerts=manager!.waitForResponse(r=>new URL(r.url()).pathname==='/api/integrations'&&new URL(r.url()).searchParams.get('alertsOnly')==='true');
    await manager!.locator('[data-dashboard-metric=integrationAlerts]').click();
    expect((await alerts).ok()).toBe(true);
    await expect(manager!.getByRole('button',{name:'Connections with alerts',exact:true})).toHaveAttribute('aria-pressed','true');
    await agent!.getByRole('button',{name:'Refresh dashboard',exact:true}).click();
    await agent!.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');
    await agent!.setViewportSize({width:390,height:844});
    await expect(agent!.locator('html')).toHaveAttribute('dir','rtl');
    await expect(agent!.locator('[data-dashboard]')).toContainText(contacts[0]!);
    expect(await agent!.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
    if(screens)await agent!.screenshot({path:join(screens,'agent-ar-mobile.png'),fullPage:true,animations:'disabled'});
    const mobile=agent!.getByRole('button',{name:'قائمة التنقل'});
    await mobile.click();
    await expect(nav(agent).getByRole('button',{name:'مهامي'})).toBeVisible();
    await agent!.keyboard.press('Escape');
    await expect(mobile).toBeFocused();
    await admin!.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');
    const appearance=admin!.getByRole('button',{name:/^Apparence/});
    if(await appearance.getAttribute('aria-pressed')!=='true')await appearance.click();
    await expect(admin!.locator('html')).toHaveAttribute('data-appearance','dark');
    await expect(admin!.getByRole('heading',{name:'Tableau de l’organisation',exact:true})).toBeVisible();
    if(screens)await admin!.screenshot({path:join(screens,'super-admin-fr-dark.png'),fullPage:true,animations:'disabled'});
    const collapse=admin!.locator('.sidebar-heading').getByRole('button',{name:'Menu compact'});
    await collapse.click();
    await expect(admin!.locator('.app-shell')).toHaveAttribute('data-compact','true');
    await admin!.evaluate(()=>window.scrollTo(0,250));
    await expect(admin!.locator('.workspace-topbar')).toHaveAttribute('data-stuck','true');
    expect(errors).toEqual([]);
  }finally{await Promise.all(pages.map(item=>item.context.close()));}
});
