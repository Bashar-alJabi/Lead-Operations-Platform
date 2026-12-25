import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { headers, login } from './returning-conversation-fixture.js';
import { openFixtureLead } from './fixture-lead.js';

const fixture=async()=>JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string;leadId:string};
const manager='manager@browser.test';
const own=async(page:Page)=>{await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});};
const endOnServer=async(page:Page)=>expect((await page.request.post('/api/auth/logout',{headers})).ok()).toBe(true);
async function writeNote(page:Page,leadId:string,text:string) {
  await openFixtureLead(page,leadId,'Browser Customer');
  const note=page.getByRole('textbox',{name:'Internal note',exact:true});
  await note.fill(text);
  return note;
}

test('After the session ends the same person signs in and finds unsaved text; nothing is sent twice',async({page})=>{
  const {password,leadId}=await fixture();
  await own(page);await login(page,manager,password);
  const text='Kept draft '+randomUUID(),note=await writeNote(page,leadId,text);
  await endOnServer(page);
  const saves:string[]=[];
  page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/notes'))saves.push(request.url());});
  await page.getByRole('button',{name:'Add note',exact:true}).click();
  const screen=page.locator('[data-session-ended]');
  await expect(screen).toBeVisible();
  await expect(note).toBeHidden(); // the workspace is not readable behind the screen
  await expect(screen.getByLabel('Account',{exact:true})).toHaveValue(manager);
  await expect(screen.getByLabel('Account',{exact:true})).toHaveAttribute('readonly','');
  await expect(screen.getByLabel('Password',{exact:true})).toBeFocused();
  await screen.getByLabel('Password',{exact:true}).fill('not the password at all');
  await screen.getByRole('button',{name:'Continue working',exact:true}).click();
  await expect(screen.getByRole('alert')).toHaveText('The email or password is not correct.');
  for(const width of [390,1280]) {
    await page.setViewportSize({width,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.screenshot({path:`.local/e2e/session-ended-${width}.png`});
  }
  await screen.getByLabel('Password',{exact:true}).fill(password);
  await screen.getByRole('button',{name:'Continue working',exact:true}).click();
  await expect(screen).toHaveCount(0);
  await expect(note).toHaveValue(text);
  await expect(page.getByRole('alert')).toContainText('did not run');
  expect(saves).toHaveLength(1);
  await page.getByRole('button',{name:'Add note',exact:true}).click();
  await expect(note).toHaveValue('');
  expect(saves).toHaveLength(2);
  expect(((await (await page.request.get(`/api/leads/${leadId}`)).text()).match(new RegExp(text,'g'))??[]).length).toBeLessThanOrEqual(1);
});

test('Another account on the same page never sees the text the previous person left',async({page})=>{
  const {password,leadId}=await fixture();
  await own(page);await login(page,manager,password);
  const text='Private draft '+randomUUID();await writeNote(page,leadId,text);
  await endOnServer(page);
  await page.getByRole('button',{name:'Add note',exact:true}).click();
  await page.getByRole('button',{name:'Use another account',exact:true}).click();
  await expect(page.locator('[data-session-ended]')).toHaveCount(0);
  await page.getByLabel('Email',{exact:true}).fill('second@browser.test');
  await page.getByLabel('Password',{exact:true}).fill(password);
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  expect(await page.evaluate(value=>[...document.querySelectorAll('textarea,input')].some(field=>(field as HTMLInputElement).value===value)||document.body.innerText.includes(value),text)).toBe(false);
});

test('Signing out or in from another tab reaches this one, and a different account there resets it',async({page})=>{
  const {password,leadId}=await fixture();
  await own(page);await login(page,manager,password);
  const text='Two tabs '+randomUUID(),note=await writeNote(page,leadId,text);
  const other=await page.context().newPage();
  await other.goto('/');await expect(other.locator('.app-shell')).toBeVisible();
  await other.locator('select').filter({has:other.locator('option[value="ar"]')}).first().selectOption('en');
  const signOut=async()=>{await other.getByRole('button',{name:'Account menu',exact:true}).click();await other.getByRole('button',{name:'Sign out',exact:true}).click();};
  await signOut();
  await expect(page.locator('[data-session-ended]')).toBeVisible();
  await login(other,manager,password);
  await expect(page.locator('[data-session-ended]')).toHaveCount(0);
  await expect(note).toHaveValue(text);
  await signOut();
  await expect(page.locator('[data-session-ended]')).toBeVisible();
  await login(other,'second@browser.test',password);
  await expect(page.locator('[data-session-ended]')).toHaveCount(0);
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('textarea')).toHaveCount(0);
  await other.close();
});

test('A damaged stored language still opens the platform, and the screen follows Arabic and French',async({page})=>{
  const {password}=await fixture();
  await own(page);
  await page.addInitScript(()=>{if(!sessionStorage.getItem('damaged')){localStorage.setItem('lop-locale','de');sessionStorage.setItem('damaged','1');}});
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang','ar');
  await login(page,manager,password);
  for(const [locale,title,theme,destination] of [['ar','انتهت جلستك','dark',1],['fr','Votre session a pris fin','light',0]] as const) {
    await page.locator('select').filter({has:page.locator('option[value="ar"]')}).first().selectOption(locale);
    await expect(page.locator('html')).toHaveAttribute('lang',locale);
    await endOnServer(page);
    await page.locator('.sidebar nav button').nth(destination).click();
    await expect(page.getByRole('heading',{name:title,exact:true})).toBeVisible();
    await page.evaluate(value=>{document.documentElement.dataset.appearance=value;},theme);
    await page.setViewportSize({width:390,height:844});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.screenshot({path:`.local/e2e/session-ended-${locale}.png`});
    await page.setViewportSize({width:1280,height:844});
    await page.locator('[data-session-ended] input[type=password]').fill(password);
    await page.locator('[data-session-ended] form button').click();
    await expect(page.locator('[data-session-ended]')).toHaveCount(0);
  }
  await page.locator('select').filter({has:page.locator('option[value="ar"]')}).first().selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang','en');
});
