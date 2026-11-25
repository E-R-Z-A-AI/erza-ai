import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const headers = () => (signedIn());
const api = (projectId: string, p: string) => `/api/projects/${projectId}${p}`;

// A fixed folder name keeps the project's name, and so its card prefix, the same in every run.
async function project(request: APIRequestContext, name: string): Promise<string> {
  const folder = path.join(os.tmpdir(), name);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  return ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
}
const card = async (request: APIRequestContext, projectId: string, title: string, extra: Record<string, unknown> = {}) =>
  ((await (await request.post(api(projectId, '/board/cards'), { headers: headers(), data: { title, ...extra } })).json()) as { card: { id: string } }).card.id;

async function settle(page: import('@playwright/test').Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(2, 2);
  await page.waitForTimeout(400);
}

test('Big jobs, in the dark theme at desktop width', async ({ page, request }) => {
  const id = await project(request, 'erza-golden-jobs');
  const epic = await card(request, id, 'Faster checkout', { kind: 'epic' });
  const a = await card(request, id, 'Round line totals', { parentId: epic });
  const b = await card(request, id, 'Round the receipt', { parentId: epic });
  await card(request, id, 'Document it', { parentId: epic });
  await request.post(api(id, `/board/cards/${a}/done`), { headers: headers(), data: {} });
  await request.post(api(id, `/board/cards/${b}/move`), { headers: headers(), data: { status: 'in_review' } });
  await card(request, id, 'Empty cart message', { kind: 'epic' });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/work/${id}/jobs`);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await expect(page.getByRole('list', { name: 'Big jobs' })).toContainText('Faster checkout');
  await settle(page);
  await expect(page.locator('main')).toHaveScreenshot('big-jobs-desktop-dark.png', { animations: 'disabled', caret: 'hide', mask: [page.locator('[data-volatile]')], maxDiffPixels: 150 });
});

test('Plan with a planned round, in the light theme at desktop width', async ({ page, request }) => {
  const id = await project(request, 'erza-golden-plan');
  const a = await card(request, id, 'Round line totals');
  const b = await card(request, id, 'Round the receipt');
  await card(request, id, 'Document it');
  await card(request, id, 'Empty cart message');
  await request.put(api(id, `/work/cards/${a}/estimate`), { headers: headers(), data: { usd: 4, reviewRounds: 2 } });
  await request.put(api(id, `/work/cards/${b}/estimate`), { headers: headers(), data: { usd: 3, reviewRounds: 1 } });
  await request.patch(api(id, ''), { headers: headers(), data: { agile: { iterations: true } } });
  const made = (await (await request.post(api(id, '/work/iterations'), { headers: headers(), data: { name: 'Checkout polish', goal: 'Receipts round correctly', startsAt: '2030-03-04T09:00:00.000Z', endsAt: '2030-03-10T17:00:00.000Z' } })).json()) as { iteration: { id: string; version: number } };
  const patched = await request.patch(api(id, `/work/iterations/${made.iteration.id}`), { headers: headers(), data: { version: made.iteration.version, cardIds: [a, b], capacity: { reviews: 5, usd: 8 } } });
  expect(patched.ok()).toBe(true);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/work/${id}/plan`);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await expect(page.getByRole('region', { name: 'Next round' })).toContainText('That fits.');
  await settle(page);
  await expect(page.locator('main')).toHaveScreenshot('plan-desktop-light.png', { animations: 'disabled', caret: 'hide', mask: [page.locator('[data-volatile]')], maxDiffPixels: 150 });
});
