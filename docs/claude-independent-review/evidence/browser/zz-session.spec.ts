// Independent Claude Review evidence. What staff see after their session ends.
// Findings: CLAUDE-029. Tested revision: b43b29d. Archived copy with safety changes; read evidence/README.md first.
import {test} from '@playwright/test';
import {readFile,appendFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import postgres from 'postgres';
const log=(o:unknown)=>appendFile('../out/session.jsonl',JSON.stringify(o)+'\n');
test.setTimeout(90000);
test('session ends while working',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await page.goto('/');await page.waitForSelector('.auth-card');
  await page.locator('input[type=email]').fill('manager@browser.test');await page.locator('input[type=password]').fill(password);await page.locator('.auth-submit').click();
  await page.waitForSelector('.app-shell');
  await page.context().clearCookies();
  const count=await page.locator('.sidebar nav button').count();
  for(let i=0;i<Math.min(count,6);i++){const b=page.locator('.sidebar nav button').nth(i);if(!await b.isVisible())continue;const nav=(await b.innerText()).trim();await b.click();await page.waitForTimeout(900);
    await log({nav,signIn:await page.locator('.auth-card').count(),alerts:(await page.locator('[role=alert]').allInnerTexts()).slice(0,3)});}
  await page.screenshot({path:'../out/shots/session-ended.png'});
});
