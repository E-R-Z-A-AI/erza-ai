import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { writeKitTask } from '../support/kit-tasks.ts';
import { signedIn } from './token.ts';

const headers = () => (signedIn());

test('a whole kit scope lands on its own as a parent with wired sub-tasks, and a card can wait for something found mid-work', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-board-deps-'));
  writeKitTask(folder, { id: 'T-001', state: 'ready', title: 'Lay the base' });
  writeKitTask(folder, { id: 'T-002', state: 'ready', title: 'Build on it', needs: ['T-001'] });
  const made = await request.post('/api/projects', { headers: headers(), data: { path: folder } });
  const projectId = ((await made.json()) as { project: { id: string } }).project.id;

  await page.goto(`/#/work/${projectId}`);
  await expect(page.getByText('From the kit')).toBeHidden();
  await expect(page.locator('[data-card-open]', { hasText: 'Lay the base' })).toBeVisible();
  await page.goto(`/#/work/${projectId}/jobs`);
  await expect(page.getByRole('link', { name: 'S-001: Demo' })).toBeVisible();
  await page.goto(`/#/work/${projectId}`);
  await expect(page.getByText(/Waiting for [A-Z]+-\d+/)).toBeVisible();

  await page.locator('[data-card-open]', { hasText: 'Lay the base' }).click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  await panel.getByRole('button', { name: 'Needs something first' }).click();
  await panel.getByPlaceholder('What has to happen first?').fill('Order the parts');
  await panel.getByRole('button', { name: 'Add and wait for it' }).click();
  await expect(panel.getByText('The kit task was not changed')).toBeVisible();

  const list = await request.get(`/api/projects/${projectId}/board/cards`, { headers: headers() });
  const cards = ((await list.json()) as { cards: { id: string; title: string; status: string; blockedReason: string | null }[] }).cards;
  const base = cards.find((c) => c.title === 'Lay the base')!;
  expect(base.status).toBe('todo');
  expect(base.blockedReason).toBeNull();
  await page.keyboard.press('Escape');
  const baseTile = page.locator(`[data-card="${base.id}"]`);
  await expect(baseTile.getByText(/Waiting for [A-Z]+-\d+/)).toBeVisible();
  await expect(baseTile.getByRole('button', { name: 'Try again' })).toHaveCount(0);

  const order = cards.find((c) => c.title === 'Order the parts')!;
  await request.post(`/api/projects/${projectId}/board/cards/${order.id}/done`, { headers: headers(), data: {} });
  const after = await request.get(`/api/projects/${projectId}/board/cards`, { headers: headers() });
  expect(((await after.json()) as { cards: { id: string; status: string }[] }).cards.find((c) => c.id === base.id)?.status).toBe('todo');
});
