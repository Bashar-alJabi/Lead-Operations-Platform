import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('en');
  await page.getByLabel('Email', {exact:true}).fill(email);
  await page.getByLabel('Password', {exact:true}).fill(password);
  await page.getByRole('button', {name:'Sign in',exact:true}).click();
  await expect(page.getByRole('button',{name:'Account menu',exact:true})).toBeVisible();
}

test('Agent creates, filters, reschedules and closes assigned follow-ups in the work center', async ({ browser, baseURL }) => {
  const {password} = JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  const managerContext = await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()}});
  const agentContext = await browser.newContext({extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()},viewport:{width:840,height:950}});
  const manager = await managerContext.newPage();
  const agent = await agentContext.newPage();
  try {
    await signIn(manager,'manager@browser.test',password);
    await signIn(agent,'agent@browser.test',password);
    const origin = new URL(baseURL!).origin;
    const headers = {origin};
    const { branchId } = await (await manager.request.get('/api/auth/me')).json();
    const { id: agentId } = await (await agent.request.get('/api/auth/me')).json();
    const campaign = await manager.request.post('/api/campaigns',{headers,data:{branchId,name:'Follow-up work center',routingMethod:'MANUAL'}});
    expect(campaign.status()).toBe(201);
    const {id:campaignId} = await campaign.json();
    expect((await manager.request.post(`/api/campaigns/${campaignId}/activate`,{headers})).status()).toBe(200);
    const makeLead = async (label: string, phone: string) => {
      const response = await manager.request.post('/api/leads',{headers,data:{branchId,campaignId,contact:{name:label,phone}}});
      expect(response.status()).toBe(201);
      return (await response.json()).id as string;
    };
    const lead = await makeLead('Work center customer assigned','+15553338517');
    await makeLead('Work center customer unassigned','+15553338518');
    expect((await manager.request.post(`/api/leads/${lead}/assignment`,{headers,data:{version:1,agentId}})).status()).toBe(200);

    await agent.getByRole('button',{name:'My tasks',exact:true}).click();
    await expect(agent.getByRole('region',{name:'Tasks & follow-ups'})).toBeVisible();
    await expect(agent.getByRole('combobox',{name:'Status',exact:true})).toHaveValue('OPEN');
    const createTask = async (description: string) => {
      await agent.getByRole('button',{name:'New follow-up',exact:true}).click();
      const dialog = agent.getByRole('dialog',{name:'Schedule a follow-up'});
      await dialog.getByLabel('Search assigned leads',{exact:true}).fill('Work center customer');
      await expect(dialog.locator('option',{hasText:'Work center customer assigned'})).toHaveCount(1);
      await expect(dialog.locator('option',{hasText:'Work center customer unassigned'})).toHaveCount(0);
      await dialog.getByRole('combobox',{name:'Assigned lead',exact:true}).selectOption(lead);
      await expect(dialog.getByText('Scheduling time zone',{exact:false})).toBeVisible();
      await dialog.getByLabel('Due at',{exact:true}).fill('2042-06-11T13:15');
      await dialog.getByRole('combobox',{name:'Priority',exact:true}).selectOption('HIGH');
      await dialog.getByLabel('Task details',{exact:true}).fill(description);
      await dialog.getByRole('button',{name:'Create follow-up',exact:true}).click();
      await expect(dialog).toHaveCount(0);
    };
    await createTask('Call to confirm application');
    await agent.getByRole('button',{name:/^Upcoming/}).click();
    await agent.getByLabel('Search tasks',{exact:true}).fill('confirm application');
    const task = agent.getByRole('row').filter({hasText:'Call to confirm application'});
    await expect(task).toBeVisible();
    await task.locator('summary').click();
    await task.getByRole('button',{name:'Edit',exact:true}).click();
    const edit = agent.getByRole('dialog',{name:'Edit follow-up'});
    await edit.getByLabel('Due at',{exact:true}).fill('2042-06-12T13:15');
    await edit.getByRole('button',{name:'Save',exact:true}).click();
    await expect(edit).toHaveCount(0);
    await task.locator('summary').click();
    await task.getByRole('button',{name:'Complete',exact:true}).click();
    const complete = agent.getByRole('dialog',{name:'Complete follow-up'});
    await complete.getByLabel('Outcome (optional)',{exact:true}).fill('Customer accepted');
    await complete.getByRole('button',{name:'Complete',exact:true}).click();
    await expect(task).toHaveCount(0);
    await agent.getByRole('button',{name:/^Completed/}).click();
    await expect(task).toContainText('Customer accepted');

    await agent.getByLabel('Search tasks',{exact:true}).clear();
    await agent.getByRole('combobox',{name:'Status',exact:true}).selectOption('OPEN');
    await createTask('Follow up on appointment');
    const appointment = agent.getByRole('row').filter({hasText:'Follow up on appointment'});
    await appointment.locator('summary').click();
    await appointment.getByRole('button',{name:'Cancel follow-up',exact:true}).click();
    const cancel = agent.getByRole('dialog',{name:'Cancel follow-up'});
    await cancel.getByRole('button',{name:'Confirm cancellation',exact:true}).click();
    await expect(cancel).toBeVisible();
    await cancel.getByLabel('Reason',{exact:true}).fill('Appointment already confirmed');
    await cancel.getByRole('button',{name:'Confirm cancellation',exact:true}).click();
    await expect(cancel).toHaveCount(0);
    await agent.getByRole('combobox',{name:'Status',exact:true}).selectOption('CANCELLED');
    await expect(appointment).toContainText('Appointment already confirmed');
    await appointment.locator('summary').click();
    await appointment.getByRole('button',{name:'Open lead',exact:true}).click();
    await expect(agent.getByText('Work center customer assigned',{exact:true}).first()).toBeVisible();
    await expect(agent.getByRole('tab',{name:'Follow-ups',exact:true})).toHaveAttribute('aria-selected','true');
    await agent.getByRole('button',{name:'My tasks',exact:true}).click();
    await agent.getByRole('button',{name:'New follow-up',exact:true}).press('Enter');
    await expect(agent.getByRole('dialog',{name:'Schedule a follow-up'})).toBeVisible();
    await agent.keyboard.press('Escape');
    await expect(agent.getByRole('button',{name:'New follow-up',exact:true})).toBeFocused();
    const appearance = agent.getByRole('button',{name:/^Appearance:/});
    if (await appearance.getAttribute('aria-pressed')==='false') await appearance.click();
    await expect(agent.locator('html')).toHaveAttribute('data-appearance','dark');
    await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('fr');
    await expect(agent.getByRole('button',{name:'Nouveau suivi',exact:true})).toBeVisible();
    await agent.getByRole('combobox',{name:'Language',exact:true}).selectOption('ar');
    await agent.setViewportSize({width:390,height:844});
    await expect(agent.locator('html')).toHaveAttribute('dir','rtl');
    await expect(agent.getByRole('button',{name:'متابعة جديدة',exact:true})).toBeVisible();
    expect(await agent.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
  } finally {
    await Promise.all([managerContext.close(),agentContext.close()]);
  }
});
