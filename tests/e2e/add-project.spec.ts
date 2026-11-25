import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-add-project-'));
const folder = (name: string, git = false) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir);
  if (git) fs.mkdirSync(path.join(dir, '.git'));
  return dir;
};

// The first-start spec expects no project at all, so what this file registered is removed again.
test.afterAll(async ({ request }) => {
  const headers = signedIn();
  const { projects } = (await (await request.get('/api/projects', { headers })).json()) as { projects: { id: string; path: string }[] };
  for (const p of projects.filter((q) => path.resolve(q.path).startsWith(fs.realpathSync.native(root)))) await request.delete('/api/projects/' + p.id, { headers });
});

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Add a project' });
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function openFromRail(page: Page) {
  await page.goto('/#/projects');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Add project', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}

test('a folder that is already there: ERZA shows what it found, adds it, selects it and says what is next', async ({ page }) => {
  const repo = folder('code-project', true);
  const seeded = await page.request.post('/api/projects', { headers: signedIn(), data: { path: folder('seed') } });
  expect(seeded.ok()).toBe(true);
  await openFromRail(page);
  await dialog(page).getByRole('tab', { name: 'Use a folder I already have' }).click();
  await dialog(page).getByLabel('Folder path').fill(repo);
  await expect(dialog(page).getByRole('status')).toContainText('A git repository');
  await expect(dialog(page).getByLabel('Kind')).toHaveValue('software');
  await dialog(page).getByRole('button', { name: 'Add project' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/overview\/[0-9a-f]{12}/);
  await expect(page.getByText('Added code-project')).toBeVisible();
  await expect(page.getByText('Next: start a chat')).toBeVisible();
});

test('a new project: name and location, general kind, lands on its home', async ({ page }) => {
  await openFromRail(page);
  await dialog(page).getByRole('tab', { name: 'Start a new project' }).click();
  await expect(dialog(page).getByLabel('Location')).not.toHaveValue('');
  await dialog(page).getByLabel('Location').fill(root);
  await dialog(page).getByLabel('Project name').fill('Market research');
  await dialog(page).getByRole('button', { name: 'Create project' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/overview\/[0-9a-f]{12}/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Market research');
  await expect(page.getByText('Next: say what it is about')).toBeVisible();
  expect(fs.existsSync(path.join(root, 'Market-research'))).toBe(true);
});

test('a folder that is already registered offers to open it instead of failing', async ({ page }) => {
  await openFromRail(page);
  await dialog(page).getByRole('tab', { name: 'Use a folder I already have' }).click();
  await dialog(page).getByLabel('Folder path').fill(path.join(root, 'code-project'));
  await expect(dialog(page).getByRole('status')).toContainText('already added as code-project');
  await expect(dialog(page).getByRole('button', { name: 'Add project' })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Open code-project' }).click();
  await expect(dialog(page)).toBeHidden();
  await expect(page).toHaveURL(/#\/overview\/[0-9a-f]{12}/);
});

test('errors say what is wrong, and the keyboard closes the dialog and returns focus', async ({ page }) => {
  await openFromRail(page);
  const input = dialog(page).getByLabel('Folder path');
  await expect(input).toBeFocused();
  await input.fill(path.join(root, 'nowhere'));
  await expect(dialog(page).getByRole('status')).toContainText('No folder exists');
  const file = path.join(root, 'a-file.txt');
  fs.writeFileSync(file, 'x');
  await input.fill(file);
  await expect(dialog(page).getByRole('status')).toContainText('is a file, not a folder');
  await input.fill('relative/folder');
  await expect(dialog(page).getByRole('status')).toContainText('must be absolute');
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Add project', exact: true })).toBeFocused();
});

test('at phone width the Projects tab leads to the same two choices without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const repo = folder('phone-project');
  await page.goto('/#/home');
  await page.getByRole('navigation', { name: 'Quick' }).getByRole('button', { name: 'Projects' }).click();
  await page.getByRole('button', { name: 'Add a project', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Use a folder I already have' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Start a new project' })).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await page.getByLabel('Folder path').fill(repo);
  await expect(page.getByRole('status').filter({ hasText: 'A plain folder' })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'Add project' }).click();
  await expect(page).toHaveURL(/#\/overview\/[0-9a-f]{12}/);

  await page.getByRole('navigation', { name: 'Quick' }).getByRole('button', { name: /More/ }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Add project', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

test('a project card shows only the facts it has, the kit in words and a way to the reason a doctor run failed', async ({ page }) => {
  await page.route(/\/api\/projects$/, async (route) => {
    const body = await (await route.fetch()).json() as { projects: Record<string, unknown>[] };
    const [first] = body.projects;
    body.projects = [
      { ...first, id: 'aaaaaaaaaaaa', name: 'Plain notes', kind: 'general', git: null, harness: null, report: null },
      { ...first, id: 'bbbbbbbbbbbb', name: 'Kit project', kind: 'software', git: { isRepository: true, branch: 'master' }, harness: { version: 'v2.2.0 2026-11-23 profile=core', status: 'verified' }, report: { doctor: 'failed' } },
    ];
    await route.fulfill({ json: body });
  });
  await page.goto('/#/projects');
  const plain = page.locator('div', { has: page.getByText('Plain notes', { exact: true }) }).filter({ hasText: 'Open' }).last();
  await expect(plain).toBeVisible();
  await expect(plain.getByText('Branch', { exact: true })).toHaveCount(0);
  await expect(plain.getByText('Doctor', { exact: true })).toHaveCount(0);
  await expect(page.getByText('v2.2.0 2026-11-23, core checks')).toBeVisible();
  await expect(page.getByText('profile=core')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /See why/ })).toHaveAttribute('href', '#/kit/bbbbbbbbbbbb');
});
