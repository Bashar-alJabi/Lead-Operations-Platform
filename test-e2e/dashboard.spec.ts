import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { headers, login } from './returning-conversation-fixture.js';

test('Dashboards show current work by role and open the authorized lead', async ({ page, browser }) => {
  const { password } = JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8')) as { password: string };
  const options = { extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } };
  await page.setExtraHTTPHeaders(options.extraHTTPHeaders);
  const agent = await browser.newPage({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } });
  const admin = await browser.newPage({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } });
  try {
    await login(page, 'manager@browser.test', password);
    await login(agent, 'agent@browser.test', password);
    await login(admin, 'admin@browser.test', password);
    const { branchId } = await (await page.request.get('/api/auth/me')).json();
    const { id: agentId } = await (await agent.request.get('/api/auth/me')).json();
    const campaigns = await (await page.request.get(`/api/campaigns?branchId=${branchId}&limit=100`)).json();
    const campaign = campaigns.items.find((item: { name: string }) => item.name === 'Browser Campaign');
    const name = 'Dashboard lead <img src=x> ' + randomUUID().slice(0, 6);
    const created = await page.request.post('/api/leads', { headers, data: {
      branchId, campaignId: campaign.id, contact: { name, email: randomUUID() + '@dashboard.test' },
    } });
    expect(created.status(), await created.text()).toBe(201);
    const { id: leadId } = await created.json();
    const facts = await (await page.request.get('/api/leads/' + leadId)).json();
    const assignment = await page.request.post(`/api/leads/${leadId}/assignment`, { headers, data: {
      agentId, version: facts.lead.version, reason: 'Synthetic dashboard assignment',
    } });
    expect(assignment.ok(), await assignment.text()).toBeTruthy();
    const { version } = await assignment.json();
    const followUp = await agent.request.post(`/api/leads/${leadId}/followups`, {
      headers, data: { dueAt: '2020-01-01T00:00:00.000Z', priority: 'HIGH' },
    });
    expect(followUp.status(), await followUp.text()).toBe(201);
    const { id: taskId } = await followUp.json();

    await page.locator('.sidebar nav').getByRole('button', { name: 'Branch dashboard', exact: true }).click();
    await page.locator('[data-dashboard]').getByRole('button',{name:'Refresh dashboard'}).click();
    const manager = page.locator('[data-dashboard]');
    await expect(manager.getByRole('heading', { name: 'Active leads by agent' })).toBeVisible();
    await expect(manager.getByRole('heading', { name: 'Leads by branch' })).toHaveCount(0);
    await manager.getByRole('button', { name: 'Open integrations', exact: true }).click();
    await expect(page.locator('[data-integration-catalog]')).toBeVisible();

    await admin.locator('.sidebar nav').getByRole('button', { name: 'Organization dashboard', exact: true }).click();
    await admin.locator('[data-dashboard]').getByRole('button',{name:'Refresh dashboard'}).click();
    await expect(admin.locator('[data-dashboard]').getByRole('heading', { name: 'Leads by branch' })).toBeVisible();
    await expect(admin.locator('[data-dashboard]')).toContainText('Browser Branch');

    await agent.locator('[data-dashboard]').getByRole('button',{name:'Refresh dashboard'}).click();
    const dashboard = agent.locator('[data-dashboard]');
    const task = dashboard.locator(`[data-dashboard-task="${taskId}"]`);
    await expect(task).toBeVisible();
    await expect(task.locator('img')).toHaveCount(0);
    await expect(dashboard.getByRole('button', { name: 'Open integrations', exact: true })).toHaveCount(0);
    await task.getByRole('button', { name, exact: true }).click();
    await expect(agent.getByRole('heading', { name, exact: true })).toBeVisible();
    await expect(agent.getByRole('tab',{name:'Follow-ups',exact:true})).toHaveAttribute('aria-selected','true');

    const completed = await agent.request.patch(`/api/followups/${taskId}`, { headers, data: { version: 1, status: 'COMPLETED' } });
    expect(completed.ok(), await completed.text()).toBeTruthy();
    const unassign = await page.request.post(`/api/leads/${leadId}/assignment`, { headers, data: {
      agentId: null, version, reason: 'Synthetic dashboard scope change',
    } });
    expect(unassign.ok(), await unassign.text()).toBeTruthy();
    await agent.getByRole('button', { name: 'Dashboard', exact: true }).click();
    await expect(dashboard.locator('[data-dashboard-metric="monthlyEnrollments"]')).toBeVisible();
    await expect(task).toHaveCount(0);
    await expect(dashboard.locator(`[data-dashboard-lead="${leadId}"]`)).toHaveCount(0);
    expect((await agent.request.get('/api/leads/' + leadId)).status()).toBe(404);
    await agent.getByRole('combobox', { name: 'Language', exact: true }).selectOption('ar');
    await agent.setViewportSize({ width: 390, height: 844 });
    await expect(dashboard).toContainText('التسجيلات هذا الشهر');
    expect(await agent.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  } finally {
    await Promise.all([agent.close(), admin.close()]);
  }
});
