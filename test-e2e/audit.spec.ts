import { visitWorkspace } from './workspace-navigation.js';
import { verifyAccountMenu } from './account-menu.js';
import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { said } from './wording.js';

test('The audit workspace finds a real scoped administrative event and clears results after access is denied', async ({ page, browser }) => {
  const { password } = JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8')) as { password: string };
  async function signIn(target: Page, email: string) {
    await target.setExtraHTTPHeaders({ 'x-e2e-rate-scope': randomUUID() });
    await target.goto('/');
    await target.getByRole('combobox', { name: 'Language', exact: true }).selectOption('en');
    await target.getByLabel('Email', { exact: true }).fill(email);
    await target.getByLabel('Password', { exact: true }).fill(password);
    await target.getByRole('button', { name: 'Sign in', exact: true }).click();
    await verifyAccountMenu(target);
  }
  await signIn(page, 'manager@browser.test');
  const { branchId } = await (await page.request.get('/api/auth/me')).json();
  const created = await page.request.post('/api/campaigns', { headers: { origin: 'http://127.0.0.1:4100' },
    data: { branchId, name: 'Synthetic audit campaign' } });
  expect(created.status(), await created.text()).toBe(201);
  const { id } = await created.json();
  await visitWorkspace(page,'Audit log');
  const workspace = page.locator('[data-audit-workspace]');
  await workspace.getByLabel('Action', { exact: true }).fill(said('CAMPAIGN_CREATED'));
  await workspace.getByLabel('Record ID', { exact: true }).fill(id);
  await workspace.getByRole('button', { name: 'Search audit log', exact: true }).click();
  const rows = workspace.locator('[data-audit-event]');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(id);
  await expect(rows.first()).toContainText(said('CAMPAIGN_CREATED'));
  await expect(workspace.getByLabel('Branch', { exact: true })).toHaveCount(0);
  // From one event to everything about the same record, then to everything by the same person, without copying an ID.
  await workspace.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(rows.nth(1)).toBeVisible();
  await expect(workspace.getByLabel('Record ID', { exact: true })).toHaveValue('');
  const campaignRow = rows.filter({ hasText: id }).first();
  await campaignRow.getByRole('button', { name: 'All events for this record', exact: true }).click();
  await expect(workspace.getByLabel('Record ID', { exact: true })).toHaveValue(id);
  await expect(rows.first()).toContainText(id);
  await rows.first().getByRole('button', { name: 'All events by this person', exact: true }).click();
  await expect(workspace.getByLabel('Record ID', { exact: true })).toHaveValue('');
  await expect(workspace.getByRole('combobox', { name: 'Person', exact: true }).locator('option:checked')).toContainText('manager@browser.test');
  // An unknown action is explained in the field; nothing is searched.
  await workspace.getByLabel('Action', { exact: true }).fill('something that does not exist');
  await workspace.getByRole('button', { name: 'Search audit log', exact: true }).click();
  expect(await workspace.getByLabel('Action', { exact: true }).evaluate((field: HTMLInputElement) => field.validationMessage)).toBe('Choose an action from the list.');
  await workspace.getByLabel('Action', { exact: true }).fill(said('CAMPAIGN_CREATED'));
  await workspace.getByLabel('Record ID', { exact: true }).fill(id);
  await workspace.getByRole('button', { name: 'Search audit log', exact: true }).click();
  await expect(rows).toHaveCount(1);

  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ar');
  await expect(page.getByRole('heading', { name: 'سجل التدقيق', exact: true })).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(said('CAMPAIGN_CREATED', 'ar'));
  await expect(workspace.getByLabel('الإجراء', { exact: true })).toHaveValue(said('CAMPAIGN_CREATED', 'ar'));
  await page.route('**/api/audit-events*', route => route.fulfill({ status: 403, json: { error: 'AUDIT_ACCESS_REVOKED' } }));
  await workspace.getByRole('button', { name: 'بحث في سجل التدقيق', exact: true }).click();
  await expect(workspace.getByRole('alert')).toHaveText('تعذّر جلب أحداث التدقيق.');
  await expect(rows).toHaveCount(0);

  const agent = await browser.newPage();
  try {
    await signIn(agent, 'agent@browser.test');
    await expect(agent.getByRole('button', { name: 'Audit log', exact: true })).toHaveCount(0);
    expect((await agent.request.get('/api/audit-events')).status()).toBe(403);
  } finally {
    await agent.close();
  }
});
