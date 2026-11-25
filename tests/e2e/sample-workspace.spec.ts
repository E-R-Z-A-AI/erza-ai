import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { removeTree } from '../support/fixture.ts';
import { launchServer, type ServerProcess } from '../support/server-process.ts';
import { pairPage } from './token.ts';

test.describe.configure({ mode: 'serial' });

const scratch = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-sample-${process.env.ACC_E2E_RUN}`);
let server: ServerProcess;
let url: string;
let page: Page;
let projectId = '';

test.beforeAll(async ({ browser }) => {
  removeTree(scratch);
  fs.mkdirSync(scratch, { recursive: true });
  server = await launchServer(path.join(scratch, 'data'), { ACC_CLAUDE_PATH: path.join(scratch, 'absent', 'claude.exe'), ACC_KNOWLEDGE_AUTO_INDEX: '0', ACC_AGENT_DISCOVER_LOCAL: '0', ACC_MCP_CODEX_DISCOVERY: '0', ACC_PROJECTS_HOME: path.join(scratch, 'projects-home') });
  await server.ready();
  url = `http://127.0.0.1:${server.port}`;
  page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await page.addInitScript(() => localStorage.setItem('acc-rail-compact', '0'));
  await pairPage(page, url);
});
test.afterAll(async () => { await server?.stop(); removeTree(scratch); });

test('nothing is added until the person asks, then Home adds the sample project', async () => {
  await page.goto(`${url}/#/home`);
  const section = page.getByRole('region', { name: 'Sample project' });
  await expect(section).toBeVisible();
  expect(fs.existsSync(path.join(scratch, 'projects-home'))).toBe(false);
  await section.getByRole('button', { name: 'Add the sample project' }).click();
  await expect(page.getByRole('button', { name: 'Remove the sample project' })).toBeVisible({ timeout: 45_000 });
  const state = (await server.api<{ projectId: string }>('/api/sample')).body;
  projectId = state.projectId;
  expect(projectId).toBeTruthy();
});

test('sessions say they are recorded samples and cannot be continued', async () => {
  await page.goto(`${url}/#/sessions/${projectId}`);
  const row = page.getByRole('button', { name: /Add order totals with tax/ });
  await expect(row).toBeVisible();
  await expect(row.locator('[data-sample-badge]')).toBeVisible();
  await expect(row).toContainText('Recorded sample: no agent ran');
  await row.click();
  await expect(page.getByRole('status').filter({ hasText: 'Recorded sample: no agent ran.' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /Add order totals with tax/ }).locator('..').locator('[data-sample-badge]')).toBeVisible();
});

test('the board and the workflows carry the Sample badge', async () => {
  await page.goto(`${url}/#/work/${projectId}`);
  await expect(page.getByRole('heading', { name: /Board/, level: 1 }).locator('[data-sample-badge]')).toBeVisible();
  await expect(page.locator('[data-sample-badge]').nth(1)).toBeVisible();
  await page.goto(`${url}/#/workflows/${projectId}`);
  await expect(page.getByText('Sample: order digest', { exact: true })).toBeVisible();
  await expect(page.locator('[data-sample-badge]')).toHaveCount(1);
});

test('the Inbox note is marked and Projects offers the opt-in and the removal', async () => {
  await page.goto(`${url}/#/inbox`);
  await expect(page.getByText('Sample: welcome')).toBeVisible();
  await expect(page.locator('[data-sample-badge]').first()).toBeVisible();
  await page.goto(`${url}/#/projects`);
  const section = page.getByRole('region', { name: 'Sample project' });
  await expect(section.getByLabel('Count the sample in cost totals and the dashboard')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Remove Sample: cafe orders' })).toBeVisible();
});

test('Remove the sample project deletes everything it made', async () => {
  const folder = (await server.api<{ projects: { path: string }[] }>('/api/projects')).body.projects[0].path;
  expect(fs.existsSync(folder)).toBe(true);
  await page.goto(`${url}/#/projects`);
  await page.getByRole('button', { name: 'Remove the sample project' }).click();
  await expect(page.getByRole('button', { name: 'Add the sample project' })).toBeVisible();
  expect(fs.existsSync(folder)).toBe(false);
  expect((await server.api<{ projects: unknown[] }>('/api/projects')).body.projects).toEqual([]);
  expect((await server.api<{ sessions: unknown[] }>('/api/sessions')).body.sessions).toEqual([]);
  expect((await server.api<{ present: boolean }>('/api/sample')).body.present).toBe(false);
});
