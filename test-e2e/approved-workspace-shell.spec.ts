import {expect, test} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {login} from './returning-conversation-fixture.js';

test('legacy System appearance resolves once and the direct toggle persists', async ({page}) => {
  await page.emulateMedia({colorScheme:'dark', reducedMotion:'reduce'});
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('lop-appearance', 'system'));
  await page.reload();
  await page.getByRole('combobox', {name:'Language'}).selectOption('en');
  const toggle = page.getByRole('button', {name:/^Appearance:/});
  await expect(toggle).toHaveAccessibleName('Appearance: Dark');
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await toggle.press('Enter');
  await expect(toggle).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-appearance', 'light');
  await expect(page.getByRole('menu', {name:'Appearance'})).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('button', {name:'Appearance: Light'})).toHaveAttribute('aria-pressed', 'false');
});

test('Agent primary shortcuts and account actions stay in their approved locations', async ({page}) => {
  const {password} = JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  const feedRequests: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/notifications') feedRequests.push(request.url());
  });
  await login(page, 'agent@browser.test', password);
  const primary = page.locator('.sidebar nav');
  await expect(primary.getByRole('button')).toHaveCount(5);
  await expect(primary.getByRole('button',{name:'My performance',exact:true})).toBeVisible();
  await expect(primary.getByRole('button',{name:'AI Assistant',exact:true})).toBeVisible();
  await expect(page.locator('.workspace-topbar .account-avatar, .sidebar .account-avatar')).toHaveCount(0);
  expect(feedRequests).toHaveLength(0);
  const bell=page.getByRole('button',{name:'Open notification center',exact:true});
  await bell.click();
  const popover = page.getByRole('region',{name:'Recent notifications'});
  await expect(popover).toBeVisible();
  await expect.poll(() => feedRequests.length).toBe(1);
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
  await expect(popover).toHaveCount(0);
  await page.getByRole('button',{name:'Account menu'}).click();
  await page.getByRole('button',{name:'My account',exact:true}).click();
  await expect(page.getByRole('heading',{name:'My account',level:1})).toBeVisible();
});
