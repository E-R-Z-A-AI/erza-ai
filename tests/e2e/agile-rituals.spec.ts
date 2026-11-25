import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// The daily digest and the iteration report: built from the board, read in the Work screen, and kept quiet until something changes.
test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.ACC_SHOTS_DIR ?? '';
const HOUR = 3_600_000;
const headers = () => (signedIn());

async function project(request: APIRequestContext): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-rituals-'));
  return ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
}
const card = async (request: APIRequestContext, projectId: string, title: string) =>
  ((await (await request.post(`/api/projects/${projectId}/board/cards`, { headers: headers(), data: { title } })).json()) as { card: { id: string } }).card.id;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const [label, size] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`), fullPage: false });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('Today lists what waits on you and the daily summary settings stay saved', async ({ page, request }) => {
  const id = await project(request);
  const waiting = await card(request, id, 'Round the receipt totals');
  await request.post(`/api/projects/${id}/board/cards/${waiting}/move`, { headers: headers(), data: { status: 'in_review' } });

  await page.goto(`/#/work/${id}/today`);
  await expect(page.getByRole('region', { name: 'Waiting for you' })).toContainText('Round the receipt totals');
  await expect(page.getByRole('region', { name: 'Waiting for you' })).toContainText('waiting');

  const card_ = page.getByRole('complementary', { name: 'Daily summary' });
  await card_.getByRole('checkbox', { name: 'Send it to my Inbox each day' }).check();
  await card_.getByLabel('Time of day for the daily summary').selectOption('7');
  await card_.getByRole('checkbox', { name: /Also send it to the linked chat/ }).check();
  await shot(page, 'today');

  await page.reload();
  const again = page.getByRole('complementary', { name: 'Daily summary' });
  await expect(again.getByLabel('Time of day for the daily summary')).toHaveValue('7');
  await expect(again.getByRole('checkbox', { name: /Also send it to the linked chat/ })).toBeChecked();
  await expect(again.getByRole('checkbox', { name: 'Send it to my Inbox each day' })).toBeChecked();
  await again.getByRole('checkbox', { name: 'Send it to my Inbox each day' }).uncheck();
  await page.reload();
  await expect(page.getByRole('checkbox', { name: 'Send it to my Inbox each day' })).not.toBeChecked();
});

test('an ended round shows its report and what to change next time on its own page', async ({ page, request }) => {
  test.setTimeout(120_000);
  const id = await project(request);
  expect((await request.patch(`/api/projects/${id}`, { headers: headers(), data: { agile: { iterations: true } } })).ok()).toBe(true);
  const slow = await card(request, id, 'Price rounding');
  await request.post(`/api/projects/${id}/board/cards/${slow}/move`, { headers: headers(), data: { status: 'in_review' } });
  const made = (await (await request.post(`/api/projects/${id}/work/iterations`, { headers: headers(), data: { name: 'Checkout polish', goal: 'Receipts round correctly', startsAt: new Date(Date.now() - 3 * HOUR).toISOString(), endsAt: new Date(Date.now() - HOUR).toISOString() } })).json()) as { iteration: { id: string; version: number } };
  await request.patch(`/api/projects/${id}/work/iterations/${made.iteration.id}`, { headers: headers(), data: { version: made.iteration.version, cardIds: [slow] } });
  expect((await request.post(`/api/projects/${id}/work/iterations/${made.iteration.id}/commit`, { headers: headers(), data: {} })).ok()).toBe(true);

  await expect.poll(async () => ((await (await request.get(`/api/projects/${id}/work/iterations`, { headers: headers() })).json()) as { iterations: { state: string }[] }).iterations[0].state, { timeout: 60_000 }).toBe('ended');
  await page.goto(`/#/work/${id}/rounds/${made.iteration.id}`);
  await expect(page.getByRole('region', { name: 'Report' })).toContainText('0 of 1 approved');
  await expect(page.getByRole('region', { name: 'What to change next time' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Finish round' })).toBeVisible();
  await shot(page, 'round-report');

  const inbox = await request.get('/api/inbox', { headers: headers() });
  const items = ((await inbox.json()) as { items: { kind: string; title: string; projectId: string | null }[] }).items;
  const notes = items.filter((i) => i.projectId === id && i.kind === 'note' && i.title.startsWith('Round review'));
  expect(notes).toHaveLength(1);
  expect((notes[0] as unknown as { open: { view: string; path: string } }).open).toMatchObject({ view: 'work', path: `rounds/${made.iteration.id}` });
});
