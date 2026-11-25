import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { call, node, open, seed } from './workflow-support.ts';
import { TRIAGE } from './workflow-triage.ts';

const OUT = process.env.ACC_SHOTS_DIR;
const TAG = process.env.ACC_SHOTS_TAG ?? 'shot';
const theme = (page: Page, mode: 'light' | 'dark') => page.evaluate((m) => document.documentElement.setAttribute('data-theme', m), mode);
const stepsOpener = (page: Page) => page.getByRole('button', { name: /^(Steps panel|Add a step)$/ });
const stepsMenu = (page: Page) => page.getByRole('complementary', { name: 'Steps' });
const fullView = (page: Page) => page.getByRole('button', { name: 'Open full view' });

async function finishedRun(page: Page, id: string): Promise<string> {
  const { runId } = await call(page, 'post', `/api/workflows/${id}/runs`, {});
  for (let i = 0; i < 60; i++) {
    const { run } = await call(page, 'get', `/api/workflow-runs/${runId}`);
    if (['finished', 'failed', 'cancelled'].includes(run.status)) return runId;
    for (const w of run.openInterrupts ?? []) await call(page, 'post', `/api/workflow-runs/${runId}/interrupts/${w.id}`, { decision: 'approve' });
    await page.waitForTimeout(300);
  }
  return runId;
}

for (const [form, size] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`p1ui shots, ${form}`, async ({ page }) => {
    test.skip(!OUT, 'ACC_SHOTS_DIR is not set');
    fs.mkdirSync(OUT!, { recursive: true });
    await page.setViewportSize(size);
    const id = await seed(page, `Triage ${form}`, TRIAGE, true);
    const runId = await finishedRun(page, id);
    for (const mode of ['light', 'dark'] as const) {
      const shot = (name: string) => page.screenshot({ path: `${OUT}/${TAG}-${form}-${mode}-${name}.png` });
      await page.goto('about:blank');
      await open(page, id);
      await expect(node(page, 'end')).toBeVisible();
      await theme(page, mode);
      await page.waitForTimeout(400);
      await shot('1-open');
      if (!(await stepsMenu(page).isVisible())) await stepsOpener(page).click();
      await expect(stepsMenu(page)).toBeVisible();
      await page.waitForTimeout(300);
      await shot('2-steps');
      await page.evaluate((r) => sessionStorage.setItem('acc-draft:focus:workflows', r), runId);
      await page.goto('about:blank');
      await open(page, id, 'classify');
      await theme(page, mode);
      await page.waitForTimeout(900);
      if (await fullView(page).count()) { await fullView(page).click(); await page.waitForTimeout(500); }
      await shot('3-details');
    }
  });
}

test('p1ui shots, other screens', async ({ page }) => {
  test.skip(!OUT, 'ACC_SHOTS_DIR is not set');
  fs.mkdirSync(OUT!, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await seed(page, 'Release triage', TRIAGE, true);
  const runId = await finishedRun(page, id);
  for (const mode of ['light', 'dark'] as const) {
    const shot = (name: string) => page.screenshot({ path: `${OUT}/${TAG}-extra-${mode}-${name}.png` });
    await page.goto('about:blank');
    await page.evaluate((r) => sessionStorage.setItem('acc-draft:focus:workflows', r), runId).catch(() => undefined);
    await open(page, id, 'classify');
    await theme(page, mode);
    await page.evaluate((r) => sessionStorage.setItem('acc-draft:focus:workflows', r), runId);
    await page.goto('about:blank');
    await open(page, id, 'route');
    await theme(page, mode);
    await page.waitForTimeout(900);
    await shot('docked');
    await page.getByRole('button', { name: 'Add a note' }).click();
    await page.locator('[data-note]').getByLabel('Note').fill('Refunds over the limit go to a person.');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.waitForTimeout(700);
    await shot('export');
    await page.keyboard.press('Escape');
    if (!(await page.getByRole('tab', { name: 'Runs' }).isVisible())) await page.getByRole('button', { name: 'Test', exact: true }).click();
    await page.getByRole('tab', { name: 'Runs' }).click();
    await page.waitForTimeout(500);
    await shot('runs');
    await page.goto('/#/workflows');
    await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible();
    await page.getByRole('button', { name: 'Start from a template' }).click();
    await page.waitForTimeout(600);
    await shot('templates');
  }
});
