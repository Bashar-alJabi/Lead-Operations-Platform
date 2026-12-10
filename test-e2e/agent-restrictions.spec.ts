import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { headers, login } from './returning-conversation-fixture.js';

test('Agent navigation and Lead actions reflect current access on desktop and mobile', async ({ browser }, testInfo) => {
  const { password } = JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8')) as { password: string };
  const manager = await browser.newPage({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } });
  const agent = await browser.newPage({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } });
  const reference = await browser.newPage();
  const referenceUrl = new URL('../docs/design-reference/Lead-Operations-Design-Prototype-V5.html', import.meta.url).href;
  try {
    await login(manager, 'manager@browser.test', password);
    await login(agent, 'agent@browser.test', password);
    const { branchId } = await (await manager.request.get('/api/auth/me')).json();
    const { id: agentId } = await (await agent.request.get('/api/auth/me')).json();
    const campaigns = await (await manager.request.get(`/api/campaigns?branchId=${branchId}&limit=100`)).json();
    const campaign = campaigns.items.find((item: { name: string }) => item.name === 'Browser Campaign');
    const email = randomUUID() + '@agent-restrictions.test';
    const create = await manager.request.post('/api/leads', { headers, data: {
      branchId, campaignId: campaign.id, contact: { name: 'Synthetic Agent contact', email },
    } });
    expect(create.status(), await create.text()).toBe(201);
    const { id } = await create.json();
    const { lead } = await (await manager.request.get('/api/leads/' + id)).json();
    if (lead.assigned_agent_id !== agentId) {
      const assign = await manager.request.post('/api/leads/' + id + '/assignment', {
        headers, data: { agentId, version: lead.version, reason: 'Synthetic role boundary fixture' },
      });
      expect(assign.ok(), await assign.text()).toBeTruthy();
    }

    await expect(manager.getByRole('button', { name: 'Contacts & identity', exact: true })).toBeVisible();
    await manager.locator('.sidebar nav').getByRole('button',{name:'Leads',exact:true}).click();
    await manager.locator('summary').filter({hasText:/^Lead exports$/}).click();await expect(manager.locator('[data-lead-exports]')).toBeVisible();
    const direct = await agent.goto('/contacts');
    if (direct?.status()===404) await agent.goto('/');
    await expect(agent.getByRole('button', { name: 'Leads', exact: true })).toBeVisible();
    await agent.locator('.sidebar nav').getByRole('button',{name:'Leads',exact:true}).click();
    await expect(agent.getByRole('button', { name: 'Contacts', exact: true })).toHaveCount(0);
    await expect(agent.locator('[data-lead-exports],[data-bulk-fields],[data-bulk-followups]')).toHaveCount(0);
    const row = agent.locator(`[data-lead-row="${id}"]`);
    await expect(row.getByRole('checkbox')).toHaveCount(0);
    await reference.goto(referenceUrl);
    await reference.locator('#role').selectOption('sales');
    await reference.locator('.sidebar [data-action="nav:leads"]').click();
    await expect(reference.locator('html')).toHaveAttribute('data-theme', 'light');
    await agent.screenshot({ path: testInfo.outputPath('agent-leads-light.png') });
    await reference.screenshot({ path: testInfo.outputPath('aurora-bloom-leads-light.png') });
    await row.getByRole('button', { name: 'Details', exact: true }).click();
    await expect(agent.getByRole('heading', { name: 'Synthetic Agent contact', exact: true })).toBeVisible();
    await expect(agent.getByText(email, { exact: true }).first()).toBeVisible();

    const appearance=agent.getByRole('button',{name:/^Appearance:/});
    if(await appearance.getAttribute('aria-pressed')!=='true')await appearance.click();
    await expect(agent.locator('html')).toHaveAttribute('data-appearance', 'dark');
    await agent.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ar');
    await agent.setViewportSize({ width: 390, height: 844 });
    await expect(agent.locator('html')).toHaveAttribute('dir', 'rtl');
    const toggle = agent.getByRole('button', { name: 'قائمة التنقل', exact: true });
    await toggle.focus();
    await agent.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(agent.getByRole('button', { name: 'جهات الاتصال', exact: true })).toHaveCount(0);
    await reference.evaluate(() => localStorage.setItem('lop-design-prefs', JSON.stringify({ lang: 'ar', theme: 'dark' })));
    await reference.reload();
    await reference.locator('#role').selectOption('sales');
    await reference.locator('.sidebar [data-action="nav:leads"]').click();
    await reference.setViewportSize({ width: 390, height: 844 });
    await expect(reference.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(reference.locator('html')).toHaveAttribute('data-theme', 'dark');
    await reference.locator('.mobilemenu').click();
    await agent.screenshot({ path: testInfo.outputPath('agent-navigation-dark-rtl.png') });
    await reference.screenshot({ path: testInfo.outputPath('aurora-bloom-navigation-dark-rtl.png') });
    await agent.keyboard.press('Escape');
    await expect(toggle).toBeFocused();
    expect((await agent.request.get('/api/contacts')).status()).toBe(403);
  } finally {
    await reference.close();
    await agent.close();
    await manager.close();
  }
});
