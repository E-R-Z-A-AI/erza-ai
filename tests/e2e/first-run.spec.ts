import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { removeTree } from '../support/fixture.ts';
import { launchServer, type ServerProcess } from '../support/server-process.ts';
import { pairPage } from './token.ts';

const scratch = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-first-run-${process.env.ACC_E2E_RUN}`);
let server: ServerProcess;
let url: string;

test.beforeAll(async () => {
  removeTree(scratch);
  fs.mkdirSync(scratch, { recursive: true });
  server = await launchServer(path.join(scratch, 'data'), { ACC_CLAUDE_PATH: path.join(scratch, 'absent', 'claude.exe'), ACC_KNOWLEDGE_AUTO_INDEX: '0', ACC_AGENT_DISCOVER_LOCAL: '0', ACC_MCP_CODEX_DISCOVERY: '0' });
  await server.ready();
  url = `http://127.0.0.1:${server.port}`;
});
test.afterAll(async () => { await server?.stop(); removeTree(scratch); });

async function open(browser: import('@playwright/test').Browser, hash: string): Promise<Page> {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await page.addInitScript(() => localStorage.setItem('acc-rail-compact', '0'));
  await pairPage(page, url);
  await page.goto(`${url}/#/${hash}`);
  return page;
}

test('with no agent installed one setup message says what is missing and where to fix it, and empty screens say what will appear', async ({ browser }) => {
  // Home opened by address is not a launch, so setup does not take over; one notice names what is missing and links to setup.
  const page = await open(browser, 'home');
  await expect(page.getByRole('region', { name: 'Set up ERZA' })).toHaveCount(0);
  const notice = page.getByRole('status').filter({ hasText: 'No agent is ready' });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Get one in setup' })).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Locate one in Settings' })).toBeVisible();
  await expect(page.getByText('Claude Code, Codex not installed')).toHaveCount(0);
  await expect(page.getByText(/agents are ready/)).toHaveCount(0);

  await page.goto(`${url}/#/dashboard`);
  await expect(page.getByText(/Once agents work, this page charts/)).toBeVisible();
  await page.goto(`${url}/#/activity`);
  await expect(page.getByText(/^(The log is intact|Nothing recorded yet)$/)).toBeVisible();
  await page.goto(`${url}/#/personal`);
  await expect(page.getByText('does not exist, so chats will fail')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'No agent is ready' })).toBeVisible();
});

test('a project inside another registered project shows its own name first, the parent after it and the full path in the title', async ({ browser }) => {
  const parent = path.join(scratch, 'shop');
  const child = path.join(parent, 'orders-alpha-service-with-a-long-name');
  fs.mkdirSync(child, { recursive: true });
  await server.api('/api/projects', { method: 'POST', body: { path: parent } });
  const { body } = await server.api<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: child } });
  const page = await open(browser, `overview/${body.project.id}`);
  const picker = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Project', exact: true });
  await expect(picker).toContainText('orders-alpha-service-with-a-long-name');
  expect((await picker.innerText()).trim().startsWith('orders-alpha-service-with-a-long-name')).toBe(true);
  await expect(picker).toContainText('shop');
  await expect(picker).toHaveAttribute('title', /orders-alpha-service-with-a-long-name/);
  await picker.click();
  await expect(page.getByRole('listbox', { name: 'Project' }).getByRole('option', { name: /^orders-alpha-service-with-a-long-name\s+shop$/ })).toBeVisible();
});

test('the map shows how many files are read while the index is still being built', async ({ browser }) => {
  const dir = path.join(scratch, 'notes');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'a.md'), '# A\n');
  const { body } = await server.api<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: dir } });
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] } })).newPage();
  await pairPage(page, url);
  await page.route('**/knowledge/map/progress', (route) => route.fulfill({ json: { indexing: { done: 3, total: 12 } } }));
  await page.route((u) => u.pathname.endsWith('/knowledge/map'), () => new Promise(() => undefined));
  await page.goto(`${url}/#/knowledge/${body.project.id}`);
  await page.getByRole('tab', { name: 'Map' }).click();
  await expect(page.getByText('Reading the project\'s files: 3 of 12 files.')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Files read' })).toHaveAttribute('value', '3');
});

test('a session shows the model it runs on, in the list and in the header', async ({ browser }) => {
  const dir = path.join(scratch, 'chat');
  fs.mkdirSync(dir, { recursive: true });
  const { body } = await server.api<{ project: { id: string } }>('/api/projects', { method: 'POST', body: { path: dir } });
  const made = await server.api('/api/sessions', { method: 'POST', body: { projectId: body.project.id, prompt: 'hello', provider: 'claude', model: 'claude-sonnet-4-5' } });
  expect(made.status).toBeLessThan(300);
  const page = await open(browser, `sessions/${body.project.id}`);
  await expect(page.getByRole('list').getByText(/Claude Code · claude-sonnet-4-5/).first()).toBeVisible();
  await expect(page.locator('header').getByText(/Claude Code · claude-sonnet-4-5/)).toBeVisible();
});
