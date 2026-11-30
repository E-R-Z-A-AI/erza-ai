import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openOptions, pickProject } from './project.ts';
import { programsFound } from './health.ts';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string; plain: string };
const SHOTS = path.join(import.meta.dirname, '..', '..', 'test-results', 'screens');

// What differs between runs by design: temp paths, this checkout's path, the fixture's commit, dates, clock times and durations.
function volatile(page: Page) {
  const { rich } = fixtures();
  const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: rich, encoding: 'utf8' }).trim();
  return [
    page.getByText(rich), page.getByText(rich.replaceAll('\\', '/')), page.getByText(path.resolve(import.meta.dirname, '..', '..')), page.getByText(head, { exact: true }),
    page.locator('[data-volatile]'), page.getByText(/\b\d{4}-\d{2}-\d{2}\b/), page.getByText(/\d{1,2}:\d{2}:\d{2}/), page.getByText(/\d+(\.\d+)? (s|ms)\b|just now|min ago/),
  ];
}

// A capture is evidence only at the top of the page and the rail, with the pointer off the rail and transitions settled.
// Compared captures are the visual regression baseline: a layout change shows up as a pixel diff to inspect.
async function shot(page: Page, name: string, compare = false) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(page.viewportSize()!.width - 2, page.viewportSize()!.height - 2);
  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll('nav[aria-label="Main"]').forEach((n) => n.scrollTo(0, 0)); });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
  if (!compare) return;
  // Mask widths must stay stable when timestamps and kit versions change.
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const pinned = node.nodeValue!
        .replace(/\d{1,2}:\d{2}:\d{2}(\s?[AP]M)?/g, '12:00:00 PM')
        .replace(/\b\d+ (min|h) ago\b/g, 'just now')
        .replace(/\bkit \S+ \d{4}-\d{2}-\d{2}\b/g, 'kit fixture 2000-01-01');
      if (pinned !== node.nodeValue) node.nodeValue = pinned;
    }
  });
  // A masked path still moves what follows it by its length, which changes with the checkout folder's name.
  const { rich } = fixtures();
  const root = path.resolve(import.meta.dirname, '..', '..');
  const paths = [rich, root].flatMap((p) => [p, p.replaceAll('\\', '/')]).sort((a, b) => b.length - a.length);
  await page.evaluate((list) => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const pinned = list.reduce((text, p) => text.split(p).join('C:\\checkout'), node.nodeValue!);
      if (pinned !== node.nodeValue) node.nodeValue = pinned;
    }
  }, paths);
  // A project's line colour comes from its random id, so it changes with every fresh test profile.
  await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-project-line]').forEach((e) => { e.style.background = 'var(--line-1)'; }));
  // The checkout under test can move on while the suite runs, which shows the update notice in the rail.
  await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-rail-update]').forEach((e) => { e.style.display = 'none'; }));
  // How much waits in the inbox depends on what earlier tests left behind.
  await page.evaluate(() => document.querySelectorAll<HTMLElement>('[data-count="waiting for you"]').forEach((e) => { e.style.visibility = 'hidden'; }));
  // The rail scrolls its current item into view, and opening a detail can scroll the frame around it, both after the reset above.
  await page.evaluate(() => { window.scrollTo(0, 0); document.querySelectorAll<HTMLElement>('*').forEach((n) => { if (n.scrollTop) n.scrollTop = 0; }); });
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, animations: 'disabled', caret: 'hide', mask: volatile(page), maxDiffPixels: 150 });
}

async function register(page: Page, folder: string) {
  await page.goto('/#/projects');
  const add = page.getByRole('button', { name: 'Add a project', exact: true });
  if (await add.getAttribute('aria-expanded') !== 'true') await add.click();
  await page.getByLabel('Folder path').fill(folder);
  await page.getByRole('main').getByRole('button', { name: 'Add project' }).click();
}

test.describe.configure({ mode: 'serial' });

// Relative times change length during a run and would reflow captures, so every timestamp reads "just now".
test.beforeEach(async ({ page }) => {
  await page.route(/\/api\/(?!sessions\/[^/]+\/stream)/, async (route) => {
    try {
      const response = await route.fetch();
      // ISO times from the bridge and "2026-11-10 05:58:12" times from the kit's report alike.
      const body = (await response.text()).replace(/"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?"/g, () => `"${new Date().toISOString()}"`);
      await route.fulfill({ response, body });
    } catch { /* the page closed while a poll was in flight */ }
  });
});

test('first start opens setup, which leads to an empty Home that leads to Projects, which refuses bad paths', async ({ page }) => {
  await page.goto('/');
  // A first start opens setup by itself: seven screens, each one can be passed, and Skip setup opens Home.
  const setup = page.getByRole('region', { name: 'Set up ERZA' });
  await expect(setup.getByRole('heading', { name: 'Welcome', exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/#\/setup$/);
  await setup.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(setup.getByRole('heading', { name: 'What ERZA needs on this computer' })).toBeVisible({ timeout: 60_000 });
  await setup.getByRole('button', { name: 'Skip for now' }).click();
  await expect(setup.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  await setup.getByRole('button', { name: 'Skip setup' }).click();
  await expect(setup).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'ERZA', exact: true })).toBeVisible();
  // Home leads with one question; nothing on it asks for a project first.
  await expect(page.getByRole('heading', { name: 'What can I do for you?' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Ask ERZA' })).toBeVisible();
  for (const example of ['Summarize a folder', 'Plan my week', 'Fix something in my code']) await expect(page.getByRole('button', { name: example })).toBeVisible();
  await page.getByRole('button', { name: 'Add your first project' }).first().click();
  await page.getByRole('tab', { name: 'Start a new project' }).click();
  await expect(page.getByLabel('Location')).not.toHaveValue('');
  await page.getByRole('tab', { name: 'Use a folder I already have' }).click();
  await page.getByRole('button', { name: 'Browse' }).click();
  await expect(page.getByRole('region', { name: 'Browse folders' })).toBeVisible();
  await page.getByRole('button', { name: 'Use this folder' }).click();
  await expect(page.getByLabel('Folder path')).not.toHaveValue('');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'ERZA', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Add your first project' }).first().click();
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible();
  await expect(page.getByText('No project added yet.')).toBeVisible();
  // With no project, the rail offers one way in instead of a column of greyed-out project screens.
  const rail = page.getByRole('navigation', { name: 'Main' });
  await expect(rail.getByRole('button', { name: 'Add your first project' })).toBeVisible();
  await expect(rail.getByRole('button', { name: 'Overview' })).toHaveCount(0);

  await page.getByLabel('Folder path').fill('relative/path');
  await page.getByRole('main').getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByRole('alert')).toContainText('must be absolute');

  await page.getByLabel('Folder path').fill(path.join(fixtures().rich, 'does-not-exist'));
  await page.getByRole('main').getByRole('button', { name: 'Add project' }).click();
  await expect(page.getByRole('alert')).toContainText('No folder exists');
  await shot(page, 'projects-empty-error');
});

test('registering a harness repository reads its real report', async ({ page }) => {
  await register(page, fixtures().rich);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('checkout-service');
  const status = page.getByRole('region', { name: 'Status' });
  await expect(status).toContainText('Doctor', { timeout: 60_000 });
  await expect(status.getByText('Failed').first()).toBeVisible({ timeout: 60_000 });
  await expect(status).toContainText('Claude hooks');
  await expect(status).toContainText('Configured');
  await expect(page.getByText(/S-001\/T-003 is in review with stale evidence/)).toBeVisible();
  await expect(page.getByText(/S-001\/T-004 is in review with failed evidence/)).toBeVisible();
  await expect(page.getByText(/legacy-export has not been updated since/)).toBeVisible();
  await page.getByRole('radio', { name: 'light theme' }).click();
  await shot(page, 'overview-desktop-light', true);
});

test('an allowed check runs and shows its real result; a writing one asks first', async ({ page }) => {
  await page.goto('/#/overview');
  await pickProject(page, path.basename(fixtures().rich));
  const strip = page.getByRole('region').filter({ hasText: 'Harness operations' }).or(page.locator('section', { hasText: 'Harness operations' })).first();
  const tasksCheck = page.locator('div', { has: page.getByText('Check task contracts', { exact: true }) }).filter({ has: page.getByRole('button', { name: 'Run', exact: true }) }).last();
  await tasksCheck.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(page.getByText('tasks-check reported problems (exit code 1).')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/last accept run FAILED/).first()).toBeVisible();

  const rebuild = page.locator('div', { has: page.getByText('Rebuild the generated index', { exact: true }) }).filter({ has: page.getByRole('button', { name: 'Run…' }) }).last();
  await rebuild.getByRole('button', { name: 'Run…' }).click();
  await expect(page.getByText('Writes .agents/index.generated.json in this repository.')).toBeVisible();
  await page.getByRole('button', { name: 'Run it' }).click();
  await expect(page.getByText('build-index passed.')).toBeVisible({ timeout: 60_000 });
  expect(strip).toBeTruthy();
  await shot(page, 'overview-after-operations');
});

test('tasks filter by state and search, and the detail shows contract and evidence', async ({ page }) => {
  await page.goto('/#/tasks');
  await pickProject(page, path.basename(fixtures().rich));
  await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: /S-002\/T-001/ })).toBeVisible();
  await page.getByLabel('State').selectOption('review');
  await expect(page.getByRole('button', { name: /S-002\/T-001/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /S-001\/T-003/ })).toBeVisible();
  await page.getByLabel('State').selectOption('');
  await page.getByPlaceholder('Search id, title, owner, paths').fill('التقريب');
  await expect(page.getByRole('button', { name: /S-001\/T-003/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /S-001\/T-001 / })).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear' }).click();

  await page.getByRole('button', { name: /S-001\/T-002/ }).click();
  const detail = page.getByRole('complementary', { name: 'Task S-001/T-002' });
  await expect(detail).toContainText('src/api/receipt/**');
  await expect(detail).toContainText('git --version');
  await detail.locator('summary', { hasText: 'Technical details' }).click();
  await expect(detail.getByRole('button', { name: /S-001\/T-001 · active/ })).toBeVisible();
  await expect(detail.getByText('Fresh').first()).toBeVisible();
  await detail.getByRole('button', { name: /S-001\/T-001 · active/ }).click();
  await expect(page.getByRole('complementary', { name: 'Task S-001/T-001' })).toBeVisible();
  await shot(page, 'tasks-desktop', true);
});

test('knowledge shows handoff streams with Arabic text and opens a file', async ({ page }) => {
  await page.goto('/#/knowledge');
  await pickProject(page, path.basename(fixtures().rich));
  await expect(page.getByRole('textbox', { name: "Search the project's documents" })).toBeVisible();
  await page.getByRole('tab', { name: 'Harness files' }).click();
  await expect(page.getByText('قرار التقريب: bankers أم half-up في src/api/refund/round.py')).toBeVisible();
  await expect(page.getByText('Waiting owner')).toBeVisible();
  await page.getByRole('button', { name: '.agents/HARNESS.md' }).click();
  await expect(page.locator('pre').filter({ hasText: 'HARNESS' }).first()).toBeVisible();
  await shot(page, 'knowledge-desktop', true);
});

test('the knowledge map shows the project as parts, opens one, focuses a file, finds one and goes back by keyboard', async ({ page }) => {
  await page.goto('/#/knowledge');
  await pickProject(page, path.basename(fixtures().rich));
  await page.getByRole('tab', { name: 'Map' }).click();
  const map = page.getByRole('region', { name: 'Knowledge map' });
  const list = map.getByRole('complementary', { name: 'Parts and files, as a list' });
  const where = map.getByRole('navigation', { name: 'Where you are on the map' });
  await expect(list.getByRole('heading', { name: 'Whole project' })).toBeVisible({ timeout: 60_000 });
  await expect(map.locator('[data-map-cell]').first()).toBeVisible();
  await expect(map.getByText(/\d+ files in \d+ parts/).first()).toBeVisible();
  await expect(map.getByText('Links by similar meaning are off')).toBeVisible();
  await shot(page, 'knowledge-map');

  await list.getByRole('button', { name: /^src\b/ }).click();
  await expect(where.getByText('src', { exact: true })).toBeVisible();
  await expect(list.getByRole('region', { name: 'Files' }).getByRole('button', { name: /^api\/refund\/round\.py/ })).toBeVisible();
  await list.getByRole('button', { name: /^app\/main\.py/ }).click();
  const file = map.getByRole('complementary', { name: 'File src/app/main.py' });
  await expect(file.getByRole('tab', { name: /Connections/ })).toBeVisible();
  await expect(file.getByText(/Is mentioned by · \d+/)).toBeVisible();
  await expect(file.getByRole('button', { name: 'Ask about this' })).toBeVisible();
  await shot(page, 'knowledge-map-file');

  await page.keyboard.press('Escape');
  await expect(list.getByRole('heading', { name: 'src' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list.getByRole('heading', { name: 'Whole project' })).toBeFocused();

  const find = map.getByRole('combobox', { name: 'Find a file or folder on the map' });
  await find.fill('round');
  await expect(map.getByRole('option', { name: /src\/api\/refund\/round\.py/ })).toBeVisible();
  await expect(map.getByText(/\d+ files? match/)).toBeVisible();
  await find.press('Enter');
  const found = map.getByRole('complementary', { name: 'File src/api/refund/round.py' });
  await expect(found).toBeVisible();
  await expect(where).toContainText('round.py');
  // The file's heading takes focus once drawn; Escape pressed before that would land in the search box.
  await expect(found.getByRole('heading', { name: 'round.py' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(list.getByRole('heading', { name: 'src/api/refund' })).toBeFocused();
});

test('a session whose runtime cannot start fails visibly with a recovery hint', async ({ page }) => {
  await programsFound(page);
  await page.goto('/#/sessions');
  await pickProject(page, path.basename(fixtures().rich));
  await expect(page.getByRole('region', { name: 'New chat' })).toBeVisible();
  const pick = async (agent: string) => {
    await openOptions(page);
    await page.getByRole('button', { name: /^Agent:/ }).click();
    await page.getByRole('dialog', { name: 'Agent' }).getByRole('radio', { name: new RegExp(`^${agent}`) }).click();
  };
  await pick('Codex');
  await expect(page.getByText("Codex enforces this repository's hooks only after they are trusted")).toBeVisible();
  await pick('Claude Code');
  await page.getByPlaceholder('Describe a task or ask a question').fill('Say hello');
  // Enter sends only once the composer can send, which waits on the runtime checks of a busy machine.
  await expect(page.getByRole('region', { name: 'New chat' }).getByRole('button', { name: 'Send' })).toBeEnabled({ timeout: 60_000 });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Chat', exact: true }).getByText('Failed').first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('region', { name: 'Chat', exact: true })).toContainText('Claude Code');
  await expect(page.getByRole('region', { name: 'Chat', exact: true }).getByText(/could not be started|stopped with an error/)).toBeVisible();
  await shot(page, 'session-failed', true);
});

test('a bridge that cannot be reached is reported, not hidden', async ({ page }) => {
  await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  await page.goto('/#/overview');
  await pickProject(page, path.basename(fixtures().rich));
  await page.route('**/api/projects/*/overview', (route) => route.abort('connectionrefused'));
  await page.reload();
  await expect(page.getByText(/ERZA is not answering right now/)).toBeVisible();
});

test('a repository without the harness says so and offers no harness actions', async ({ page }) => {
  await register(page, fixtures().plain);
  await expect(page.getByRole('region', { name: 'Agent Harness Kit' })).toContainText('Add the Agent Harness Kit');
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toHaveCount(0);
  await expect(page.getByText('Harness operations')).toHaveCount(0);
});

test('keyboard reaches navigation and task strips', async ({ page }) => {
  await page.goto('/#/overview');
  await pickProject(page, path.basename(fixtures().rich));
  await page.getByRole('button', { name: 'Harness', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: /^Tasks/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveAttribute('aria-selected', 'true');
  const strip = page.getByRole('button', { name: /S-002\/T-002/ });
  await strip.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('complementary', { name: 'Task S-002/T-002' })).toBeVisible();
});

test('dark theme and narrow screens render the same content', async ({ page }) => {
  await page.goto('/#/overview');
  await pickProject(page, path.basename(fixtures().rich));
  await page.getByRole('radio', { name: 'dark theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('region', { name: 'Status' })).toBeVisible({ timeout: 60_000 });
  await shot(page, 'overview-desktop-dark', true);
  await page.goto('/#/tasks');
  await shot(page, 'tasks-desktop-dark');
  await page.goto('/#/sessions');
  await shot(page, 'sessions-desktop-dark');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/overview');
  await page.getByRole('button', { name: 'Open menu' }).click();
  await page.getByRole('radio', { name: 'light theme' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
  await expect(page.getByRole('region', { name: 'Status' })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, 'overview-mobile', true);
  await page.goto('/#/tasks');
  await shot(page, 'tasks-mobile');
  await page.goto('/#/sessions');
  await shot(page, 'sessions-mobile');
});
