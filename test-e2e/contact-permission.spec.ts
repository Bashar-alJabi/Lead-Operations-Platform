import { expect, request as requestContext, test, type Page } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { campaignRow } from './campaign-table.js';
import { createCampaign, headers, login, origin, showConversation } from './returning-conversation-fixture.js';
import { visitWorkspace } from './workspace-navigation.js';
import { said } from './wording.js';

const fixture = async () => JSON.parse(await readFile('.local/e2e/fixture.json', 'utf8')) as { password: string; testToken: string };
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
const language = (page: Page, value: 'ar'|'en'|'fr') => page.getByRole('combobox', { name: 'Language', exact: true }).selectOption(value);

test('A manager records permission while adding a lead, sees an unclear stop request and decides it; a clear request needs no one', async ({ page, browser }) => {
  const { password, testToken } = await fixture();
  const context = await browser.newContext({ extraHTTPHeaders: { 'x-e2e-rate-scope': randomUUID() } }); const agent = await context.newPage();
  await page.setExtraHTTPHeaders({ 'x-e2e-rate-scope': randomUUID() });
  try {
    await login(page, 'manager@browser.test', password); await login(agent, 'agent@browser.test', password);
    const name = 'Browser permission ' + randomUUID().slice(0, 8); const customer = 'Permission customer ' + randomUUID().slice(0, 8);
    const { branchId } = await createCampaign(page, name);
    await page.reload(); await language(page, 'en'); await page.getByRole('button', { name: 'Leads', exact: true }).click(); await page.getByRole('button', { name: 'New lead', exact: true }).click();
    const form = page.locator('.form-panel');
    await form.getByRole('combobox', { name: 'Branch', exact: true }).selectOption(branchId);
    await form.getByRole('combobox', { name: 'Campaign', exact: true }).selectOption({ label: name });
    await form.getByLabel('Contact', { exact: true }).fill(customer); await form.getByLabel('Phone', { exact: true }).fill('+15558765601');
    const permission = form.getByRole('group', { name: 'WhatsApp permission', exact: true });
    await expect(permission.getByLabel('How and when did the customer agree?', { exact: true })).toHaveCount(0);
    await permission.getByRole('checkbox', { name: 'Agreed to be answered on WhatsApp', exact: true }).check();
    await permission.getByLabel('How and when did the customer agree?', { exact: true }).fill('Asked for an answer on WhatsApp at the desk');
    await form.screenshot({ path: '.local/e2e/permission-entry-en.png' });
    const saved = page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/leads');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    const created = await saved; expect(created.status(), await created.text()).toBe(201); const leadId = (await created.json()).id as string;

    // The recorded answer is there without another form, for the manager and the agent.
    const me = await (await agent.request.get('/api/auth/me')).json(); const lead = (await (await page.request.get('/api/leads/' + leadId)).json()).lead;
    expect((await page.request.post(`/api/leads/${leadId}/assignment`, { headers, data: { version: lead.version, agentId: me.id, reason: 'Assign the owner' } })).status()).toBe(200);
    const opened = await agent.request.post(`/api/leads/${leadId}/conversations`, { headers }); expect(opened.status(), await opened.text()).toBe(201);
    const conversationId = (await opened.json()).id as string;
    const inbound = async (body: string) => { const response = await page.request.post('/__test__/ai-customer-inbound', {
      headers: { ...headers, authorization: 'Bearer ' + testToken }, data: { conversationId, body } }); expect(response.status(), await response.text()).toBe(200); };
    const unclear = 'I am at work, stop messaging me until tomorrow <img src=x onerror=alert(1)>'; await inbound(unclear);

    const { panel: agentPanel } = await showConversation(agent, leadId);
    const agentPermission = agentPanel.getByRole('region', { name: 'WhatsApp consent', exact: true });
    await expect(agentPermission.locator('[data-permission="GRANTED"]')).toContainText('Asked for an answer on WhatsApp at the desk');
    await expect(agentPermission.locator('[data-permission="UNKNOWN"]')).toContainText('Marketing messages');
    await expect(agentPermission.getByRole('button', { name: 'Edit consent', exact: true })).toHaveCount(0);
    const agentNotice = agentPanel.locator('[data-stop-request]'); await expect(agentNotice).toContainText(unclear);
    await expect(agentNotice.getByRole('button')).toHaveCount(0); // the agent may ask, the manager decides
    await expect(agentPanel.getByRole('button', { name: 'Queue message', exact: true })).toBeVisible();

    const { panel } = await showConversation(page, leadId); const notice = page.locator('[data-stop-request]'); // the panel is found by its English heading
    await expect(notice.getByRole('heading', { name: 'The customer may have asked to stop', exact: true })).toBeVisible(); await expect(panel.locator('img')).toHaveCount(0);
    await language(page, 'ar'); await page.setViewportSize({ width: 390, height: 844 });
    await expect(notice.getByRole('heading', { name: 'قد يكون العميل طلب التوقف', exact: true })).toBeVisible();
    await notice.scrollIntoViewIfNeeded(); await notice.screenshot({ path: '.local/e2e/permission-stop-ar.png' }); expect(await fits(page)).toBe(true);
    await page.evaluate(() => { document.documentElement.dataset.appearance = 'dark'; }); await notice.screenshot({ path: '.local/e2e/permission-stop-ar-dark.png' }); await page.evaluate(() => { document.documentElement.dataset.appearance = 'light'; });
    await notice.getByRole('combobox', { name: 'ماذا قصد العميل؟', exact: true }).selectOption({ label: 'لم يطلب التوقف' });
    await notice.getByRole('textbox', { name: 'سبب القرار', exact: true }).fill('طلب تأجيل الرسائل إلى المساء');
    await notice.getByRole('button', { name: 'حفظ القرار', exact: true }).click(); await expect(notice).toHaveCount(0);

    // A clear refusal is recorded from the customer's own message and stops the reply box.
    await inbound('إلغاء الاشتراك'); await page.setViewportSize({ width: 1280, height: 900 }); await language(page, 'en');
    await page.getByRole('button', { name: 'Back', exact: true }).click(); const again = (await showConversation(page, leadId)).panel;
    const consent = again.getByRole('region', { name: 'WhatsApp consent', exact: true });
    await expect(consent.locator('[data-permission="REVOKED"]')).toHaveCount(2); await expect(consent).toContainText('Message from the customer'); await expect(consent).toContainText('إلغاء الاشتراك');
    await consent.getByRole('button', { name: 'Edit consent', exact: true }).click();
    await consent.getByRole('combobox', { name: 'Replies to their inquiry', exact: true }).selectOption({ label: 'Agreed' });
    await expect(consent).toContainText('Removing a refusal needs new evidence from the customer');
    const evidence = consent.getByRole('textbox', { name: 'Evidence', exact: true }); await expect(evidence).toHaveValue(''); await expect(consent).not.toContainText(said('CUSTOMER_MESSAGE'));
    await consent.getByRole('textbox', { name: 'Consent source', exact: true }).fill('Phone call'); await evidence.fill('إلغاء الاشتراك');
    await consent.getByRole('button', { name: 'Save consent', exact: true }).click();
    await expect(consent.getByRole('alert')).toContainText('new evidence'); await consent.screenshot({ path: '.local/e2e/permission-edit-en.png' });
    await evidence.fill('Called back and asked us to continue');
    await consent.getByRole('button', { name: 'Save consent', exact: true }).click();
    await expect(consent.locator('[data-permission="GRANTED"]')).toContainText('Called back and asked us to continue');
    await expect(consent.locator('[data-permission="REVOKED"]')).toContainText('Marketing messages');
    await language(page, 'fr'); await page.setViewportSize({ width: 390, height: 844 }); await page.getByRole('region', { name: 'Consentement WhatsApp', exact: true }).screenshot({ path: '.local/e2e/permission-panel-fr.png' });
    expect(await fits(page)).toBe(true); await language(page, 'en');
  } finally { await context.close(); }
});

test('Form and file mappings say what each permission answer means and where it comes from', async ({ page }) => {
  const { password, testToken } = await fixture(); await page.setExtraHTTPHeaders({ 'x-e2e-rate-scope': randomUUID() });
  await login(page, 'manager@browser.test', password); const branchId = (await (await page.request.get('/api/auth/me')).json()).branchId as string;
  const post = async (url: string, data: object, status = 201) => { const response = await page.request.post(url, { headers, data }); expect(response.status(), await response.text()).toBe(status); return response.json(); };
  const name = 'Browser permission form ' + randomUUID().slice(0, 8); const connectionName = 'Permission website ' + randomUUID().slice(0, 8);
  const campaignId = (await post('/api/campaigns', { branchId, name, sourceKind: 'GENERIC_SOURCE', routingMethod: 'MANUAL' })).id as string;
  const connection = await post('/api/sources/generic/connections', { branchId, name: connectionName, reason: 'Synthetic website' });
  const sender = await requestContext.newContext({ baseURL: origin });
  try {
    const body = JSON.stringify({ testId: randomUUID() }); const at = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', Buffer.from(connection.signingSecret, 'hex')).update(`lead-operations.generic-source:test:v1\n${connection.id}\n${at}\n`).update(body).digest('hex');
    expect((await sender.post(new URL(connection.callbackPath, origin).pathname, { data: body, headers: { 'content-type': 'application/json', 'x-source-timestamp': at, 'x-source-signature': 'v1=' + signature } })).status()).toBe(202);
  } finally { await sender.dispose(); }
  const schemaPath = `/api/sources/generic/connections/${connection.id}/schema`;
  expect((await page.request.put(schemaPath, { headers, data: { version: 0, connectionVersion: 1, keys: ['name', 'phone', 'answer_me'], reason: 'Declare fields' } })).status()).toBe(200);
  const formId = (await (await page.request.get(schemaPath)).json()).schema.id as string;
  await post(`/api/sources/campaigns/${campaignId}/bindings`, { connectionId: connection.id, formId, requestId: randomUUID(), connectionVersion: 1, active: true, externalCampaignId: null, externalAdSetId: null, externalAdId: null, reason: 'Bind' });
  await page.reload(); await language(page, 'en'); await page.getByRole('button', { name: 'Campaigns', exact: true }).click(); await (await campaignRow(page, name)).getByRole('button', { name: 'Details', exact: true }).click();
  const sources = page.locator('.campaign-sources'); await sources.getByRole('button', { name: 'Field Mapping', exact: true }).click(); const mapping = sources.locator('.source-field-mapping');
  await mapping.getByRole('button', { name: 'Suggest mapping', exact: true }).click(); await mapping.getByRole('button', { name: 'Add field mapping', exact: true }).click();
  const entry = mapping.locator('.mapping-entry').last(); const index = await mapping.locator('.mapping-entry').count();
  await entry.getByLabel(`Source field ${index}`, { exact: true }).selectOption('answer_me'); await entry.getByLabel(`Platform field ${index}`, { exact: true }).selectOption('REPLY_PERMISSION');
  await expect(entry).toContainText('An answer that is not listed records no permission'); await expect(entry.getByLabel(`Value transformation ${index}`, { exact: true })).toBeDisabled();
  if (!await entry.getByLabel(`Source option value ${index}.1`, { exact: true }).count()) await entry.getByRole('button', { name: 'Add option conversion', exact: true }).click();
  await entry.getByLabel(`Source option value ${index}.1`, { exact: true }).fill('Yes, answer me on WhatsApp');
  await mapping.getByRole('textbox', { name: 'Mapping change reason', exact: true }).fill('Approve permission answers');
  await entry.getByLabel(`Platform option value ${index}.1`, { exact: true }).selectOption({ label: 'Refused' });
  await mapping.getByRole('button', { name: 'Publish mapping', exact: true }).click(); await expect(mapping.getByRole('alert')).toContainText('include at least one that means agreement');
  await entry.getByLabel(`Platform option value ${index}.1`, { exact: true }).selectOption({ label: 'Agreed' });
  for (const [key, value] of [['name', 'Preview person'], ['phone', '+15558765602'], ['answer_me', 'yes, answer me on whatsapp']] as const) await mapping.getByRole('textbox', { name: 'Preview ' + key, exact: true }).fill(value);
  await mapping.getByRole('button', { name: 'Preview mapping', exact: true }).click(); await expect(mapping.locator('[data-permission="REPLY"]')).toHaveText('Permission to answer on WhatsApp: Agreed');
  await mapping.getByRole('textbox', { name: 'Preview answer_me', exact: true }).fill('Perhaps'); await mapping.getByRole('button', { name: 'Preview mapping', exact: true }).click();
  await expect(mapping.locator('[data-reason="SOURCE_PERMISSION_ANSWER_UNMAPPED"]')).toContainText('no permission was recorded'); await expect(mapping.locator('[data-permission]')).toHaveCount(0);
  await mapping.getByRole('button', { name: 'Publish mapping', exact: true }).click(); await expect(mapping).toContainText('Published: v1');
  await language(page, 'ar'); await page.setViewportSize({ width: 390, height: 844 }); await entry.screenshot({ path: '.local/e2e/permission-mapping-ar.png' }); expect(await fits(page)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 900 }); await language(page, 'en');
  const target = (await post('/api/campaigns', { branchId, name: name + ' import', routingMethod: 'MANUAL' })).id as string;
  const csv = 'name,phone,agreed\r\nSara,+15558765603,true\r\nOmar,+15558765604,refused\r\nLina,+15558765605,maybe\r\n';
  const uploaded = await page.request.post('/api/lead-imports?' + new URLSearchParams({ branchId, campaignId: target, label: 'permission.csv', format: 'CSV', delimiter: ',', requestId: randomUUID() }),
    { headers: { ...headers, 'content-type': 'application/octet-stream' }, data: Buffer.from(csv) }); expect(uploaded.status(), await uploaded.text()).toBe(202); const fileId = (await uploaded.json()).id as string;
  expect((await page.request.post('/__test__/import-files', { headers: { ...headers, authorization: 'Bearer ' + testToken }, data: {} })).status()).toBe(200);
  await visitWorkspace(page, 'Leads'); await page.locator('summary').filter({ hasText: /^Lead imports$/ }).click(); const panel = page.locator('[data-import-workspace]');
  await panel.getByRole('button', { name: 'Inspect file · ' + fileId.slice(0, 8), exact: true }).click(); const columns = panel.locator('[data-import-mapping]');
  for (const [column, kind] of [[1, 'CONTACT_NAME'], [2, 'CONTACT_PHONE'], [3, 'REPLY_PERMISSION']] as const) await columns.getByRole('combobox', { name: 'Map column ' + column, exact: true }).selectOption(kind);
  const save = columns.getByRole('button', { name: 'Save mapping', exact: true }); await expect(save).toBeDisabled();
  await columns.getByRole('textbox', { name: 'Where do these permission answers come from?', exact: true }).fill('Signed enrolment sheets, January open day'); await save.click();
  await expect(columns).toContainText('Saved version: 1'); await expect(columns.getByRole('textbox', { name: 'Where do these permission answers come from?', exact: true })).toHaveValue('Signed enrolment sheets, January open day');
  await columns.getByRole('button', { name: 'Validate first rows', exact: true }).click(); const rows = columns.locator('[data-import-validation] tbody tr'); await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Permission to answer on WhatsApp: agreed'); await expect(rows.nth(1)).toContainText('Permission to answer on WhatsApp: refused');
  await expect(rows.nth(2)).toContainText('The permission value was not understood'); await columns.screenshot({ path: '.local/e2e/permission-import-en.png' });
});
