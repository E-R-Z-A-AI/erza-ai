import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { removeTree } from '../support/fixture.ts';
import { launchServer, type ServerProcess } from '../support/server-process.ts';
import { pairPage } from './token.ts';

// What a new person meets, with one agent installed and the other not: nothing is seeded in the browser.
test.describe.configure({ mode: 'serial' });

const scratch = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-ask-first-${process.env.ACC_E2E_RUN}`);
let server: ServerProcess;
let url: string;
let general = '';

test.beforeAll(async () => {
  removeTree(scratch);
  fs.mkdirSync(scratch, { recursive: true });
  const claude = path.join(scratch, process.platform === 'win32' ? 'claude.cmd' : 'claude');
  fs.writeFileSync(claude, process.platform === 'win32' ? '@echo 2.1.0 (Claude Code)' : '#!/bin/sh\necho 2.1.0\n', { mode: 0o755 });
  server = await launchServer(path.join(scratch, 'data'), { ACC_CLAUDE_PATH: claude, ACC_UI_LANGUAGE: 'en', ACC_KNOWLEDGE_AUTO_INDEX: '0', ACC_AGENT_DISCOVER_LOCAL: '0', ACC_MCP_CODEX_DISCOVERY: '0', ACC_PROJECTS_HOME: path.join(scratch, 'projects-home') });
  await server.ready();
  url = `http://127.0.0.1:${server.port}`;
});
test.afterAll(async () => { await server?.stop(); removeTree(scratch); });

async function open(browser: Browser, hash: string, viewport = { width: 1280, height: 900 }): Promise<Page> {
  const page = await (await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport })).newPage();
  await pairPage(page, url);
  await page.goto(`${url}/#/${hash}`);
  return page;
}
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('Home leads with the question and warns about nothing while one agent is ready', async ({ browser }) => {
  const page = await open(browser, 'home');
  await expect(page.getByRole('heading', { name: 'What can I do for you?' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByText('Agents ready')).toBeVisible();
  await expect(page.getByRole('main').getByText(/not installed/)).toHaveCount(0);
  await expect(page.getByText('No agent is ready')).toHaveCount(0);
  for (const word of ['Harness', 'MCP', 'repository', 'git']) await expect(page.getByRole('main').getByText(word, { exact: false })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('list', { name: 'Main screens' }).getByRole('button')).toHaveText(['ERZA', /^Inbox/, 'Chats', 'Projects']);
});

test('a question with no chat model goes to a new chat of the ready agent, and nothing starts by itself', async ({ browser }) => {
  const page = await open(browser, 'home');
  await page.getByRole('button', { name: 'Plan my week' }).click();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'New chat' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/Help me plan my week/);
  expect((await server.api<{ sessions: unknown[] }>('/api/sessions')).body.sessions).toEqual([]);
});

test('a folder is asked for only by the task that needs one, and the task waits in that folder', async ({ browser }) => {
  const page = await open(browser, 'home');
  await page.getByRole('button', { name: 'Summarize a folder' }).click();
  const dialog = page.getByRole('dialog', { name: 'Which folder should ERZA work in?' });
  const folder = path.join(scratch, 'notes');
  fs.mkdirSync(folder, { recursive: true });
  await dialog.getByLabel('Folder path').fill(folder);
  await dialog.getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(/summarize what is in it/, { timeout: 30_000 });
  general = (await server.api<{ projects: { id: string }[] }>('/api/projects')).body.projects[0].id;
  expect((await server.api<{ sessions: unknown[] }>('/api/sessions')).body.sessions).toEqual([]);
});

test('a project opens on its task box; the folder facts wait under Details', async ({ browser }) => {
  const page = await open(browser, `overview/${general}`);
  await expect(page.getByText('What should we work on?')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Needs you/ })).toBeVisible();
  await expect(page.locator('[data-project-details]')).toHaveCount(0);
  await page.getByText('Details', { exact: true }).click();
  await expect(page.locator('[data-project-details]')).toBeVisible();
  const own = page.getByRole('region', { name: 'Current project' });
  for (const name of ['Chats', 'Board', 'Files', 'Permissions']) await expect(own.getByRole('button', { name, exact: true })).toBeVisible();
  for (const name of ['Overview', 'Harness', 'Kit', 'Knowledge']) await expect(own.getByRole('button', { name, exact: true })).toHaveCount(0);
  await own.getByRole('button', { name: 'More in this project' }).click();
  for (const name of ['Overview', 'Knowledge', 'Project settings']) await expect(own.getByRole('button', { name, exact: true })).toBeVisible();
});

test('a new chat shows the box, Auto and Options; agent, permissions and effort are under Options', async ({ browser }) => {
  const page = await open(browser, `sessions/${general}`);
  const chat = page.getByRole('region', { name: 'New chat' });
  await expect(chat.locator('[data-chat-agent]')).toHaveText('Auto');
  await expect(chat.getByRole('button', { name: /^Agent:/ })).toBeHidden();
  await expect(chat.getByRole('combobox', { name: 'Effort' })).toBeHidden();
  await chat.getByRole('button', { name: 'Options' }).click();
  await expect(chat.getByRole('button', { name: /^Agent:/ })).toBeVisible();
  await expect(chat.getByRole('combobox', { name: 'Effort' })).toBeVisible();
  await expect(chat.getByRole('dialog', { name: 'Options', exact: true }).getByText('Approvals').first()).toBeVisible();
});

test('a form inside Options never sends the message', async ({ browser }) => {
  const page = await open(browser, `sessions/${general}`);
  const chat = page.getByRole('region', { name: 'New chat' });
  await chat.getByRole('textbox', { name: 'Message' }).fill('do not send me');
  await chat.getByRole('button', { name: 'Options' }).click();
  await chat.getByRole('dialog', { name: 'Options', exact: true }).evaluate((el) => {
    const form = el.appendChild(document.createElement('form'));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(500);
  expect((await server.api<{ sessions: unknown[] }>('/api/sessions')).body.sessions).toEqual([]);
});

test('the board shows its cards first; filters and settings are one press away, and / reaches the search', async ({ browser }) => {
  await server.api(`/api/projects/${general}/items`, { method: 'POST', body: { text: 'اكتب المقدمة' } });
  const page = await open(browser, `work/${general}`);
  const card = page.locator('[data-card-open]').first();
  await expect(card).toBeInViewport();
  expect((await card.boundingBox())!.y).toBeLessThan(450);
  await expect(page.getByLabel('Search cards')).toHaveCount(0);
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('/');
  await expect(page.getByLabel('Search cards')).toBeFocused();
  const settings = page.getByRole('region', { name: 'Board settings' });
  for (const name of ['Plan', 'Rounds', 'Reports']) await expect(settings.getByRole('link', { name })).toBeVisible();
  await expect(settings.getByRole('button', { name: 'Import or export' })).toBeVisible();
});

test('developer tools are off, can be turned on under More, and turn on with a Git repository', async ({ browser }) => {
  const page = await open(browser, 'home');
  const rail = page.getByRole('navigation', { name: 'Main' });
  await rail.getByRole('button', { name: 'More', exact: true }).click();
  await expect(rail.getByRole('button', { name: 'Workflows', exact: true })).toHaveCount(0);
  await rail.getByRole('switch', { name: /Developer tools/ }).click();
  await expect(rail.getByRole('button', { name: 'Workflows', exact: true })).toBeVisible();
  await rail.getByRole('switch', { name: /Developer tools/ }).click();
  // A hidden screen still opens by its address, and then the rail lists it.
  await page.goto(`${url}/#/models`);
  await expect(page.getByRole('heading', { name: 'Models', level: 1 })).toBeVisible({ timeout: 30_000 });
  await expect(rail.getByRole('button', { name: 'Models', exact: true })).toBeVisible();

  const repo = path.join(scratch, 'code');
  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', repo]);
  await server.api('/api/projects', { method: 'POST', body: { path: repo } });
  const fresh = await open(browser, 'home');
  await expect(fresh.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Workflows', exact: true })).toBeVisible();
  // The person's own choice wins over the repository.
  await page.reload();
  await expect(rail.getByRole('button', { name: 'Workflows', exact: true })).toHaveCount(0);
});

test('setup can be left while the computer is still being checked', async ({ browser }) => {
  const page = await open(browser, 'guide');
  await page.route(/\/api\/setup$/, (route) => (route.request().method() === 'GET' ? undefined : route.continue()));
  await page.goto(`${url}/#/setup`);
  await expect(page.getByText('Checking this computer…').first()).toBeVisible();
  await page.getByRole('button', { name: 'Skip setup' }).click();
  await expect(page.getByRole('textbox', { name: 'Ask ERZA' })).toBeVisible();
});

test('the first screens hold on a phone, in the light theme and in Arabic right to left', async ({ browser }) => {
  for (const hash of ['home', 'chats', `overview/${general}`, `work/${general}`, `sessions/${general}`]) {
    const page = await open(browser, hash, { width: 390, height: 844 });
    await page.evaluate(() => { localStorage.setItem('acc-theme', 'light'); });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
    await page.waitForTimeout(800);
    expect(await sideways(page), hash).toBeLessThanOrEqual(0);
    await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
    expect(await sideways(page), `${hash} rtl`).toBeLessThanOrEqual(0);
    await page.context().close();
  }
  await server.api('/api/setup', { method: 'PUT', body: { language: 'ar' } });
  const page = await open(browser, 'home');
  const heading = page.getByRole('heading', { name: 'كيف أساعدك؟' });
  await expect(heading).toBeVisible();
  expect(await heading.evaluate((el) => getComputedStyle(el).direction)).toBe('rtl');
  await expect(page.getByRole('button', { name: 'لخّص مجلداً' })).toBeVisible();
});
