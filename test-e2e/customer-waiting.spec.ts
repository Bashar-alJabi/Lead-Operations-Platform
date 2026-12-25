import { expect, test, type Page } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createCampaign, headers, login, showConversation } from './returning-conversation-fixture.js';
import { reasonText } from '../web/src/reason-text.js';

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const language = (page: Page, value: 'ar'|'en'|'fr') => page.getByRole('combobox', { name: 'Language', exact: true }).selectOption(value);

test('An agent learns of a customer reply, reads it without refreshing or losing a draft, and knows what blocks an answer', async ({ page, browser, request }) => {
  const { password, testToken } = JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8')) as { password: string; testToken: string };
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } }); const agent = await context.newPage();
  await page.setExtraHTTPHeaders({ 'x-e2e-rate-scope': randomUUID() });
  const errors: string[] = []; for (const tab of [page, agent]) tab.on('pageerror', (error) => errors.push(error.message));
  try {
    await login(page, 'manager@browser.test', password); await login(agent, 'agent@browser.test', password);
    const { campaignId, branchId } = await createCampaign(page, 'Waiting customers ' + randomUUID().slice(0, 8));
    const me = await (await agent.request.get('/api/auth/me')).json() as { id: string };
    const customer = 'Waiting customer ' + randomUUID().slice(0, 8);
    const made = await page.request.post('/api/leads', { headers, data: { campaignId, branchId, contact: { name: customer, phone: '+15558765722' } } });
    expect(made.status(), await made.text()).toBe(201); const { id: leadId, version } = await made.json();
    expect((await page.request.post(`/api/leads/${leadId}/assignment`, { headers, data: { version: version ?? 1, agentId: me.id, reason: 'Assign the owner' } })).status()).toBe(200);
    const opened = await agent.request.post(`/api/leads/${leadId}/conversations`, { headers }); expect(opened.status(), await opened.text()).toBe(201);
    const conversationId = (await opened.json()).id as string;
    const inbound = async (body: string) => { const response = await page.request.post('/__test__/ai-customer-inbound', {
      headers: { ...headers, authorization: 'Bearer ' + testToken }, data: { conversationId, body } }); expect(response.status(), await response.text()).toBe(200); };
    const replies = async () => ((await (await agent.request.get('/api/notifications?language=en&eventType=CUSTOMER_REPLIED&unreadOnly=true&limit=50')).json()).items as { leadId: string }[]).filter((item) => item.leadId === leadId).length;

    // No permission is recorded yet: the agent sees the obstacle and who removes it before writing a word.
    const { panel } = await showConversation(agent, leadId); const notice = panel.locator('[data-reply-notice]');
    await expect(notice).toHaveAttribute('data-reply-notice', 'CONSENT_REQUIRED'); await expect(notice).toHaveAttribute('data-resolver', 'MANAGER');
    await expect(notice).toContainText(reasonText('CONSENT_REQUIRED', 'en')); await expect(notice).toContainText('The branch manager resolves this');
    await notice.screenshot({ path: '.local/e2e/reply-notice-en.png' });
    const { panel: managerPanel } = await showConversation(page, leadId);
    await managerPanel.locator('[data-reply-notice]').getByRole('button', { name: 'Go to contact permission', exact: true }).click();
    await expect(managerPanel.getByRole('region', { name: 'WhatsApp consent', exact: true })).toBeInViewport();
    expect((await page.request.put(`/api/leads/${leadId}/messaging-consent`, { headers, data: { version: 0, status: 'GRANTED', doNotContact: false, source: 'Call', evidence: 'Agreed on the phone' } })).ok()).toBe(true);

    // While the agent writes, the customer writes too. The message appears by itself, the draft stays, and no notice is left to clear.
    await agent.clock.install(); await agent.reload(); await language(agent, 'en');
    const { panel: reading } = await showConversation(agent, leadId);
    await expect(reading.locator('[data-reply-notice="CONSENT_REQUIRED"]')).toHaveCount(0);
    const draft = reading.getByRole('textbox', { name: 'Message text', exact: true }); await draft.fill('A reply I am still writing');
    const text = 'Is the evening course still open? ' + randomUUID().slice(0, 8); await inbound(text);
    expect(await replies()).toBe(1);
    await agent.clock.fastForward(31_000);
    await expect(reading.locator('.conversation-messages')).toContainText(text);
    await expect(draft).toHaveValue('A reply I am still writing');
    await expect.poll(replies).toBe(0);

    // Away from the conversation, the reply is news and the dashboard shows who has waited longest.
    await agent.locator('.sidebar nav').getByRole('button', { name: 'Dashboard', exact: true }).click();
    await inbound('One more question'); expect(await replies()).toBe(1);
    await agent.reload(); await language(agent, 'en');
    // The dashboard names the longest waits; its card opens everyone who waits, in the same order.
    await expect(agent.locator('[data-dashboard-conversation] .waiting-time').first()).toHaveText(/^Waiting for /);
    await agent.getByRole('button', { name: /^Leads awaiting a reply/ }).click();
    await expect(agent.getByRole('row').filter({ hasText: customer }).locator('.waiting-time')).toHaveText(/^Waiting for \d+ minutes?$/);
    await agent.getByRole('button', { name: 'Open notification center', exact: true }).click();
    await expect(agent.getByText(/^New customer reply/).first()).toBeVisible();

    // A message without a certain match waits on the manager's own dashboard, with its review one click away.
    const { items } = await (await page.request.get('/api/messaging/connections', { params: { limit: 100 } })).json() as { items: { id: string; name: string }[] };
    const connection = items.find((item) => item.name === 'Browser Intake Messaging Connection')!; const stranger = 'Nobody knows this number ' + randomUUID().slice(0, 8);
    const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '5621275203', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '15550001834' },
      messages: [{ id: 'wamid.stranger.' + randomUUID(), from: '15558760' + String(Math.floor(Math.random() * 900) + 100), timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: stranger } }] } }] }] });
    expect((await request.post(`/api/webhooks/messaging/meta/${connection.id}`, { data: body, headers: { 'content-type': 'application/json',
      'x-hub-signature-256': 'sha256=' + createHmac('sha256', 'test-intake-returning-e2e-secret').update(body).digest('hex') } })).status()).toBe(200);
    // Handles every stored event, so later tests start with an empty queue.
    expect((await page.request.post('/__test__/operational-alerts', { headers: { ...headers, authorization: 'Bearer ' + testToken } })).status()).toBe(200);
    await page.locator('.sidebar nav').getByRole('button', { name: 'Branch dashboard', exact: true }).click(); await page.reload(); await language(page, 'en');
    const matching = page.locator('[data-dashboard-matching]'); await expect(matching).toContainText('Browser Intake Messaging Connection');
    await matching.getByRole('listitem').filter({ hasText: 'Browser Intake Messaging Connection' }).getByRole('button', { name: 'Review messages', exact: true }).click();
    await expect(matching.locator('.inbound-review')).toBeVisible(); await expect(matching.locator('.inbound-review li').first()).toBeVisible();
    await matching.screenshot({ path: '.local/e2e/dashboard-matching-en.png' });
    for (const value of ['ar', 'fr'] as const) { await language(page, value); await page.setViewportSize({ width: 390, height: 844 });
      await expect(matching).toContainText(value === 'ar' ? 'رسائل تنتظر الربط بعميل' : 'Messages à associer'); expect(await fits(page)).toBe(true);
      await matching.screenshot({ path: `.local/e2e/dashboard-matching-${value}.png` }); }
    await page.locator('html').evaluate((root) => { root.dataset.appearance = 'dark'; }); await page.screenshot({ path: '.local/e2e/dashboard-waiting-fr-dark-phone.png', fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 }); await language(page, 'en');
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
