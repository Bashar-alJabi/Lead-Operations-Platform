import { expect, type Page } from '@playwright/test';
import { visitWorkspace } from './workspace-navigation.js';

export async function openFixtureLead(page: Page, id: string, ...expectedText: string[]) {
  await visitWorkspace(page,'Leads');
  const search = page.locator('.lead-search-form');
  const input = search.getByRole('textbox', { name: 'Name, phone, email or lead ID', exact: true });
  if(await input.inputValue() !== id) {
  const [response] = await Promise.all([
    page.waitForResponse(result => {
      const url = new URL(result.url());
      return result.request().method()==='GET' && url.pathname==='/api/leads' && url.searchParams.get('q')===id;
    }),
    input.fill(id),
  ]);
  expect(response.ok()).toBeTruthy();
  }
  const row = page.locator(`[data-lead-row="${id}"]`);
  for (const value of expectedText) await expect(row).toContainText(value);
  await row.getByRole('button', { name: 'Details', exact: true }).click();
}

export async function showConversationHistory(page:Page){
  const toggle=page.getByRole('button',{name:'Copilot and history',exact:true});
  await expect(page.getByRole('button',{name:'View messages',exact:true}).first()).toBeEnabled();
  if(await toggle.getAttribute('aria-expanded')==='false')await toggle.click();
  await expect(page.getByRole('complementary',{name:'Copilot and conversation history'})).toBeVisible();
}
