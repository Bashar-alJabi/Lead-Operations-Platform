import { expect, type Page } from '@playwright/test';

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
