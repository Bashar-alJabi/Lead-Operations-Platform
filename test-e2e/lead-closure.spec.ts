import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createCampaign, headers, login, showConversation } from './returning-conversation-fixture.js';

test('Closing a lead shows what will end first, and reopening gives the conversation back', async ({ page, browser }) => {
  const { password } = JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8'));
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } });
  const agent = await context.newPage(); const problems: string[] = [];
  page.on('pageerror', error => problems.push(error.message));
  try {
    await page.setExtraHTTPHeaders({ 'x-e2e-rate-scope': randomUUID() });
    await login(page, 'manager@browser.test', password); await login(agent, 'agent@browser.test', password);
    const { id: agentId } = await (await agent.request.get('/api/auth/me')).json();
    const { branchId, campaignId } = await createCampaign(page, 'Browser Lead Closure');
    const made = await page.request.post('/api/leads', { headers, data: { branchId, campaignId,
      contact: { name: 'Browser lead closure customer', phone: '+15558765491' } } });
    expect(made.status(), await made.text()).toBe(201);
    const { id: leadId } = await made.json();
    const lead = (await (await page.request.get('/api/leads/' + leadId)).json()).lead;
    expect((await page.request.post(`/api/leads/${leadId}/assignment`, { headers, data: { version: lead.version, agentId, reason: 'Closure journey owner' } })).status()).toBe(200);
    const opened = await agent.request.post(`/api/leads/${leadId}/conversations`, { headers });
    expect(opened.status(), await opened.text()).toBe(201);
    const conversationId = (await opened.json()).id;

    await showConversation(page, leadId);
    const lifecycle = page.locator('.lead-lifecycle'); const impact = page.locator('[data-closure-impact]');
    await lifecycle.getByRole('button', { name: 'Close lead', exact: true }).click();
    await expect(impact.getByRole('heading', { name: 'Before you close this lead' })).toBeFocused();
    await expect(impact.locator('.closure-impact')).toContainText('Conversations that will end');
    await impact.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(impact).toHaveCount(0);
    expect((await (await page.request.get('/api/leads/' + leadId)).json()).lead.lifecycle).toBe('OPEN');

    const language = page.getByRole('combobox').filter({ has: page.locator('option[value="fr"]') }).first();
    await language.selectOption('ar');
    await lifecycle.getByRole('button', { name: 'إغلاق العميل', exact: true }).click();
    await expect(impact.getByRole('button', { name: 'تأكيد الإغلاق', exact: true })).toBeEnabled();
    await impact.scrollIntoViewIfNeeded(); await page.screenshot({ path: '.local/e2e/lead-closure-ar.png' });
    await page.setViewportSize({ width: 390, height: 844 }); await impact.scrollIntoViewIfNeeded();
    expect(await impact.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: '.local/e2e/lead-closure-phone-ar.png' });
    await page.setViewportSize({ width: 1280, height: 800 });
    await impact.getByRole('button', { name: 'تأكيد الإغلاق', exact: true }).click();
    await expect(lifecycle.getByRole('button', { name: 'إعادة فتح العميل', exact: true })).toBeVisible();
    const state = async () => (await (await page.request.get('/api/conversations/' + conversationId)).json()).conversation;
    expect((await state()).state).toBe('CLOSED');

    await language.selectOption('en');
    await lifecycle.getByRole('button', { name: 'Reopen lead', exact: true }).click();
    await expect(lifecycle.getByRole('button', { name: 'Close lead', exact: true })).toBeVisible();
    expect(await state()).toMatchObject({ state: 'HUMAN_ACTIVE', controller_type: 'HUMAN', controller_user_id: agentId });
    expect(problems).toEqual([]);
  } finally { await context.close(); }
});
