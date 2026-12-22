import {test, expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import {login} from './returning-conversation-fixture.js';

test('An open preview and inbox refresh even when the unread indicator stays true and respect Retry-After',async({page})=>{
  const {password}=JSON.parse(await readFile('.local/e2e/fixture.json','utf8'));
  let count=1,requests=0,limited=false;
  await page.route('**/api/notifications/indicator',r=>r.fulfill({json:{hasUnread:true}}));
  await page.route('**/api/notifications?**',r=>{
    requests++;
    if(limited)return r.fulfill({status:429,headers:{'retry-after':'90'},json:{error:'RATE_LIMIT_EXCEEDED'}});
    return r.fulfill({json:{nextCursor:null,unreadCount:count,items:[{
      id:'00000000-0000-4000-8000-000000000001',eventType:'LEAD_CREATED',createdAt:'2026-01-01T10:00:00Z',
      title:'Scoped update '+count,body:'Synthetic notification',isRead:false,mandatory:false,version:0,
    }]}});
  });
  await login(page,'manager@browser.test',password);
  await page.clock.install();
  await page.getByRole('button',{name:'Open notification center',exact:true}).click();
  const badge=page.locator('.notification-preview-count');
  await expect(badge).toContainText('1');
  count=2;
  await page.clock.fastForward(31000);
  await expect(badge).toContainText('2');
  await expect(page.getByText('Scoped update 2',{exact:true})).toBeVisible();
  expect(requests).toBe(2);
  await page.getByRole('button',{name:'View all notifications',exact:true}).click();
  const center=page.locator('[data-notification-center]');
  await expect(center).toContainText('Scoped update 2');
  count=3;
  await page.clock.fastForward(31000);
  await expect(center).toContainText('Scoped update 3');
  limited=true;
  await page.clock.fastForward(31000);
  const refresh=center.getByRole('button',{name:'Refresh notifications',exact:true});
  await expect(refresh).toBeDisabled();
  const before=requests;
  await page.clock.fastForward(61000);
  expect(requests).toBe(before);
  await expect(refresh).toBeDisabled();
  limited=false;
  await page.clock.fastForward(31000);
  await expect(refresh).toBeEnabled();
  await refresh.click();
  await expect(center.getByRole('alert')).toHaveCount(0);
});
