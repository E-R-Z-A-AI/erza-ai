import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { node, open, seed } from './workflow-support.ts';
import { TRIAGE } from './workflow-triage.ts';

const OUT = process.env.ACC_SHOTS_DIR;
const theme = (page: Page, mode: 'light' | 'dark') => page.evaluate((m) => document.documentElement.setAttribute('data-theme', m), mode);

for (const [form, size] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`a 16-step triage workflow opens laid out, ${form}`, async ({ page }) => {
    await page.setViewportSize(size);
    const id = await seed(page, `Triage ${form}`, TRIAGE);
    await open(page, id);
    await expect(node(page, 'end')).toBeVisible();
    for (const mode of ['light', 'dark'] as const) {
      await page.reload();
      await expect(node(page, 'end')).toBeVisible();
      await theme(page, mode);
      await page.waitForTimeout(300);
      if (!OUT) continue;
      fs.mkdirSync(OUT, { recursive: true });
      const tag = `${OUT}/${process.env.ACC_SHOTS_TAG ?? 'shot'}-${form}-${mode}`;
      await page.screenshot({ path: `${tag}.png` });
      await page.getByRole('button', { name: 'Fit to view' }).click();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${tag}-fit.png` });
    }
  });
}
