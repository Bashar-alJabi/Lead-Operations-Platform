import { expect, type Page } from '@playwright/test';

// The command palette exposes only destinations in this user's current scope.
// Use the actual accessible controls so this also exercises nested navigation.
export async function visitWorkspace(page: Page, destination: string) {
  await page.getByRole('button', { name: 'Jump to a workspace', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Jump to a workspace' });
  await dialog.getByRole('searchbox').fill(destination);
  const target = dialog.getByRole('button', { name: new RegExp('^' + destination.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '(?:\\s|$)') });
  await target.click();
  await expect(dialog).toBeHidden();
}
