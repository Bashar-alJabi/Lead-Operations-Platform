import { visitWorkspace } from './workspace-navigation.js';
import { expect, test } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { headers } from './returning-conversation-fixture.js';

test('Lead workspace starts with scoped essentials on a throttled mobile connection', async ({ browser }) => {
  const { password } = JSON.parse(await readFile('.local/e2e/fixture.json','utf8')) as {password:string};
  const result = [];
  for (const role of ['manager','agent']) {
    const context = await browser.newContext({ viewport:{width:390,height:844},extraHTTPHeaders:{'x-e2e-rate-scope':randomUUID()} });
    try {
      expect((await context.request.post('/api/auth/login',{headers,data:{email:`${role}@browser.test`,password}})).ok()).toBe(true);
      const page = await context.newPage();
      const network = await context.newCDPSession(page);
      await network.send('Network.enable');
      await network.send('Network.emulateNetworkConditions',{offline:false,latency:100,downloadThroughput:160*1024,uploadThroughput:64*1024});
      for (const run of ['cold','warm']) {
        const trace:string[] = [];
        const collect = (request: {url():string;method():string}) => {
          const path = new URL(request.url()).pathname;
          if (path.startsWith('/api/')) trace.push(`${request.method()} ${path}`);
        };
        page.on('request',collect);
        const start = performance.now();
        await page.goto('/');
        await visitWorkspace(page,'Leads');
        await expect(page.locator('[data-lead-row]').first()).toBeVisible();
        const tableMs = Math.round(performance.now()-start);
        await page.waitForLoadState('networkidle');
        page.off('request',collect);
        result.push({role,run,tableMs,requests:trace});
      }
    } finally { await context.close(); }
  }
  console.log('Batch B startup profile: '+JSON.stringify(result));
  for (const run of result) {
    expect(run.requests.filter(path=>path==='GET /api/leads')).toHaveLength(1);
    expect(run.requests.filter(path=>/lead-exports|lead-imports|\/imports\/|google\/exports/.test(path))).toEqual([]);
  }
});
