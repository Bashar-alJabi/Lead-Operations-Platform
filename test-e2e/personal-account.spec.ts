import {expect,test,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {headers,login} from './returning-conversation-fixture.js';

async function openAccount(page:Page) {
  await page.getByRole('button',{name:'Account menu',exact:true}).click();
  await page.getByRole('button',{name:'My account',exact:true}).click();
  await expect(page.getByRole('heading',{name:'My account',level:1})).toBeVisible();
}

test('Personal appearance and language persist across browsers, and a session can be ended',async({browser,page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  const another=await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
  const device=await another.newPage();
  const email='second@browser.test';
  const preferencePath='/api/auth/account/preferences';
  await login(page,email,password);
  const baseline=(await (await page.request.get('/api/auth/me')).json()).preferences;
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
  try {
    await openAccount(page);
    await expect(page.locator('.personal-account-facts')).toContainText(email);
    await page.getByRole('navigation',{name:'My account',exact:true}).getByRole('button',{name:'Preferences',exact:true}).click();
    await page.getByRole('combobox',{name:'Interface language',exact:true}).selectOption('ar');
    await page.getByRole('radio',{name:'Dark',exact:true}).check();
    await page.locator('.personal-account').getByRole('button',{name:'Save',exact:true}).click();
    await expect(page.locator('html')).toHaveAttribute('lang','ar');
    await expect(page.locator('html')).toHaveAttribute('dir','rtl');
    await expect(page.locator('html')).toHaveAttribute('data-appearance','dark');
    expect(await (await page.request.get('/api/auth/me')).json()).toMatchObject({preferences:{locale:'ar',appearance:'dark'}});

    await device.goto('/');
    await device.locator('input[autocomplete=username]').fill(email);
    await device.locator('input[autocomplete=current-password]').fill(password);
    await device.locator('button.auth-submit').click();
    await expect(device.locator('.app-shell')).toBeVisible();
    await expect(device.locator('html')).toHaveAttribute('lang','ar');
    await expect(device.locator('html')).toHaveAttribute('data-appearance','dark');
    const sessions=(await (await device.request.get('/api/auth/account/sessions')).json()) as {items:{current:boolean;id:string}[]};
    const activeSession=sessions.items.find(item=>item.current);
    expect(activeSession).toBeTruthy();

    await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('en');
    await page.getByRole('navigation',{name:'My account',exact:true}).getByRole('button',{name:'Security',exact:true}).click();
    const row=page.locator(`[data-personal-session="${activeSession!.id}"]`);
    const end=row.getByRole('button',{name:'End session',exact:true});
    await end.click();
    await expect(row).toContainText('End this session?');
    await end.click();
    await expect(row).toHaveCount(0);
    expect((await device.request.get('/api/auth/me')).status()).toBe(401);
    expect((await page.request.get('/api/auth/me')).status()).toBe(200);
  }finally {
    await page.request.patch(preferencePath,{headers,data:{locale:baseline?.locale??'en',appearance:baseline?.appearance??'light'}});
    await another.close();
  }
});
