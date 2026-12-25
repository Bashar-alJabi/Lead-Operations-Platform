import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect,test,type Page } from '@playwright/test';
import { campaignRow } from './campaign-table.js';
import { headers, login } from './returning-conversation-fixture.js';
import { said } from './wording.js';

async function fixture() {
  return JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;leadId:string};
}

async function createCampaign(page:Page,branchId:string,name:string) {
  const draft=await page.request.post('/api/campaigns',{headers,data:{branchId,name,routingMethod:'MANUAL'}});
  expect(draft.status(),await draft.text()).toBe(201);
  return (await draft.json()).id as string;
}

test('Lead creation reaches campaigns past page 1 and discards fields from the former scope',async({page})=>{
  test.setTimeout(60_000);
  const {password}=await fixture();
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'admin@browser.test',password);
  const {items:branches}=await (await page.request.get('/api/branches')).json() as {items:{id:string;name:string}[]};
  const branch=branches.find(item=>item.name==='Browser Branch')!;
  const otherBranch=branches.find(item=>item.name==='Other Branch')!;
  const oldest=await createCampaign(page,branch.id,'Batch B older campaign');
  const field=await page.request.post('/api/fields',{headers,data:{scope:'CAMPAIGN',branchId:branch.id,campaignId:oldest,
    key:'batch_b_visible_field',label:'Batch B intake reference',fieldType:'TEXT',valueMode:'MANUAL',options:[],validation:{}}});
  expect(field.status(),await field.text()).toBe(201);
  const fieldId=(await field.json()).id;
  const bound=await page.request.put(`/api/campaigns/${oldest}/fields/${fieldId}`,{headers,data:{
    active:true,position:0,requiredStage:'LEAD_CREATION',visibleToAgent:false,editableByAgent:false,visibleToManager:true,
    editableByManager:true,showInTable:false,showInDetails:true,filterable:false,usableByAutomation:false,usableByAi:false,
  }});
  expect(bound.ok(),await bound.text()).toBe(true);
  const activate=async(id:string)=>{
    const active=await page.request.post(`/api/campaigns/${id}/activate`,{headers});
    expect(active.ok(),await active.text()).toBe(true);
  };
  await activate(oldest);
  let newest='';
  for(let i=1;i<=31;i++){newest=await createCampaign(page,branch.id,'Batch B newer '+i);await activate(newest);}
  await page.locator('.sidebar nav').getByRole('button',{name:'Operations',exact:true}).click();
  await page.getByRole('button',{name:'New lead',exact:true}).click();
  const form=page.locator('.form-panel');
  const branchPicker=form.getByRole('combobox',{name:'Branch',exact:true});
  await branchPicker.selectOption(branch.id);
  const picker=form.getByRole('combobox',{name:'Campaign',exact:true});
  await expect(form.getByRole('button',{name:'More campaigns',exact:true})).toBeVisible();
  await expect(picker.locator(`[value="${oldest}"]`)).toHaveCount(0);
  await form.getByRole('button',{name:'More campaigns',exact:true}).click();
  await expect(picker.locator(`[value="${oldest}"]`)).toHaveCount(1);
  await form.getByLabel('Contact',{exact:true}).fill('Batch B synthetic contact');
  await form.getByLabel('Phone',{exact:true}).fill('+12025550183');
  const delayedPath=`**/api/campaigns/${newest}/manual-intake-fields`;
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await page.route(delayedPath,async route=>{
    await gate;
    await route.fulfill({json:{ready:true,items:[{field_id:randomUUID(),label:'Stale response',field_type:'TEXT',options:[],validation:{}}]}}).catch(()=>{});
  });
  try {
    const started=page.waitForRequest(delayedPath);
    await picker.selectOption(newest);
    await started;
    await expect(form.getByRole('button',{name:'Save',exact:true})).toBeDisabled();
    await picker.selectOption(oldest);
    await expect(form.getByLabel('Batch B intake reference *',{exact:true})).toBeVisible();
    release();
    await expect(form.getByText('Stale response')).toHaveCount(0);
    await branchPicker.selectOption(otherBranch.id);
    await expect(picker).toHaveValue('');
    await expect(form.getByLabel('Batch B intake reference *',{exact:true})).toHaveCount(0);
    await expect(form.getByLabel('Contact',{exact:true})).toHaveValue('Batch B synthetic contact');
    await branchPicker.selectOption(branch.id);
    await form.getByLabel('Search manual intake campaigns').fill('Batch B older');
    await expect(picker.locator(`[value="${oldest}"]`)).toHaveCount(1);
    await picker.selectOption(oldest);
    await form.getByLabel('Batch B intake reference *',{exact:true}).fill('synthetic reference');
    const created=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/leads');
    await form.getByRole('button',{name:'Save',exact:true}).click();
    const response=await created;
    expect(response.status(),await response.text()).toBe(201);
    await expect(form).toHaveCount(0);
    const filters=page.locator('.lead-query-panel');
    await filters.getByRole('button',{name:'Search campaigns',exact:true}).click();
    await filters.getByRole('searchbox',{name:'Search campaigns',exact:true}).fill('Batch B older');
    const campaignFilter=filters.getByRole('combobox',{name:'Campaign',exact:true});
    await campaignFilter.selectOption(oldest);
    await expect(page.getByRole('row').filter({hasText:'Batch B synthetic contact'})).toBeVisible();
  } finally {release();}
});

test('Follow-up scheduling uses one campaign instant across browser timezones',async({browser})=>{
  const {password,leadId}=await fixture();
  const dueTimes:string[]=[];
  for (const timezoneId of ['Asia/Tokyo','America/Los_Angeles']) {
    const context=await browser.newContext({timezoneId,extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
    try {
      const page=await context.newPage();
      await login(page,'manager@browser.test',password);
      await page.locator('.sidebar nav').getByRole('button',{name:'Leads',exact:true}).click();
      const search=page.locator('.lead-search-form');
      await search.getByLabel('Name, phone, email or lead ID',{exact:true}).fill(leadId);
      await page.locator(`[data-lead-row="${leadId}"]`).getByRole('button',{name:'Details',exact:true}).click();
      await page.getByRole('tab',{name:'Follow-ups',exact:true}).click();
      const panel=page.getByRole('heading',{name:'Follow-ups',exact:true}).locator('..');
      const form=panel.locator('form').first();
      const note='Synthetic timezone '+timezoneId;
      const route=`/api/leads/${leadId}/followups`;
      await form.getByLabel('Due at',{exact:true}).fill('2031-02-20T15:15');
      await form.getByLabel('Task details',{exact:true}).fill(note);
      const created=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname===route);
      await form.getByRole('button',{name:'Create follow-up',exact:true}).click();
      const response=await created;
      expect(response.status(),await response.text()).toBe(201);
      const {id}=await response.json();
      const lookup=async()=>((await (await page.request.get(route)).json()).items as {id:string;due_at:string}[]).find(row=>row.id===id)!.due_at;
      dueTimes.push(await lookup());
      const row=panel.getByRole('row').filter({hasText:note});
      await row.getByRole('button',{name:'Edit',exact:true}).click();
      const dialog=page.getByRole('dialog',{name:'Edit follow-up'});
      await expect(dialog.getByLabel('Due at',{exact:true})).toHaveValue('2031-02-20T15:15');
      await dialog.getByRole('textbox',{name:'Task details',exact:true}).fill(note+' updated');
      const updated=page.waitForResponse(r=>r.request().method()==='PATCH'&&r.url().endsWith('/api/followups/'+id));
      await dialog.getByRole('button',{name:'Save',exact:true}).click();
      const patch=await updated;
      expect(patch.ok(),await patch.text()).toBe(true);
      expect(patch.request().postDataJSON()).not.toHaveProperty('dueLocal');
      expect(await lookup()).toBe(dueTimes.at(-1));
    } finally {await context.close();}
  }
  expect(dueTimes[0]).toBe(dueTimes[1]);
});

test('Missing campaign sender shows localized next steps to the branch manager',async({page})=>{
  const {password}=await fixture();
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'other@browser.test',password);
  const {branchId}=await (await page.request.get('/api/auth/me')).json();
  const name='Synthetic missing sender';
  await createCampaign(page,branchId,name);
  await page.getByRole('button',{name:'Campaigns',exact:true}).click();
  await page.getByRole('button',{name:'Refresh',exact:true}).click();
  await (await campaignRow(page,name)).getByRole('button',{name:'Details',exact:true}).click();
  const state=page.locator('[data-sender-readiness]');
  for(const [language,action] of [['en','Open Messaging setup'],['fr','Ouvrir la messagerie'],['ar','فتح إعدادات المراسلة']]) {
    await page.getByRole('combobox',{name:'Language',exact:true}).selectOption(language!);
    await expect(state.getByRole('button',{name:action,exact:true})).toBeVisible();
    await expect(state).not.toContainText(said('NO_SENDER'));
  }
  await state.getByRole('button',{name:'فتح إعدادات المراسلة',exact:true}).click();
  await expect(page.getByRole('heading',{name:'اتصالات الرسائل',exact:true})).toBeVisible();
});
