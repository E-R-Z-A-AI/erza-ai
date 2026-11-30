import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { seedDashboardHistory } from '../support/dashboard-history.ts';
import { removeTree } from '../support/fixture.ts';
import { trackOutput } from '../support/pairing.ts';
import { pairPage } from './token.ts';

// The shared server's data changes with every spec, so the figures are read from servers of this spec's own:
// one on a seeded history, one on a new install. Both use the build the shared server made.
const base = Number(process.env.ACC_E2E_PORT ?? 4527);
const scratch = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-dashboard-${process.env.ACC_E2E_RUN}`);

function serve(dataDir: string, port: number, extra: Record<string, string> = {}): Promise<ChildProcess> {
  const absent = path.join(dataDir, 'absent');
  const child = spawn(process.execPath, ['server/src/main.ts'], {
    cwd: path.join(import.meta.dirname, '..', '..'), stdio: ['ignore', 'pipe', 'ignore'],
    env: {
      ...process.env, ACC_PORT: String(port), ACC_NO_OPEN: '1', ACC_ENV_FILE: path.join(absent, '.env'), ACC_SERVICES: '', ACC_DATA_DIR: dataDir, ACC_PROJECTS_HOME: path.join(dataDir, 'projects-home'),
      ACC_SKILL_ROOTS: '', ACC_PLUGIN_MANIFEST: path.join(absent, 'plugins.json'), ACC_CLAUDE_CONFIG: path.join(absent, 'claude.json'),
      ACC_MCP_CODEX_DISCOVERY: '0', ACC_MCP_REGISTRY_URL: 'http://127.0.0.1:9',
      ACC_CLAUDE_PATH: path.join(absent, 'no-such-claude.exe'), ACC_CODEX_PATH: path.join(absent, 'no-such-codex.exe'), ...extra,
    },
  });
  trackOutput(child, `http://127.0.0.1:${port}`);
  return new Promise((resolve, reject) => {
    // Two servers start here while the rest of the suite runs; under that load a start can take well over 30 s.
    const until = Date.now() + 75_000;
    const probe = () => fetch(`http://127.0.0.1:${port}/`).then(() => resolve(child), () => (Date.now() > until ? reject(new Error(`no server on ${port}`)) : setTimeout(probe, 250)));
    probe();
  });
}

let seeded: ChildProcess;
let fresh: ChildProcess;
let young: ChildProcess;
let youngDir = '';
let seededDir = '';
const freshDir = path.join(scratch, 'fresh');
const seededUrl = `http://127.0.0.1:${base + 11}`;
const youngUrl = `http://127.0.0.1:${base + 13}`;
const freshUrl = `http://127.0.0.1:${base + 12}`;

test.beforeAll(async () => {
  removeTree(scratch);
  const history = seedDashboardHistory(path.join(scratch, 'seeded'));
  seededDir = history.dataDir;
  fs.mkdirSync(freshDir, { recursive: true });
  const brief = seedDashboardHistory(path.join(scratch, 'young'), { days: 1, perDay: 12 });
  youngDir = brief.dataDir;
  [seeded, fresh, young] = await Promise.all([serve(history.dataDir, base + 11, { ACC_SKILL_ROOTS: history.skillRoot }), serve(freshDir, base + 12), serve(brief.dataDir, base + 13, { ACC_SKILL_ROOTS: brief.skillRoot })]);
});

test.afterAll(() => { seeded?.kill(); fresh?.kill(); young?.kill(); });

const open = async (page: Page, url: string, dataDir: string) => {
  await pairPage(page, url);
  await page.goto(`${url}/#/dashboard`);
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible();
};

test('the Dashboard charts a seeded history, answers each chart as a table, and opens the sessions behind a bar', async ({ page }) => {
  await open(page, seededUrl, seededDir);
  const tabs = page.getByRole('tablist', { name: 'Dashboard sections' });
  await expect(tabs.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /^Results/ }).click();
  await expect(page.getByRole('heading', { name: 'Is the work landing?', level: 2 })).toBeVisible();
  for (const [tab, name] of [['Usage and cost', 'Usage and cost'], ['Approvals', 'Approvals'], ['Schedules', 'Scheduled runs'], ['Projects and agents', 'Where the work goes'], ['Knowledge', 'What ERZA knows']]) {
    await tabs.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
    await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible();
  }
  await tabs.getByRole('tab', { name: 'Usage and cost' }).click();
  const tokens = page.locator('figure', { has: page.getByRole('heading', { name: 'Tokens per day' }) });
  await expect(tokens).toContainText('re-read from cache');
  await tokens.getByRole('button', { name: 'Show as table' }).click();
  await expect(tokens.getByRole('columnheader', { name: 'Re-read from cache' })).toBeVisible();
  await expect(tokens.getByRole('row')).toHaveCount(8);

  await tabs.getByRole('tab', { name: 'Results' }).click();
  const ended = page.locator('figure', { has: page.getByRole('heading', { name: 'Chats ended per day' }) });
  await ended.locator('[role="button"][aria-label]').last().click();
  const list = page.getByRole('region', { name: /^Chats:/ });
  await expect(list.getByRole('listitem').first()).toBeVisible();
  await list.getByRole('button', { name: 'Close the chat list' }).click();
  await expect(list).toHaveCount(0);

  await page.getByRole('radiogroup', { name: 'Period' }).getByRole('radio', { name: '30 days' }).click();
  await expect(page.getByRole('heading', { name: 'Chats ended per day' })).toBeVisible();
  await expect(ended.locator('[role="button"][aria-label]')).toHaveCount(30);
  await tabs.getByRole('tab', { name: 'Projects and agents' }).click();
  await expect(page.getByRole('heading', { name: 'Projects', level: 3 })).toBeVisible();
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: /checkout-service|Notes|erza-web/ }).click();
  await expect(page.getByRole('heading', { name: 'Projects', level: 3 })).toHaveCount(0);
});

test('a new install says what the page will show and where to start', async ({ page }) => {
  await open(page, freshUrl, freshDir);
  await expect(page.getByText('No chat has run yet')).toBeVisible();
  await expect(page.getByRole('main').getByRole('button', { name: 'New chat' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Usage and cost' })).toHaveCount(0);
});

test('a 7-day chart with one recorded day draws that day and marks the days before it as no record', async ({ page }) => {
  await open(page, youngUrl, youngDir);
  const tabs = page.getByRole('tablist', { name: 'Dashboard sections' });
  await tabs.getByRole('tab', { name: 'Usage and cost' }).click();
  await page.getByRole('radiogroup', { name: 'Period' }).getByRole('radio', { name: '7 days' }).click();
  const tokens = page.locator('figure', { has: page.getByRole('heading', { name: 'Tokens per day' }) });
  await expect(page.getByText('Not enough history')).toHaveCount(0);
  const stops = tokens.locator('[role="button"][aria-label], [role="img"][aria-label]');
  await expect(stops).toHaveCount(7);
  await expect(stops.first()).toHaveAttribute('aria-label', /no record/);
  await expect(stops.last()).not.toHaveAttribute('aria-label', /no record/);
});

test('the Kit numbers tab asks only for the project the Dashboard is filtered to and says plainly when it has none', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/kit-numbers**', (route) => {
    asked.push(route.request().url());
    return route.fulfill({ json: { projects: [], costFrom: '2026-11-01', costProblem: null, costAt: null, unassignedSessions: 0 } });
  });
  await open(page, seededUrl, seededDir);
  const tabs = page.getByRole('tablist', { name: 'Dashboard sections' });
  await page.getByRole('radiogroup', { name: 'Show' }).getByRole('radio', { name: /checkout-service|Notes|erza-web/ }).click();
  await tabs.getByRole('tab', { name: 'Kit numbers' }).click();
  await expect(page.getByText(/No kit numbers for .+ yet: run a check or accept a task, then read again/)).toBeVisible();
  expect(asked.some((u) => u.includes('projectId='))).toBe(true);
});
