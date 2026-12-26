import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { login } from './returning-conversation-fixture.js';
import { openFixtureLead } from './fixture-lead.js';
import { visitWorkspace } from './workspace-navigation.js';

const fixture=async()=>JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;leadId:string};

test('A part whose files cannot be loaded leaves the rest of the page and its unsaved text',async({page})=>{
  const {password,leadId}=await fixture();
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  await openFixtureLead(page,leadId,'Browser Customer');
  const text='Kept draft '+randomUUID(),note=page.getByRole('textbox',{name:'Internal note',exact:true});
  await note.fill(text);
  // After an update the old files are gone from the server while this page is still open.
  await page.route('**/assets/LeadQualification-*',route=>route.fulfill({status:404,body:''}));
  await page.getByRole('tab',{name:'Qualification',exact:true}).click();
  const failed=page.locator('[data-part-failed]');
  await expect(failed).toContainText('This part could not be shown.');
  await expect(page.getByRole('tab',{name:'Overview',exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'Overview',exact:true}).click();
  await expect(note).toHaveValue(text);

  await note.fill('');
  await page.route('**/assets/AnalyticsWorkspace-*',route=>route.fulfill({status:404,body:''}));
  await visitWorkspace(page,'Analytics');
  await expect(failed).toBeVisible();
  await visitWorkspace(page,'Leads');
  await expect(failed).toHaveCount(0);
  await expect(page.locator('[data-lead-row]').first()).toBeVisible();

  await page.unrouteAll();
  await visitWorkspace(page,'Analytics');
  await failed.getByRole('button',{name:'Reload the page',exact:true}).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  await visitWorkspace(page,'Analytics');
  await expect(page.locator('main').last()).toContainText('Report');
  await expect(failed).toHaveCount(0);
});
