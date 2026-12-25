import { visitWorkspace } from './workspace-navigation.js';
import { verifyAccountMenu } from './account-menu.js';
import { test,expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { campaignRow } from './campaign-table.js';
import { said } from './wording.js';
test('Independent startup catalogs retain authorized branches and campaigns when Users network request fails, show failure and recover explicitly',async({ browser })=> {
  const fixture=JSON.parse(await readFile(resolve('.local/e2e/fixture.json'),'utf8')) as { password:string;leadId:string };
  const context=await browser.newContext({ extraHTTPHeaders:{ 'x-e2e-rate-scope':randomUUID() } }),page=await context.newPage();let fail=true;
  try {
    await page.route('**/api/users',async route=>{ if(fail)await route.abort('failed');else await route.continue(); });
    await page.route('**/api/campaigns', route => {
      const url = new URL(route.request().url());
      url.searchParams.set('limit','1');
      return route.continue({url:url.href});
    });
    await page.goto('/');await page.getByRole('combobox',{ name:'Language' }).selectOption('en');await page.getByLabel('Email',{ exact:true }).fill('admin@browser.test');await page.getByLabel('Password',{ exact:true }).fill(fixture.password);await page.getByRole('button',{ name:'Sign in',exact:true }).click();
    await verifyAccountMenu(page);await expect(page.getByRole('alert')).toContainText(said('NETWORK_UNREACHABLE'));
    await visitWorkspace(page,'Leads');
    const search=page.locator('.lead-search-form');
    await search.getByRole('textbox',{name:'Name, phone, email or lead ID',exact:true}).fill(fixture.leadId);

    const lead=page.locator(`[data-lead-row="${fixture.leadId}"]`);
    await expect(lead.getByRole('cell',{name:'Browser Campaign',exact:true})).toBeVisible();
    await visitWorkspace(page,'Branches');await expect(page.getByRole('row').filter({ hasText:'Browser Branch' })).toBeVisible();
    await visitWorkspace(page,'Campaigns');
    await expect(page.locator('[data-campaign-next-page]')).toBeVisible();
    await campaignRow(page,'Browser Campaign');
    await visitWorkspace(page,'Users');await expect(page.getByRole('cell',{ name:'admin@browser.test',exact:true })).toHaveCount(0);
    fail=false;
    const users=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/users');
    await page.locator('.workspace-header').getByRole('button',{ name:'Refresh',exact:true }).click();
    expect((await users).status()).toBe(200);await expect(page.getByRole('cell',{ name:'admin@browser.test',exact:true })).toBeVisible();await expect(page.getByRole('alert')).toHaveCount(0);
  }finally { await context.close(); }
});
