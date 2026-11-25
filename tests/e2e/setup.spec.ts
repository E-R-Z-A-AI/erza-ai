import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { removeTree } from '../support/fixture.ts';
import { launchServer, type ServerProcess } from '../support/server-process.ts';
import { pairPage } from './token.ts';

const scratch = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-setup-${process.env.ACC_E2E_RUN}`);
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
const STEPS = ['Welcome', 'This computer', 'Agents', 'Keys', 'First project', 'Safety', 'Done'];
let server: ServerProcess;
let url: string;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  removeTree(scratch);
  fs.mkdirSync(scratch, { recursive: true });
  server = await launchServer(path.join(scratch, 'data'), { ACC_UI_LANGUAGE: 'en', ACC_KNOWLEDGE_AUTO_INDEX: '0', ACC_AGENT_DISCOVER_LOCAL: '0', ACC_MCP_CODEX_DISCOVERY: '0' });
  await server.ready();
  url = `http://127.0.0.1:${server.port}`;
});
test.afterAll(async () => { await server?.stop(); removeTree(scratch); });

async function open(browser: Browser, width = 1280): Promise<Page> {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width, height: 900 } })).newPage();
  await pairPage(page, url);
  return page;
}

async function noAxeViolations(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${where}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

// Four English words in a row, outside commands and the technical details: a sentence left untranslated.
const englishLeft = (page: Page) => page.getByRole('region', { name: 'إعداد ERZA' }).evaluate((root) => {
  const copy = root.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('code, pre, details, bdi, select option').forEach((n) => n.remove());
  return (copy.innerText.match(/\b[A-Za-z]{2,}(?:[ ,.:'-]+[A-Za-z]{2,}){3,}/g) ?? []);
});

test('a new data folder opens setup by itself; every screen passes axe and can be skipped to Home', async ({ browser }) => {
  const page = await open(browser);
  const setup = page.getByRole('region', { name: 'Set up ERZA' });
  await expect(setup.getByRole('heading', { name: 'Welcome', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/#\/setup$/);
  for (const [i, name] of STEPS.entries()) {
    await expect(setup.getByRole('button', { name }).and(page.locator('[aria-current="step"]'))).toBeVisible({ timeout: 60_000 });
    if (name === 'This computer') await expect(setup.getByRole('button', { name: 'Check again' })).toBeEnabled({ timeout: 60_000 });
    await noAxeViolations(page, name);
    if (i < STEPS.length - 1) await setup.getByRole('button', { name: 'Next', exact: true }).click();
  }
  await expect(setup.getByRole('heading', { name: 'Ready to start' })).toBeVisible();
  // Setup resumes where it was left, after a reload as after a restart.
  await page.reload();
  await expect(setup.getByRole('heading', { name: 'Ready to start' })).toBeVisible({ timeout: 60_000 });
  await setup.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page).toHaveURL(/#\/home$/);
  await expect(setup).toHaveCount(0);
  await page.goto(`${url}/`);
  await expect(page.getByRole('heading', { name: 'ERZA', exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/#\/setup/);
});

test('in Arabic every screen reads right to left with no English sentence, commands stay left to right, and it fits a phone', async ({ browser }) => {
  await server.api('/api/setup/reset', { method: 'POST' });
  const page = await open(browser, 390);
  await page.goto(`${url}/#/setup`);
  await page.getByRole('radio', { name: 'العربية' }).click();
  const setup = page.getByRole('region', { name: 'إعداد ERZA' });
  await expect(setup).toBeVisible();
  await expect(page.locator('[dir="rtl"][lang="ar"]').first()).toBeVisible();
  for (let i = 0; i < STEPS.length; i++) {
    await expect(setup.getByRole('heading', { level: 2 })).toBeVisible({ timeout: 60_000 });
    if (i === 1) await expect(setup.getByRole('button', { name: 'افحص مرة أخرى' })).toBeEnabled({ timeout: 60_000 });
    expect(await englishLeft(page), `screen ${i + 1}`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `screen ${i + 1} fits 390px`).toBe(true);
    await noAxeViolations(page, `ar ${i + 1}`);
    if (i === 1) {
      // The confirm shows the exact command, left to right; cancelling runs nothing.
      const install = setup.getByRole('button', { name: 'ثبِّت' }).first();
      if (await install.count()) {
        await install.click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.locator('pre')).toHaveAttribute('dir', 'ltr');
        await expect(dialog.locator('pre')).toHaveText(/^winget install --id [A-Za-z0-9.-]+ --exact --source winget$/);
        await noAxeViolations(page, 'confirm');
        await dialog.getByRole('button', { name: 'إلغاء' }).click();
      }
    }
    if (i < STEPS.length - 1) await setup.getByRole('button', { name: 'التالي' }).click();
  }
});
