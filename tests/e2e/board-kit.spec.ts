import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { writeKitTask } from '../support/kit-tasks.ts';
import { signedIn } from './token.ts';

const headers = () => (signedIn());

test('a kit task becomes a linked card, and a done task is proposed, never applied', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-board-kit-'));
  writeKitTask(folder, { id: 'T-001', state: 'active', title: 'Round the prices', accept: ['Rounds to cents'], report: '## Progress\nHalf way.\n' });
  const made = await request.post('/api/projects', { headers: headers(), data: { path: folder } });
  const projectId = ((await made.json()) as { project: { id: string } }).project.id;

  await page.goto(`/#/work/${projectId}`);
  await expect(page.locator('[data-card-open]', { hasText: 'Round the prices' })).toBeVisible();
  await expect(page.getByText('From the kit')).toBeHidden();

  await page.locator('[data-card-open]', { hasText: 'Round the prices' }).click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  const kit = panel.getByRole('region', { name: 'Kit task' });
  await expect(kit).toContainText('S-001/T-001');
  await expect(kit).toContainText('Active');
  await expect(panel).toContainText('Rounds to cents');
  await kit.getByRole('button', { name: 'Open REPORT.md' }).click();
  await expect(kit.getByText('Half way.')).toBeVisible();
  await expect(kit.getByText('The kit task is done')).toBeHidden();

  writeKitTask(folder, { id: 'T-001', state: 'done', title: 'Round the prices' });
  await page.reload();
  await page.locator('[data-card-open]', { hasText: 'Round the prices' }).click();
  await expect(panel.getByText('The kit task is done. Move to Done?')).toBeVisible();
  const list = await request.get(`/api/projects/${projectId}/board/cards`, { headers: headers() });
  expect(((await list.json()) as { cards: { title: string; status: string }[] }).cards.find((c) => c.title === 'Round the prices')!.status).toBe('todo');

  await panel.getByRole('button', { name: 'Mark done' }).click();
  await expect(panel.getByText('The kit task is done. Move to Done?')).toBeHidden();
  const after = await request.get(`/api/projects/${projectId}/board/cards`, { headers: headers() });
  expect(((await after.json()) as { cards: { title: string; status: string }[] }).cards.find((c) => c.title === 'Round the prices')!.status).toBe('done');
});

test('a spec with no tasks is listed, and Break it into cards opens a session draft', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-board-kit-spec-'));
  fs.mkdirSync(path.join(folder, '.agents', 'specs'), { recursive: true });
  fs.writeFileSync(path.join(folder, '.agents', 'specs', '39-rounding.md'), '# 39 - Rounding\n\nRound to cents.\n');
  const projectId = ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;

  await page.goto(`/#/work/${projectId}`);
  await page.getByText('From the kit: 1 spec with no tasks').click();
  await expect(page.getByText('Spec 39: no tasks yet')).toBeVisible();
  await page.getByRole('button', { name: 'Break .agents/specs/39-rounding.md into cards' }).click();
  await expect(page).toHaveURL(/sessions/);
  expect(await page.evaluate((id) => sessionStorage.getItem(`acc-draft:${id}`), projectId)).toContain('.agents/specs/39-rounding.md');
});

test('a card whose kit task was cancelled says so on the tile, and the panel names who is responsible', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-board-kit-closed-'));
  writeKitTask(folder, { id: 'T-001', state: 'cancelled', title: 'Dropped idea' });
  const projectId = ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
  await request.post(`/api/projects/${projectId}/board/kit/cards`, { headers: headers(), data: { ref: 'S-001/T-001' } });

  await page.goto(`/#/work/${projectId}`);
  const open = page.locator('[data-card-open]', { hasText: 'Dropped idea' });
  await expect(open).toBeVisible();
  await expect(page.getByText('Kit task cancelled')).toBeVisible();
  await open.click();
  await expect(page.getByRole('region', { name: 'Kit task' })).toContainText('Responsible: dana');
  await expect(page.getByRole('region', { name: 'Kit task' })).not.toContainText('Owner');
});
