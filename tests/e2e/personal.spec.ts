import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// The personal journeys, in the browser, against the real bridge. The agent runtime is deliberately one that cannot
// start (see playwright.config.ts): what is proved here is everything up to and around the run; a real run is in
// tests/runtime.
const SHOTS = path.join(import.meta.dirname, '..', '..', 'test-results', 'screens');
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const shot = async (page: Page, name: string) => { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(250); await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true }); };

test.describe.configure({ mode: 'serial' });
const errors: string[] = [];
test.beforeEach(({ page }) => {
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterAll(() => { expect(errors).toEqual([]); });

let projectUrl = '';
let projectPath = '';

test('generic journey: a project that is not software gets a home, items and context', async ({ page }) => {
  await page.goto('/#/projects');
  const add = page.getByRole('button', { name: 'Add a project', exact: true });
  if (await add.getAttribute('aria-expanded') !== 'true') await add.click();
  await page.getByRole('tab', { name: 'Start a new project' }).click();
  await page.getByLabel('Project name').fill('Vendor research بحث');
  await page.getByLabel('What it is about').fill('Compare three analytics vendors for the team.');
  await page.getByLabel('Goals').fill('A one-page recommendation.');
  await page.getByRole('button', { name: 'Create project' }).click();

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Vendor research بحث');
  await expect(page.getByText('general project').first()).toBeVisible();
  projectUrl = page.url();
  // No software screens for it: no Tasks and no harness or git wording beyond the one-line offer to set it up as code;
  // Knowledge is there, as document search.
  await expect(page.getByRole('button', { name: 'Tasks', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Knowledge', exact: true })).toHaveCount(1);
  await expect(page.getByRole('main').getByText(/harness|not a git repository/i).filter({ hasNotText: 'Is this folder a code project?' })).toHaveCount(0);

  await page.getByLabel('New item').fill('Collect pricing pages');
  await page.getByRole('button', { name: 'Add item' }).click();
  await page.getByLabel('New item').fill('Draft the comparison table');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.getByRole('heading', { name: /^To do/ })).toContainText('2');
  await page.getByRole('button', { name: 'Mark done: Collect pricing pages' }).click();
  await expect(page.getByRole('heading', { name: /^Done/ })).toContainText('1');

  await page.getByLabel('Goals').fill('A one-page recommendation with a cost table.');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.reload();
  await expect(page.getByLabel('Goals')).toHaveValue('A one-page recommendation with a cost table.');
  projectPath = (await page.locator('[data-project-details] span[title]').first().getAttribute('title')) ?? '';
  expect(fs.statSync(projectPath).isDirectory()).toBe(true);
  await shot(page, 'general-project');

  // Its documents are searchable, in either spelling of the Arabic, and each answer names its file and line.
  fs.mkdirSync(path.join(projectPath, 'notes'), { recursive: true });
  fs.writeFileSync(path.join(projectPath, 'notes', 'pricing.md'), '# Vendor pricing\n\nVendor B costs 40 JD a month.\n\nأسعار المورّدين: المورد ب هو الأرخص للفريق.\n');
  fs.writeFileSync(path.join(projectPath, '.env'), 'OPENAI_API_KEY=sk-test-e2e-never-shown-1234567890\n');
  await page.getByRole('button', { name: 'Knowledge', exact: true }).click();
  await page.getByRole('textbox', { name: "Search the project's documents" }).fill('اسعار الموردين');
  await page.getByRole('textbox', { name: "Search the project's documents" }).press('Enter');
  const results = page.getByRole('main');
  await expect(results.getByText('notes/pricing.md').first()).toBeVisible();
  await expect(results.getByText(/line \d+/).first()).toBeVisible();
  await page.getByRole('textbox', { name: "Search the project's documents" }).fill('OPENAI_API_KEY');
  await page.getByRole('textbox', { name: "Search the project's documents" }).press('Enter');
  await expect(results.getByText('.env')).toHaveCount(0);
  await expect(results.getByText(/sk-test-e2e/)).toHaveCount(0);
  await shot(page, 'general-project-knowledge');
});

async function openFromMore(page: Page, screen: string): Promise<void> {
  const rail = page.getByRole('navigation', { name: 'Main' });
  const more = rail.getByRole('button', { name: 'More', exact: true });
  if (await more.getAttribute('aria-expanded') === 'false') await more.click();
  await rail.getByRole('button', { name: screen, exact: true }).click();
}

test('personal journey: find a skill, read it, enable it, and start a session that is given it', async ({ page }) => {
  await page.goto(projectUrl);
  await openFromMore(page, 'Skills');
  await expect(page.getByRole('heading', { name: 'Skills', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Skill meeting-notes' })).toBeVisible();
  await page.getByPlaceholder('Search name, description, collection').fill('report');
  await expect(page.getByRole('heading', { name: /^Matching skills/ })).toContainText('1');
  await expect(page.getByRole('button', { name: 'Skill meeting-notes' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Skill report-writer' }).click();
  const detail = page.getByRole('complementary', { name: 'Skill report-writer' });
  await expect(detail).toContainText('Read the notes, then write three paragraphs.');
  await expect(detail).toContainText('scripts/wordcount.py');
  await expect(detail).toContainText('Scripts are listed, never run here.');
  await expect(detail).toContainText('MIT');
  await shot(page, 'skills-detail');

  await detail.getByRole('button', { name: /^Use it in/ }).click();
  await expect(page.getByRole('heading', { name: 'Chats', level: 1 })).toBeVisible();
  const composer = page.getByRole('region', { name: 'New chat' });
  await expect(composer.getByPlaceholder('Describe a task or ask a question')).toHaveValue('Use the report-writer skill to ');
  await composer.getByRole('button', { name: 'Options' }).click();
  const given = composer.getByLabel('Given to the chat');
  await expect(given).toContainText("The project's description, goals and open items.");
  await expect(given.getByRole('group', { name: 'Skills for this chat' }).getByRole('checkbox', { name: /report-writer/ })).toBeChecked();

  await composer.getByPlaceholder('Describe a task or ask a question').fill('Use the report-writer skill to summarise the vendors');
  // The router marks it from the task wording; the person keeps the final say.
  await expect(given.getByText('Suggested', { exact: true })).toBeVisible();
  await composer.getByRole('button', { name: 'Send' }).click();
  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await expect(session.getByText('Failed').first()).toBeVisible({ timeout: 60_000 });
  await session.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByLabel('Given to this chat')).toContainText('project context · skills report-writer');
  await expect(session).toContainText(/could not be started|stopped with an error|Failed/);
  // Below the widest screens the details panel lies over the page until it is closed.
  await page.getByRole('button', { name: 'Close details' }).click();

  // Back in the library it reads as on, and the filter narrows to it.
  await openFromMore(page, 'Skills');
  await page.getByRole('checkbox', { name: /On in/ }).check();
  await expect(page.getByRole('heading', { name: /^Matching skills/ })).toContainText('1');
  await expect(page.getByRole('button', { name: /^Turn off report-writer for / })).toBeVisible();
});

test('MCP journey: discover a configured server, really connect, see its tools, enable it for the project', async ({ page }) => {
  await page.goto(projectUrl);
  await openFromMore(page, 'MCP');
  const row = page.getByRole('group', { name: 'Connection fixture' });
  await expect(row).toContainText('Not checked yet');
  await expect(row).toContainText('Claude Code');
  await page.getByRole('button', { name: 'Test fixture' }).click();
  await expect(row).toContainText('Connected', { timeout: 30_000 });
  await row.click();
  const detail = page.getByRole('complementary', { name: 'Connection fixture' });
  await expect(detail).toContainText('acc-fixture 1.0.0');
  await expect(detail).toContainText('echo_marker');
  await expect(detail).toContainText('Names only. Their values stay in the bridge.');
  await shot(page, 'mcp-connected');

  await detail.getByRole('button', { name: /^Turn on for / }).click();
  await expect(row).toContainText('On in Vendor research');

  await page.getByRole('tab', { name: 'Catalog' }).click();
  await expect(page.getByText('Nothing saved yet.')).toBeVisible();
  await page.getByLabel('Name').fill('Docs search');
  await page.getByLabel('Address (optional)').fill('https://mcp.example.com/mcp');
  await page.getByLabel('Description').fill('Search the product documentation');
  await page.getByRole('button', { name: 'Save definition' }).click();
  await expect(page.getByRole('button', { name: 'Connect Docs search' })).toBeVisible();
  await page.getByRole('radio', { name: 'Official registry' }).click();
  await expect(page.getByText('The registry could not be read')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('radio', { name: 'Saved here' }).click();
  await page.getByRole('button', { name: 'Connect Docs search' }).click();
  await expect(page.getByLabel('Address', { exact: true })).toHaveValue('https://mcp.example.com/mcp');
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Docs-search');

  await page.getByRole('region', { name: 'Current project' }).getByRole('button', { name: 'Chats', exact: true }).click();
  await expect(page.getByRole('region', { name: /^(New chat|Chat)$/ }).first()).toBeVisible();
  if (await page.getByRole('main').getByRole('button', { name: 'New chat' }).isVisible()) await page.getByRole('main').getByRole('button', { name: 'New chat' }).click();
  await page.getByRole('region', { name: 'New chat' }).getByRole('button', { name: 'Options' }).click();
  await expect(page.getByRole('region', { name: 'New chat' }).getByLabel('Given to the chat')).toContainText(/MCP connections given to the chat.*fixture/);
});

test('artifacts and home: a produced file is found, previewed, and the workspace page shows what happened', async ({ page }) => {
  // Set by the generic journey above; empty, the writes below would land in the repository itself.
  expect(projectPath, 'run the whole file: the project comes from the generic journey').not.toBe('');
  fs.mkdirSync(path.join(projectPath, 'drafts'), { recursive: true });
  fs.writeFileSync(path.join(projectPath, 'drafts', 'recommendation.md'), '# Recommendation\n\nPick vendor B: توصية.\n');
  fs.writeFileSync(path.join(projectPath, '.env'), 'TOKEN=never-shown');
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByText('No chat has written a file here yet')).toBeVisible();
  const row = page.getByRole('button', { name: 'drafts/recommendation.md' });
  await expect(row).toBeVisible();
  await expect(page.getByText('.env')).toHaveCount(0);
  await row.click();
  const reader = page.getByRole('article', { name: 'File drafts/recommendation.md' });
  await expect(reader).toContainText('Pick vendor B: توصية.');
  await expect(reader).toContainText('Yours: no chat');
  await row.focus();
  await page.keyboard.press('Escape');
  await expect(reader).toHaveCount(0);

  await page.getByRole('tab', { name: 'All files' }).click();
  await page.getByLabel('Group by').selectOption('folder');
  await expect(page.getByRole('button', { name: /^drafts\/\s?\d+$/ })).toHaveAttribute('aria-expanded', 'true');
  await page.getByPlaceholder('Search file names and folders').fill('nothing-like-this');
  await expect(page.getByText('No file matches.')).toBeVisible();
  await shot(page, 'artifacts');

  await page.getByRole('button', { name: 'ERZA', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ERZA', level: 1 })).toBeVisible();
  const chips = page.getByRole('list', { name: 'Things you can ask' });
  await expect(chips.getByRole('button', { name: 'Pick up the last chat' })).toBeVisible();
  await shot(page, 'home');
  // It opens the last session itself rather than only filling the composer.
  await chips.getByRole('button', { name: 'Pick up the last chat' }).click();
  await expect(page).toHaveURL(/#\/sessions\//);
});

test('the new screens hold on a phone and in the dark theme', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(projectUrl);
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('radio', { name: 'dark theme' }).click();
  await page.keyboard.press('Escape');
  for (const view of ['home', 'projects', 'skills', 'mcp', 'overview', 'sessions', 'artifacts']) {
    await page.goto(`/#/${view}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(400);
    expect(await sideways(page), `${view} at 390`).toBeLessThanOrEqual(0);
    await shot(page, `${view}-mobile-dark`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const view of ['home', 'skills', 'mcp']) {
    await page.goto(`/#/${view}`);
    await page.waitForTimeout(400);
    expect(await sideways(page), `${view} at 1440`).toBeLessThanOrEqual(0);
    await shot(page, `${view}-desktop-dark`);
  }
});
