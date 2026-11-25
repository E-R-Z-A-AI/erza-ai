import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { harnessRepo } from '../support/fixture.ts';
import { signedIn } from './token.ts';

const headers = () => (signedIn());
const LONG_BUILT = '❌ Not built: not started because the acceptance criteria S02-AC1 and S02-AC2 wait for the parser';

test('a project in study mode says so on Board, Harness and the composer, and warns before work that needs to write', async ({ page, request }) => {
  const root = harnessRepo('e2e-study', 'study-demo');
  fs.writeFileSync(path.join(root, '.agents/specs/02-parser.md'), '# 02 — Parser\n\n**Status:** draft · **Plan:** none\n');
  const index = path.join(root, '.agents/specs/SPEC-INDEX.md');
  fs.appendFileSync(index, `| 02 | Parser | P1 | shared | ${LONG_BUILT} |\n`);
  const projectId = ((await (await request.post('/api/projects', { headers: headers(), data: { path: root } })).json()) as { project: { id: string } }).project.id;
  await request.post(`/api/projects/${projectId}/board/cards`, { headers: headers(), data: { title: 'Write the parser' } });
  expect((await request.put(`/api/projects/${projectId}/runs/study`, { headers: headers(), data: { on: true } })).ok()).toBe(true);

  await page.goto(`/#/work/${projectId}`);
  const notice = page.getByRole('status').filter({ hasText: 'Study mode: agents here only read' });
  await expect(notice).toBeVisible();

  await page.goto(`/#/harness/${projectId}/specs`);
  await expect(notice).toBeVisible();
  const built = page.getByText(/Not built: not started because the acceptance criteria S02-AC1/);
  await expect(built).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const box = await built.boundingBox();
    expect(box && box.height).toBeGreaterThan(20);
    expect(await built.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole('button', { name: 'Write a spec with an agent' }).click();
  const dialog = page.getByRole('dialog', { name: 'Study mode is on' });
  await expect(dialog).toContainText('can only read');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page).toHaveURL(/#\/harness\//);
  await page.getByRole('button', { name: 'Write a spec with an agent' }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/#\/sessions/);
  await expect(page.getByRole('status').filter({ hasText: 'Study mode: agents here only read' })).toBeVisible();

  await page.goto(`/#/harness/${projectId}/specs`);
  await page.getByRole('button', { name: 'Write a spec with an agent' }).click();
  await dialog.getByRole('button', { name: 'Open the setting' }).click();
  await expect(page).toHaveURL(/#\/overview/);
  await expect(page.getByRole('button', { name: 'Turn study mode off' })).toBeVisible();
});

test('the harness intro opens on the first visit, then stays closed until it is opened again', async ({ page, request }) => {
  const root = harnessRepo('e2e-intro', 'intro-demo');
  const projectId = ((await (await request.post('/api/projects', { headers: headers(), data: { path: root } })).json()) as { project: { id: string } }).project.id;
  await page.addInitScript(() => { try { if (!sessionStorage.getItem('intro-cleared')) { localStorage.removeItem('acc-harness-intro'); sessionStorage.setItem('intro-cleared', '1'); } } catch { /* storage unavailable */ } });
  const steps = page.getByRole('list', { name: 'How the harness works' });
  await page.goto(`/#/harness/${projectId}`);
  await expect(steps).toBeVisible();
  await page.reload();
  await expect(page.getByText('How the harness works', { exact: true })).toBeVisible();
  await expect(steps).toBeHidden();
  await page.getByText('How the harness works', { exact: true }).click();
  await expect(steps).toBeVisible();
  await page.reload();
  await expect(steps).toBeVisible();
});
