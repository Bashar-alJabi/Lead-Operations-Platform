import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { login } from './returning-conversation-fixture.js';
import { visitWorkspace } from './workspace-navigation.js';
import { openFixtureLead } from './fixture-lead.js';

const fixture=async()=>JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;leadId:string;conversationId:string};

test('Mobile analytics exposes results and the effective period before expanding filters',async({page})=>{
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',(await fixture()).password);
  await visitWorkspace(page,'Analytics');
  const panel=page.locator('[data-analytics-workspace]');
  const metric=panel.locator('[data-analytics-metric]').first();
  await expect(metric).toBeVisible();
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('html')).toHaveAttribute('dir','rtl');
  await expect(metric).toBeVisible();
  await page.evaluate(()=>window.scrollTo(0,0));
  const top=await metric.evaluate(e=>e.getBoundingClientRect().top+window.scrollY);
  console.log('analytics-ar-390 first metric y',top);
  await page.screenshot({path:'.local/e2e/remediation-analytics-ar.png'});
  expect(top).toBeLessThan(790);
  await expect(panel.locator('.analytics-report-criteria')).toBeInViewport();
  const toggle=panel.locator('[data-filter-toggle]');
  await toggle.press('Enter');
  await expect(toggle).toBeFocused();
  await expect(panel.locator('[data-analytics-filters]')).toBeVisible();
  await toggle.press('Space');
  await expect(panel.locator('[data-analytics-filters]')).toBeHidden();
  await expect(toggle).toBeFocused();
});

test('Keyboard stays on Lead tabs through first lazy load and disabled qualification has no incomplete result',async({page})=>{
  const f=await fixture();
  await login(page,'manager@browser.test',f.password);
  await openFixtureLead(page,f.leadId,'Browser Customer');
  const tabs=page.getByRole('tablist',{name:'Lead sections'});
  await tabs.getByRole('tab').first().focus();
  for(const name of ['Conversations','Follow-ups','Qualification','Payments and enrollment','Activity']){
    await page.keyboard.press('ArrowRight');
    const tab=tabs.getByRole('tab',{name,exact:true});
    await expect(tab).toHaveAttribute('aria-selected','true');
    const panel=page.getByRole('tabpanel',{name,exact:true});
    if(name==='Qualification'){
      await expect(panel.locator('[data-lead-qualification]')).toContainText('Qualification is disabled');
      await expect.soft(panel.locator('[data-qualification-result]')).toHaveCount(0,{timeout:1500});
    }
    await expect(panel).toBeVisible();
    await expect(tab).toBeFocused();
  }
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');
  await page.setViewportSize({width:390,height:844});
  const activity=page.getByRole('tab',{name:'سجل النشاط'});
  await activity.press('ArrowRight');
  await expect(page.getByRole('tab',{name:'الدفع والتسجيل'})).toBeFocused();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('Mobile conversation puts the message before optional controls while retaining role and reasons',async({page})=>{
  const f=await fixture();
  await login(page,'agent@browser.test',f.password);
  await openFixtureLead(page,f.leadId,'Browser Customer');
  await page.getByRole('tab',{name:'Conversations',exact:true}).click();
  await page.getByRole('button',{name:'View messages',exact:true}).click();
  const panel=page.locator('.conversation-panel');
  const message=panel.locator('.conversation-messages li').filter({hasText:'Customer content'});
  await expect(message).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  const toggle=panel.getByRole('button',{name:'Conversation actions',exact:true});
  await expect(toggle).toHaveAttribute('aria-expanded','false');
  await expect(panel.getByRole('cell',{name:'Staff active'})).toBeVisible();
  await expect(panel.locator('[data-conversation-close]')).toBeHidden();
  await panel.evaluate(e=>e.scrollIntoView({block:'start'}));
  await expect(message).toBeInViewport();
  await toggle.press('Enter');
  await expect(panel.locator('[data-conversation-close] button')).toBeDisabled();
  await expect(panel.getByLabel('Takeover reason',{exact:true})).toBeVisible();
  await toggle.press('Space');
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');
  await expect(panel.getByRole('cell',{name:'Suivi par un agent'})).toBeVisible();
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');
  await expect(panel.getByRole('cell',{name:'يتابعها الموظف'})).toBeVisible();
  await panel.evaluate(e=>e.scrollIntoView({block:'start'}));
  await expect(message).toBeInViewport();
  await page.screenshot({path:'.local/e2e/remediation-chat-ar.png'});
});

test('Authenticated analytics and conversation reads prevent storage',async({page})=>{
  await page.setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  const {password,leadId,conversationId}=await fixture();
  await login(page,'manager@browser.test',password);
  for(const path of ['/api/analytics/overview','/api/leads/'+leadId+'/conversations','/api/conversations/'+conversationId]){
    const response=await page.request.get(path);
    expect(response.status(),path).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-store');
  }
});
