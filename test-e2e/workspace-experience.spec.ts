import { verifyAccountMenu } from './account-menu.js';
import {expect,test} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {login} from './returning-conversation-fixture.js';

test('Appearance is applied before sign-in, persists, and stays explicit after system changes',async({page})=>{
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});
  await page.goto('/');
  await page.getByRole('combobox',{name:'Language'}).selectOption('en');
  const appearance=page.getByRole('button',{name:/^Appearance:/});
  await expect(page.getByRole('menu',{name:'Appearance'})).toHaveCount(0);
  const background=()=>page.locator('html').evaluate(element=>getComputedStyle(element).backgroundColor);
  await expect(appearance).toHaveAccessibleName('Appearance: Light');
  const light=await background();
  expect(light).toBe('rgb(234, 234, 244)');
  await appearance.press('Enter');
  await expect(appearance).toHaveAttribute('aria-pressed','true');
  await expect(appearance).toBeFocused();
  await expect(page.locator('html')).toHaveAttribute('data-appearance','dark');
  await expect.poll(background).not.toEqual(light);
  const dark=await background();
  expect(dark).toBe('rgb(16, 13, 28)');
  await page.reload();
  await expect(appearance).toHaveAccessibleName('Appearance: Dark');
  await expect.poll(background).toBe(dark);
  await appearance.press('Space');
  await expect(appearance).toBeFocused();
  await expect(appearance).toHaveAttribute('aria-pressed','false');
  await expect.poll(background).toBe(light);
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
  await expect.poll(background).toBe(light);
  await expect(page.locator('.auth-card').getByRole('button',{name:'Sign in',exact:true})).toBeVisible();
});

test('V5 frame and operational dashboard retain their light and dark visual structure',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.setViewportSize({width:1440,height:1000});
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'agent@browser.test',password);
  await page.locator('.sidebar').getByRole('button',{name:'Dashboard',exact:true}).click();
  const appearance=page.getByRole('button',{name:/^Appearance:/});
  const variants=[
    {name:'Light',canvas:'rgb(248, 248, 252)',sidebar:'rgb(247, 246, 251)'},
    {name:'Dark',canvas:'rgb(23, 20, 35)',sidebar:'rgb(20, 16, 33)'},
  ];
  for(const variant of variants){
    if(await appearance.getAttribute('aria-label')!=='Appearance: '+variant.name)await appearance.click();
    await expect(appearance).toHaveAccessibleName('Appearance: '+variant.name);
    await expect(page.locator('.workspace-frame')).toHaveCSS('background-color',variant.canvas);
    await expect(page.locator('.sidebar')).toHaveCSS('background-color',variant.sidebar);
    await expect(page.locator('.sidebar')).toHaveCSS('width','226px');
    await expect(page.locator('.dashboard-headline [data-dashboard-metric]')).toHaveCount(4);
    await expect(page.locator('.dashboard-focus .workflow-motif li')).toHaveCount(3);
  }
  await page.getByRole('button',{name:'Open notification center',exact:true}).click();
  await page.getByRole('button',{name:'View all notifications',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Notifications',level:1})).toBeVisible();
});

test('Arabic typography loads locally and the top bar closes its upper edges while scrolling',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await page.setViewportSize({width:1440,height:676});
  await page.emulateMedia({reducedMotion:'reduce'});
  await login(page,'admin@browser.test',password);
  const language=page.getByRole('combobox',{name:'Language',exact:true});
  await language.selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir','rtl');
  const font=await page.evaluate(async()=>{
    const faces=await document.fonts.load('600 16px "IBM Plex Sans Arabic"','إدارة الفرص');
    return {loaded:faces.some(face=>face.status==='loaded'),family:getComputedStyle(document.body).fontFamily};
  });
  expect(font.loaded).toBe(true);
  expect(font.family).toContain('IBM Plex Sans Arabic');
  await expect(page.locator('main h1')).toHaveCSS('font-family',/^Alexandria,/);
  expect(await page.evaluate(async()=>{
    const faces=await document.fonts.load('700 28px Alexandria','إدارة الفرص');
    return faces.some(face=>face.status==='loaded');
  })).toBe(true);

  const topbar=page.locator('.workspace-topbar');
  await expect(topbar).toHaveAttribute('data-stuck','false');
  await page.evaluate(()=>window.scrollTo(0,420));
  await expect(topbar).toHaveAttribute('data-stuck','true');
  await expect(topbar).toHaveCSS('border-top-right-radius','0px');
  expect((await topbar.boundingBox())?.y).toBe(0);
  await page.evaluate(()=>window.scrollTo(0,0));
  await expect(topbar).toHaveAttribute('data-stuck','false');

  await page.setViewportSize({width:320,height:740});
  await expect(page.getByRole('button',{name:'قائمة التنقل'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
});

test('V5 shares spacing and Light action contrast across forms, menus and navigation',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await page.setViewportSize({width:1440,height:890});
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'});
  await login(page,'admin@browser.test',password);
  await page.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');

  const nav=page.locator('.sidebar nav');
  const switcher=page.locator('.workspace-controls .appearance-trigger');
  if(await switcher.getAttribute('aria-pressed')==='true')await switcher.click();
  await expect(page.locator('html')).toHaveAttribute('data-appearance','light');
  const leads=nav.getByRole('button',{name:'Opérations',exact:true});
  await leads.click();
  await expect(leads).toHaveCSS('color','rgb(255, 255, 255)');
  await leads.hover();
  await expect(leads).toHaveCSS('color','rgb(255, 255, 255)');
  await expect(page.getByRole('button',{name:'Nouveau prospect',exact:true})).toHaveCSS('color','rgb(255, 255, 255)');
  await expect(page.locator('main h1')).toHaveCSS('font-family',/^"Plus Jakarta Sans",/);
  await expect(page.locator('.lead-search-form label').first()).toHaveCSS('font-family',/^Manrope,/);
  await expect(page.locator('.lead-search-form label').first()).toHaveCSS('gap','8px');
  expect(await page.evaluate(async()=>{
    const faces=await document.fonts.load('700 28px "Plus Jakarta Sans"','Œuvre et échéance');
    return faces.some(face=>face.status==='loaded');
  })).toBe(true);

  const group=nav.locator('.nav-group+.nav-group').first();
  await expect(group).toHaveCSS('border-block-start-width','1px');
  await expect(group.locator('p')).toBeVisible();
  await page.locator('.desktop-collapse').click();
  await expect(group.locator('p')).toBeHidden();
  await expect(group).toHaveCSS('border-block-start-width','1px');

  const appearance=page.locator('.workspace-controls .appearance-trigger');
  await appearance.click();
  await expect(appearance).toHaveAttribute('aria-pressed','true');
  await expect(appearance).toBeFocused();
  await expect(page.getByRole('menu',{name:'Apparence'})).toHaveCount(0);
  await expect(appearance.locator('.appearance-icon')).toBeVisible();
  await expect(leads).toHaveCSS('color','rgb(36, 16, 68)');
  await nav.getByRole('button',{name:'Gouvernance',exact:true}).click();
  await expect(page.locator('[data-automation-processing]>label+button')).toHaveCSS('margin-block-start','12px');
});

test('Accessible quick navigation follows role scope and remains usable in Arabic on mobile',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'agent@browser.test',password);
  const menu=page.getByRole('button',{name:'Jump to a workspace',exact:true});
  await menu.click();
  const dialog=page.getByRole('dialog',{name:'Jump to a workspace'});
  const search=dialog.getByRole('searchbox',{name:'Jump to a workspace'});
  await expect(search).toBeFocused();
  await expect(dialog.getByRole('button',{name:/Payment setup|Audit|Users/})).toHaveCount(0);
  await search.fill('Dashboard');
  await search.press('ArrowDown');
  const dashboard=dialog.getByRole('button',{name:/Dashboard/});
  await expect(dashboard).toBeFocused();
  await dashboard.press('Enter');
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('heading',{name:'Dashboard',exact:true})).toBeFocused();
  await expect(page.locator('[data-dashboard-metric="monthlyEnrollments"]')).toBeVisible();
  await menu.click();
  await search.press('Escape');
  await expect(menu).toBeFocused();

  await page.setViewportSize({width:390,height:844});
  await verifyAccountMenu(page);
  await page.getByRole('combobox',{name:'Language'}).selectOption('ar');
  await expect(page.locator('html')).toHaveAttribute('dir','rtl');
  const mobile=page.getByRole('button',{name:'قائمة التنقل'});
  await expect(mobile).toHaveAttribute('aria-expanded','false');
  await mobile.click();
  await expect(mobile).toHaveAttribute('aria-expanded','true');
  const nav=page.getByRole('navigation',{name:'التنقل في المنصة'});
  await nav.getByRole('button',{name:'العملاء المحتملون',exact:true}).click();
  await expect(mobile).toHaveAttribute('aria-expanded','false');
  await expect(page.locator('main h1')).toHaveText('العملاء المحتملون');
  await page.getByRole('combobox',{name:'Language'}).selectOption('fr');
  await expect(page.locator('html')).toHaveAttribute('dir','ltr');
  await expect(page.locator('main h1')).toHaveText('Prospects');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  const appearance=page.getByRole('button',{name:/^Apparence:/});
  await appearance.click();
  await expect(appearance).toBeFocused();
  await expect(page.getByRole('menu',{name:'Apparence'})).toHaveCount(0);
  const rectangle=await appearance.boundingBox();
  expect(rectangle?.x).toBeGreaterThanOrEqual(0);
  expect(rectangle!.x+rectangle!.width).toBeLessThanOrEqual(390);
});

test('An unsaved lead form keeps its values until the manager confirms leaving',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'manager@browser.test',password);
  await page.locator('.sidebar').getByRole('button',{name:'Leads',exact:true}).click();
  await page.getByRole('button',{name:'New lead',exact:true}).click();
  const contact=page.locator('.form-panel').getByLabel('Contact',{exact:true});
  await contact.fill('Synthetic unsaved contact');
  const dashboard=page.getByRole('navigation',{name:'Workspace navigation'}).getByRole('button',{name:'Branch dashboard',exact:true});
  await dashboard.click();
  const dialog=page.getByRole('dialog',{name:'Unsaved changes'});
  await expect(dialog.getByRole('button',{name:'Keep editing',exact:true})).toBeFocused();
  await dialog.getByRole('button',{name:'Keep editing',exact:true}).click();
  await expect(contact).toHaveValue('Synthetic unsaved contact');
  await expect(dashboard).toBeFocused();
  await dashboard.click();
  await dialog.getByRole('button',{name:'Discard changes',exact:true}).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('[data-dashboard]')).toBeVisible();
  await page.getByRole('navigation',{name:'Workspace navigation'}).getByRole('button',{name:'Leads',exact:true}).click();
  await page.getByRole('button',{name:'New lead',exact:true}).click();
  await expect(contact).toHaveValue('');
});

test('Follow-up workspace distinguishes loading, an empty queue and a failed read',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  await page.context().setExtraHTTPHeaders({'x-e2e-rate-scope':randomUUID()});
  await login(page,'agent@browser.test',password);
  const nav=page.getByRole('navigation',{name:'Workspace navigation'});
  const path=/\/api\/followups\?/;
  let respond!:()=>void;
  const pending=new Promise<void>(ready=>{respond=ready;});
  await page.route(path,async route=>{
    await pending;
    await route.fulfill({json:{items:[],nextCursor:null,total:0,counts:{overdue:0,today:0,upcoming:0,completed:0}}});
  });
  await nav.getByRole('button',{name:'My tasks',exact:true}).click();
  try{
    await expect(page.getByRole('status',{name:'',exact:true}).filter({hasText:'Loading follow-ups'})).toBeVisible();
    await expect(page.getByText('No tasks match these filters.', {exact:true})).not.toBeVisible();
  }finally{respond();}
  await expect(page.getByText('No tasks match these filters.',{exact:true})).toBeVisible();
  await page.unroute(path);
  await page.route(path,route=>route.fulfill({status:503,json:{error:'SYNTHETIC_READ_FAILURE'}}));
  await nav.getByRole('button',{name:'Dashboard',exact:true}).click();
  await nav.getByRole('button',{name:'My tasks',exact:true}).click();
  await expect(page.locator('main').getByRole('alert')).toBeVisible();
  await expect(page.getByText('No tasks match these filters.',{exact:true})).not.toBeVisible();
});
