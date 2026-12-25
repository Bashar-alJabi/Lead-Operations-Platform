import { visitWorkspace } from './workspace-navigation.js';
import { expect, test, type APIResponse } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createCampaign, headers, login, showConversation } from './returning-conversation-fixture.js';
import { reasonText } from '../web/src/reason-text.js';

async function read(response: APIResponse, status = 200) {
  expect(response.status(), await response.text()).toBe(status);
  return response.json();
}

test('One mixed callback keeps its valid message: a customer without a phone is confirmed by the Manager and an unreadable item is closed', async ({ page, request }) => {
  const { password, testToken } = JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8')) as { password: string; testToken: string };
  const errors: string[] = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.context().setExtraHTTPHeaders({ 'x-e2e-rate-scope': randomUUID() });
  await login(page, 'manager@browser.test', password);
  const campaign = await createCampaign(page, 'Phone confirmation campaign');
  const phone = '+15556669247';
  const lead = await read(await page.request.post('/api/leads', { headers, data: { ...campaign, contact: { name: 'Synthetic customer known by phone', phone } } }), 201);
  const { items } = await read(await page.request.get('/api/messaging/connections', { params: { limit: 100 } }));
  const connection = items.find((item: { name: string }) => item.name === 'Browser Intake Messaging Connection');
  const text = 'I would like to continue my registration ' + randomUUID().slice(0, 8);
  const at = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ id: '5621275203', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', metadata: { phone_number_id: '15550001834' }, messages: [
      { id: 'wamid.nophone.' + randomUUID(), from_user_id: 'FR.' + randomUUID().replaceAll('-', ''), timestamp: at, type: 'text', text: { body: text } },
      { timestamp: at, type: 'text', text: { body: 'broken' } }] } }] }] });
  const signature = createHmac('sha256', 'test-intake-returning-e2e-secret').update(body).digest('hex');
  await read(await request.post(`/api/webhooks/messaging/meta/${connection.id}`, { data: body,
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=' + signature } }));
  await read(await request.post('/__test__/operational-alerts', { headers: { authorization: 'Bearer ' + testToken } }));

  await visitWorkspace(page, 'Messaging setup');
  await page.getByRole('row').filter({ hasText: 'Browser Intake Messaging Connection' }).getByRole('button').click();
  const review = page.locator('.inbound-review');
  await review.getByRole('button', { name: 'Refresh', exact: true }).click();
  const noPhone = review.locator('li').filter({ hasText: reasonText('PARTICIPANT_PHONE_UNAVAILABLE', 'en') });
  await noPhone.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(review).toContainText(text); await expect(review).not.toContainText('null');
  const attach = review.getByLabel('Attach to', { exact: true }), resolve = review.getByRole('button', { name: 'Resolve', exact: true });
  await expect(attach).toBeDisabled(); await expect(resolve).toBeDisabled();
  const input = review.getByLabel('Customer number in international format', { exact: true }), find = review.getByRole('button', { name: 'Find the customer', exact: true });
  await input.fill('12'); await expect(find).toBeDisabled();
  await input.fill('+1 555 666 0000'); await find.click();
  await expect(review.getByRole('status').filter({ hasText: 'No lead or conversation in your scope' })).toBeVisible();
  await input.fill('+1 (555) 666-9247'); await find.click();
  await attach.selectOption('lead:' + lead.id); await expect(resolve).toBeDisabled(); // the reason is still missing
  await review.getByLabel('How did you confirm the number?', { exact: true }).fill('Customer confirmed by phone call');
  await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('combobox', { name: 'Language' }).selectOption('ar');
  await expect(review).toContainText('رقم العميل بالصيغة الدولية');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await review.locator('.inbound-phone').scrollIntoViewIfNeeded(); await page.screenshot({ path: '.local/e2e/inbound-phone-ar.png' });
  await page.getByRole('combobox', { name: 'Language' }).selectOption('en'); await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: '.local/e2e/inbound-phone-en.png' });
  await resolve.click(); await expect(resolve).toHaveCount(0);
  const { panel } = await showConversation(page, lead.id); await expect(panel.getByText(text, { exact: true })).toBeVisible();

  await visitWorkspace(page, 'Messaging setup');
  await page.getByRole('row').filter({ hasText: 'Browser Intake Messaging Connection' }).getByRole('button').click();
  await review.getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(noPhone).toHaveCount(0);
  await review.locator('li').filter({ hasText: 'Unreadable notice' }).getByRole('button', { name: 'Details', exact: true }).click();
  await expect(review).toContainText('This notice cannot be attached to a customer.'); await expect(attach).toHaveCount(0); await expect(resolve).toHaveCount(0);
  await review.getByLabel('Reason to ignore', { exact: true }).fill('Checked in WhatsApp: nothing to answer');
  await review.getByRole('button', { name: 'Ignore and retain event', exact: true }).click();
  await expect(review.locator('li').filter({ hasText: 'Unreadable notice' })).toHaveCount(0); expect(errors).toEqual([]);
});
