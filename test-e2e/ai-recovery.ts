import { expect, type Page } from '@playwright/test';

export async function restoreSyntheticAI(manager: Page, connectionId: string, origin: string) {
  async function health() {
    const response = await manager.request.get('/api/ai/connections?id=' + connectionId);
    expect(response.status()).toBe(200);
    const item = (await response.json()).items.find((row: { id: string }) => row.id === connectionId);
    expect(item).toBeDefined();
    return item;
  }
  const expired = await health();
  expect(expired.status).toBe('AUTH_EXPIRED');
  const probe = await manager.request.post('/api/ai/connections/' + connectionId + '/test', {
    headers: { origin }, data: { version: expired.version },
  });
  expect(probe.status()).toBe(200);
  expect((await probe.json()).state).toBe('VERIFIED');
  expect((await health()).status).toBe('CONNECTED');
}
