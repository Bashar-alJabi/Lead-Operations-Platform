import { expect, type Locator, type Page } from '@playwright/test';

async function openAccount(page: Page) {
  const trigger = page.getByRole('button', { name: 'Account menu', exact: true });
  await trigger.click();
  const logout = page.getByRole('button', { name: 'Sign out', exact: true });
  await expect(logout).toBeVisible();
  return { trigger, logout };
}

export async function verifyAccountMenu(page: Page) {
  const { trigger, logout } = await openAccount(page);
  await logout.press('Escape');
  await expect(logout).toBeHidden();
  await expect(trigger).toBeFocused();
}

export async function signOutFromMenu(page: Page) {
  const { logout } = await openAccount(page);
  await logout.click();
}

export async function notificationPreferences(page:Page) {
  await page.getByRole('button',{name:'Account menu',exact:true}).click();
  await page.getByRole('button',{name:'My account',exact:true}).click();
  await page.getByRole('navigation',{name:'My account',exact:true}).getByRole('button',{name:'Notifications',exact:true}).click();
}

export async function saveNotificationPreference(page:Page, save:Locator, enabled:boolean) {
  const [response]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='PUT'&&new URL(r.url()).pathname.startsWith('/api/notification-preferences/')),
    save.click(),
  ]);
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON().enabled).toBe(enabled);
}

export async function verifyAgentReadHistory(page:Page, card:Locator, id:string) {
  await expect(card.getByRole('button',{name:'Mark unread',exact:true})).toBeVisible();
  await expect(card.getByRole('button',{name:'Read status history',exact:true})).toHaveCount(0);
  const history=await page.request.get('/api/notifications/'+id+'/history');
  expect(history.status()).toBe(200);
  expect((await history.json()).items[0]).toMatchObject({version:1,is_read:true});
}

export async function accountChannel(page:Page,channel:'Email'|'WhatsApp') {
  await notificationPreferences(page);
  await page.locator('summary').filter({hasText:new RegExp('^'+channel+'$')}).click();
}
