import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.ACC_SHOTS_DIR;
const call = async (page: Page, method: string, url: string, data?: unknown) =>
  (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;

const NAME = 'مشروع تجريبي Alpha';
let projectId = '';

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  projectId = (await call(page, 'POST', '/api/projects', { name: NAME })).project.id as string;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await call(page, 'DELETE', `/api/projects/${projectId}`);
  await page.close();
});

const names = (page: Page) => page.evaluate(() => {
  const main = document.querySelector('main')!;
  return [...main.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea')].map((e) => {
    const label = e.getAttribute('aria-label') ?? (e.id ? document.querySelector(`label[for="${e.id}"]`)?.textContent : null) ?? e.closest('label')?.textContent ?? e.textContent ?? '';
    const box = e.getBoundingClientRect();
    return { tag: e.tagName, name: label.trim(), height: Math.round(box.height), visible: box.width > 0 };
  }).filter((x) => x.visible);
});

test('every control in Project settings has its own name, is touch sized, and the keyboard reaches Change and Reset in order', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await call(page, 'PUT', `/api/projects/${projectId}/limits`, { monthlyUsdCap: 4 });
  await page.goto(`/#/project-settings/${projectId}`);
  await expect(page.getByRole('heading', { level: 2, name: 'Spending' })).toBeVisible();
  const all = await names(page);
  for (const c of all) expect(c.name, `${c.tag} has a name`).not.toBe('');
  const rowControls = all.filter((c) => /^(Change|Open|Reset) /.test(c.name));
  expect(new Set(rowControls.map((c) => c.name)).size).toBe(rowControls.length);
  for (const c of rowControls) expect(c.height, c.name).toBeGreaterThanOrEqual(44);
  const levels = await page.evaluate(() => [...document.querySelectorAll('main h1, main h2')].map((h) => h.tagName));
  expect(levels[0]).toBe('H1');
  expect(levels.slice(1).every((t) => t === 'H2')).toBe(true);
  expect(await page.getByRole('list', { name: 'Spending' }).count()).toBe(1);

  await page.getByRole('button', { name: 'Change Monthly budget' }).focus();
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement!); return `${s.outlineStyle}|${s.boxShadow}`; });
  expect(ring).not.toBe('none|none');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Reset Monthly budget' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listitem').filter({ hasText: 'Monthly budget' })).toContainText('Your default');
});

test('in right-to-left the page keeps the project name in its own direction and does not scroll sideways', async ({ page }) => {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/#/project-settings/${projectId}`);
    await expect(page.getByRole('heading', { level: 2, name: 'Spending' })).toBeVisible();
    await page.evaluate(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${width}px`).toBeLessThanOrEqual(0);
    const isolated = await page.evaluate((name) => [...document.querySelectorAll('main .bidi')].some((e) => e.textContent === name && e.getAttribute('dir') !== null), NAME);
    expect(isolated).toBe(true);
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `project-settings-rtl-${width}.png`), fullPage: true });
  }
  void fs;
});
