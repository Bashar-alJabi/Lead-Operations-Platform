import { expect, type Page } from '@playwright/test';

// The command palette exposes only destinations in this user's current scope.
// Use the actual accessible controls so this also exercises nested navigation.
export async function visitWorkspace(page: Page, destination: string) {
  // A reload applies the account locale, even after an English sign-in screen.
  const language = page.locator('.app-shell').getByRole('combobox', { name: 'Language', exact: true });
  if (await language.inputValue() !== 'en') await language.selectOption('en');
  await page.getByRole('button', { name: 'Jump to a workspace', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Jump to a workspace' });
  await dialog.getByRole('searchbox').fill(destination);
  // The sidebar stays mounted but is hidden from the accessibility tree on mobile.
  const nav=page.locator('.sidebar nav');
  const admin=await nav.locator('button[aria-label="Organization dashboard"]').count();
  const manager=await nav.locator('button[aria-label="Branch dashboard"]').count();
  const labels:Record<string,string>=admin
    ? {Leads:'Operations',Branches:'Branches & team',Automations:'Governance'}
    : manager ? {Users:'Team',Contacts:'Contacts & identity','Follow-ups':'Tasks & interventions'}
    : {Analytics:'My performance','Operations Assistant':'AI Assistant','Follow-ups':'My tasks'};
  const label=labels[destination]??destination;
  const target = dialog.getByRole('button', { name: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '(?:\\s|$)') });
  await target.click();
  await expect(dialog).toBeHidden();
}
