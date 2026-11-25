import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { AuditResponse } from '../../contracts/api.ts';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };
const SHOTS = process.env.ACC_SHOTS_DIR;
const call = async (page: Page, method: string, url: string, data?: unknown) =>
  (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;

let projectId = '';

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  projectId = (await call(page, 'POST', '/api/projects', { path: fixtures().rich })).project.id as string;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await call(page, 'DELETE', `/api/projects/${projectId}/limits/monthlyUsdCap`);
  await page.close();
});

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  fs.writeFileSync(path.join(SHOTS, `${name}.html`), await page.evaluate(() => `<!doctype html><html lang="en"><head><title>Project settings</title></head><body>${document.querySelector('main')!.outerHTML}</body></html>`));
};
const row = (page: Page, label: string) => page.getByRole('listitem').filter({ hasText: label }).first();

test('shows the groups; a value set here reads Set for this project and Reset returns it to the default', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/project-settings/${projectId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Project settings' })).toBeVisible();
  for (const g of ['Spending', 'What it knows', 'Connections', 'Board', 'Safety']) await expect(page.getByRole('heading', { level: 2, name: g })).toBeVisible();
  await expect(row(page, 'Monthly budget')).toContainText('Your default');
  await expect(row(page, 'Monthly budget')).toContainText('$20 a month');
  await shot(page, 'project-settings-1280');

  await row(page, 'Monthly budget').getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Dollars a month').fill('10');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row(page, 'Monthly budget')).toContainText('Set for this project');
  await expect(row(page, 'Monthly budget')).toContainText('$10 a month');
  await expect(row(page, 'Monthly budget')).toContainText('Your default: $20 a month');
  await shot(page, 'project-settings-set');
  await page.getByRole('button', { name: 'Reset Monthly budget' }).click();
  await expect(row(page, 'Monthly budget')).toContainText('Your default');
  await expect(row(page, 'Monthly budget')).toContainText('$20 a month');
});

test('raising the budget asks a confirm and is recorded; lowering does not', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/#/project-settings/${projectId}`);
  await row(page, 'Monthly budget').getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Dollars a month').fill('50');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Let this project spend more?' });
  await expect(dialog).toBeVisible();
  await shot(page, 'project-settings-confirm');
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(row(page, 'Monthly budget')).toContainText('$50 a month');
  const rows = ((await call(page, 'GET', '/api/audit?area=approvals')) as unknown as AuditResponse).rows;
  expect(rows.some((r) => r.action === 'budget raised' && r.projectId === projectId)).toBe(true);
  await row(page, 'Monthly budget').getByRole('button', { name: 'Change' }).click();
  await page.getByLabel('Dollars a month').fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(row(page, 'Monthly budget')).toContainText('$5 a month');
  await expect(page.getByRole('dialog', { name: 'Let this project spend more?' })).toBeHidden();
});

test('at 360px the page has no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/#/project-settings/${projectId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Project settings' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Spending' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, 'project-settings-360');
});

test('a Settings row counts the projects that set their own, and Workflows can show this project only', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await call(page, 'PUT', `/api/projects/${projectId}/limits`, { monthlyUsdCap: 7 });
  await page.goto('/#/settings');
  const row = page.getByText(/1 project sets its own/).first();
  await expect(row).toBeVisible();
  await expect(row).toContainText('Changing this does not change it');
  await call(page, 'DELETE', `/api/projects/${projectId}/limits/monthlyUsdCap`);
  await page.goto(`/#/workflows/${projectId}`);
  await expect(page.getByRole('checkbox', { name: 'This project only' })).toBeVisible();
});

test('the routing rows appear on Project settings', async ({ page }) => {
  await page.goto(`/#/project-settings/${projectId}`);
  await expect(page.getByRole('heading', { name: 'Routing in this project' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Route work in this project/ })).toBeVisible();
});

test('workflow steps get their own private address list, apart from the agents one; adding asks first and is recorded', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`/#/project-settings/${projectId}`);
  await expect(page.getByLabel('Private network addresses agents may reach')).toBeVisible();
  const field = page.getByLabel('Private addresses workflow steps may reach');
  await field.fill('127.0.0.1:8080\nnas.local');
  await page.getByRole('button', { name: 'Save workflow addresses' }).click();
  const ask = page.getByRole('status').filter({ hasText: "Let this project's workflow steps reach these?" });
  await expect(ask).toContainText('127.0.0.1:8080');
  await expect(ask).toContainText('nas.local');
  expect((await call(page, 'GET', '/api/projects')).projects.find((p: { id: string }) => p.id === projectId).privateHosts).toBeUndefined();
  await page.getByRole('button', { name: 'Allow them' }).click();
  await expect.poll(async () => (await call(page, 'GET', '/api/projects')).projects.find((p: { id: string }) => p.id === projectId).privateHosts).toEqual(['127.0.0.1:8080', 'nas.local']);
  const rows = ((await call(page, 'GET', '/api/audit?area=approvals')) as unknown as AuditResponse).rows;
  expect(rows.some((r) => r.action === 'private hosts changed' && r.projectId === projectId && r.detail.includes('nas.local'))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.getByLabel('Private addresses workflow steps may reach').fill('');
  await page.getByRole('button', { name: 'Save workflow addresses' }).click();
  await expect.poll(async () => (await call(page, 'GET', '/api/projects')).projects.find((p: { id: string }) => p.id === projectId).privateHosts).toBeUndefined();
});
