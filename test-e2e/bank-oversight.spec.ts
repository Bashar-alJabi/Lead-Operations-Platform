import { expect, test, type Page } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { codeText } from '../web/src/error-text.js';
import { openFixtureLead } from './fixture-lead.js';
import { localTime } from './local-time.js';
import { createCampaign, headers, login } from './returning-conversation-fixture.js';
import { visitWorkspace } from './workspace-navigation.js';

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const language = (page: Page, value: 'ar'|'en'|'fr') => page.getByRole('combobox', { name: 'Language', exact: true }).selectOption(value);

test('A repeated payment request is explained before it is made, and bank transfers that do not fit reach one review page', async ({ page, browser }) => {
  const { password, testToken } = JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8')) as { password: string; testToken: string };
  const open = async () => { const context = await browser.newContext({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } }); return { context, tab: await context.newPage() }; };
  const { context: agentContext, tab: agent } = await open(); const { context: adminContext, tab: admin } = await open();
  await page.setExtraHTTPHeaders({ 'x-e2e-rate-scope': randomUUID() });
  const errors: string[] = []; for (const tab of [page, agent, admin]) tab.on('pageerror', (error) => errors.push(error.message));
  const post = async (path: string, data: object, status = 201) => { const response = await page.request.post(path, { headers, data }); expect(response.status(), await response.text()).toBe(status); return response.json(); };
  const mark = randomUUID().slice(0, 8), bank = 'Oversight bank ' + mark, customer = 'Oversight customer ' + mark;
  try {
    await login(page, 'manager@browser.test', password); await login(agent, 'agent@browser.test', password); await login(admin, 'admin@browser.test', password);
    const { campaignId, branchId } = await createCampaign(page, 'Oversight ' + mark); const me = await (await agent.request.get('/api/auth/me')).json() as { id: string };
    const { id: leadId, version } = await post('/api/leads', { campaignId, branchId, contact: { name: customer, email: mark + '@browser.test' } });
    await post(`/api/leads/${leadId}/assignment`, { version: version ?? 1, agentId: me.id, reason: 'Assign the owner' }, 200);
    const { id: accountId } = await post('/api/payments/bank-accounts', { name: bank, branchId, mode: 'TEST', beneficiary: 'Synthetic company', accountIdentifier: 'OVERSIGHT-' + mark, bankName: 'Synthetic bank',
      instructions: 'Use the exact reference', currencies: ['EUR'], active: true, reason: 'Opened with the bank' });
    const { id: methodId } = await post('/api/payments/methods', { name: 'Oversight transfer', branchId, connectionId: accountId, currencies: ['EUR'], active: true, agents: { mode: 'ALL', ids: [] }, campaigns: { mode: 'SELECTED', ids: [campaignId] }, reason: 'Allow transfers' });

    // The agent asks for the same money twice. The second time stops, says why, and creates nothing by itself.
    await openFixtureLead(agent, leadId, customer); await agent.getByRole('tab', { name: 'Payments and enrollment', exact: true }).click();
    const transfers = agent.locator('[data-bank-transfers]'), cards = transfers.locator('[data-bank-transfer]'), warning = transfers.locator('[data-payment-warning]');
    await transfers.getByLabel('Transfer method', { exact: true }).selectOption(methodId); await transfers.getByLabel('Transfer amount', { exact: true }).fill('25.00'); await transfers.getByLabel('Transfer currency', { exact: true }).selectOption('EUR');
    const ask = transfers.getByRole('button', { name: 'Create transfer request', exact: true }); await ask.click(); await expect(cards).toHaveCount(1);
    await ask.click(); await expect(warning).toHaveAttribute('data-payment-warning', 'PAYMENT_SAME_AMOUNT_OPEN'); await expect(warning).toContainText(codeText('PAYMENT_SAME_AMOUNT_OPEN', 'en'));
    await warning.screenshot({ path: '.local/e2e/payment-warning-en.png' });
    await warning.getByRole('button', { name: 'Do not create it', exact: true }).click(); await expect(warning).toHaveCount(0); await expect(cards).toHaveCount(1);
    await ask.click(); await expect(warning).toBeVisible(); await transfers.getByLabel('Transfer amount', { exact: true }).fill('30.00'); await expect(warning, 'another amount is another question').toHaveCount(0);
    await transfers.getByLabel('Transfer amount', { exact: true }).fill('25.00'); await ask.click(); await warning.getByRole('button', { name: 'Create the request anyway', exact: true }).click(); await expect(cards).toHaveCount(2);

    // The bank shows less than the request. The manager records the real amount instead of forcing it to fit.
    const requests = (await (await page.request.get(`/api/leads/${leadId}/bank-transfers`)).json()).items as { id: string; reference: string; created_at: string; amount: string }[];
    const wrong = requests[0]!, right = requests[1]!;
    await openFixtureLead(page, leadId, customer); await page.getByRole('tab', { name: 'Payments and enrollment', exact: true }).click();
    const review = page.locator('[data-bank-transfers]'), wrongCard = review.locator(`[data-bank-transfer="${wrong.id}"]`);
    await wrongCard.getByRole('button', { name: 'Authorized manual reconciliation', exact: true }).click(); const form = review.locator('[data-bank-approval]');
    await expect(form.getByLabel('Amount shown by the bank', { exact: true })).toHaveValue('25.00'); await expect(form.locator('[data-bank-difference]')).toHaveCount(0);
    await form.getByLabel('Amount shown by the bank', { exact: true }).fill('24.00'); await expect(form.locator('[data-bank-difference]')).toBeVisible();
    await form.getByLabel('Settled bank transaction ID', { exact: true }).fill('SHORT-' + mark); await form.getByLabel('Bank settlement time', { exact: true }).fill(localTime(new Date(Date.parse(wrong.created_at) + 1000)));
    await form.getByLabel('Action reason', { exact: true }).fill('The bank deducted a fee'); await form.getByRole('checkbox').check(); await form.screenshot({ path: '.local/e2e/bank-difference-en.png' });
    await form.getByRole('button', { name: 'Record the difference for review', exact: true }).click();
    await expect(wrongCard.getByRole('button', { name: 'Conflicting proof needs financial review', exact: true })).toBeVisible(); await expect(wrongCard).toContainText('Awaiting trusted reconciliation');

    // A signed notice nobody asked for arrives, and the other request is confirmed as usual.
    const secret = 'SyntheticOversightSecret'.repeat(2), source = await post(`/api/payments/bank-accounts/${accountId}/sources`, { description: 'Synthetic statement connector', secret, trustedSourceApproved: true });
    const raw = JSON.stringify({ eventId: 'EVENT-' + mark, transactionId: 'STRANGER-' + mark, mode: 'TEST', accountIdentifier: 'OVERSIGHT-' + mark, reference: 'BT-' + randomUUID().replaceAll('-', '').toUpperCase(),
      amount: '70.00', currency: 'EUR', settledAt: new Date().toISOString(), status: 'SETTLED' }), stamp = String(Math.floor(Date.now() / 1000));
    expect((await page.request.post(new URL(source.callbackUrl).pathname, { data: raw, headers: { ...headers, 'content-type': 'application/json', 'x-bank-signature': `t=${stamp},v1=${createHmac('sha256', secret).update(stamp + '.' + raw).digest('hex')}` } })).status()).toBe(200);
    expect((await page.request.post('/__test__/control', { headers: { ...headers, authorization: 'Bearer ' + testToken }, data: { bankSettlements: true } })).ok()).toBe(true);
    await post(`/api/leads/${leadId}/bank-transfers/${right.id}/confirm`, { transactionId: 'RIGHT-' + mark, accountIdentifier: 'OVERSIGHT-' + mark, reference: right.reference, amount: '25.00', currency: 'EUR',
      settledAt: new Date(Date.parse(right.created_at) + 1000).toISOString(), reason: 'Found in the statement', bankVerified: true }, 200);

    // The dashboard says that something waits, and leads to it in the same kind of records.
    await page.locator('.sidebar nav').getByRole('button', { name: 'Branch dashboard', exact: true }).click(); await page.getByLabel('Financial record mode', { exact: true }).selectOption('TEST');
    await page.locator('[data-dashboard-bank]').getByRole('button', { name: 'Review transfers', exact: true }).click();
    const oversight = page.locator('[data-bank-oversight]'), waiting = oversight.locator('[data-bank-exception]'); await expect(oversight.getByLabel('Records', { exact: true })).toHaveValue('TEST');
    const short = waiting.filter({ hasText: 'SHORT-' + mark }), stranger = waiting.filter({ hasText: 'STRANGER-' + mark });
    await expect(short).toHaveAttribute('data-bank-exception', 'BANK_CONFIRMATION_MISMATCH'); for (const text of ['24.00 EUR', '25.00 EUR', 'The bank deducted a fee', customer]) await expect(short).toContainText(text);
    await expect(stranger).toContainText('No request carries this reference.'); await expect(stranger.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await stranger.getByLabel('What did you find?', { exact: true }).fill('Transfer for another company, returned by the bank'); await stranger.getByRole('button', { name: 'Record the review', exact: true }).click();
    await expect(stranger).toHaveCount(0); await expect(short).toBeVisible();

    // The report puts the bank's amounts beside what was confirmed: 25.00 confirmed, 24.00 and 70.00 seen at the bank and still open, 119.00 together.
    const line = oversight.locator('[data-bank-accounts] tbody tr').filter({ hasText: bank }); await oversight.getByLabel('Period', { exact: true }).selectOption('TODAY');
    await expect(line.locator('td')).toHaveText([new RegExp(bank), 'EUR', '25.00 (1)', '0 (0)', '94.00 (2)', '119.00']);
    const confirmed = oversight.locator('[data-bank-confirmations] tbody tr').filter({ hasText: 'RIGHT-' + mark });
    await expect(confirmed).toContainText('The confirmer added or changed the receiving account'); await expect(confirmed).toContainText('No automatic source for this account'); await expect(confirmed).toContainText('Found in the statement');
    await oversight.getByRole('button', { name: /^One person in several steps/ }).click(); await expect(confirmed).toBeVisible(); await expect(oversight.locator('.bank-account-changes li').filter({ hasText: bank }).first()).toContainText('Bank notice source approved');
    const [download] = await Promise.all([page.waitForEvent('download'), oversight.getByRole('button', { name: 'Download CSV', exact: true }).click()]);
    expect(download.suggestedFilename()).toMatch(/^bank-transfers-.*\.csv$/); expect(await readFile(await download.path(), 'utf8')).toContain('RIGHT-' + mark);

    await page.screenshot({ path: '.local/e2e/bank-oversight-en.png', fullPage: true });
    await language(page, 'ar'); await expect(oversight).toContainText('تحويلات تحتاج مراجعة'); await page.setViewportSize({ width: 390, height: 844 }); expect(await fits(page)).toBe(true); await page.screenshot({ path: '.local/e2e/bank-oversight-ar-phone.png', fullPage: true });
    await language(page, 'fr'); await expect(oversight).toContainText('Virements à examiner'); await page.evaluate(() => { document.documentElement.dataset.appearance = 'dark'; }); expect(await fits(page)).toBe(true); await page.waitForTimeout(400);
    await page.screenshot({ path: '.local/e2e/bank-oversight-fr-dark-phone.png', fullPage: true }); await language(page, 'en'); await page.setViewportSize({ width: 1280, height: 844 });

    // From the evidence to the customer's payments in one step.
    await short.getByRole('button', { name: customer, exact: true }).click(); await expect(page.getByRole('tab', { name: 'Payments and enrollment', exact: true })).toHaveAttribute('aria-selected', 'true'); await expect(wrongCard).toBeVisible();

    // Only people who may review see the page, and the organization's reader can pick a branch.
    await agent.getByRole('button', { name: 'Jump to a workspace', exact: true }).click(); await agent.getByRole('dialog').getByRole('searchbox').fill('Bank transfer review');
    await expect(agent.getByRole('dialog').getByRole('button', { name: /^Bank transfer review/ })).toHaveCount(0); expect((await agent.request.get('/api/payments/bank-exceptions')).status()).toBe(403);
    await visitWorkspace(admin, 'Bank transfer review'); const all = admin.locator('[data-bank-oversight]'); await all.getByLabel('Records', { exact: true }).selectOption('TEST'); await all.getByLabel('Branch', { exact: true }).selectOption(branchId);
    await expect(all.locator('[data-bank-exception]').filter({ hasText: 'SHORT-' + mark })).toBeVisible(); await all.getByRole('button', { name: 'Reviewed', exact: true }).click();
    await expect(all.locator('[data-bank-exception]').filter({ hasText: 'STRANGER-' + mark })).toContainText('Transfer for another company, returned by the bank'); expect(errors).toEqual([]);
  } finally { await language(page, 'en').catch(() => undefined); await agentContext.close(); await adminContext.close(); }
});
