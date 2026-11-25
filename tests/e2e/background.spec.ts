import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');
const SHOTS = path.join(import.meta.dirname, '..', '..', '.acc-test', 'shots');
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function call(page: Page, method: 'GET' | 'POST' | 'PUT', url: string, data?: unknown): Promise<Record<string, any>> {
  const r = await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) });
  return (await r.json()) as Record<string, any>;
}

test.describe.configure({ mode: 'serial' });
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

let projectId = '';

test('background screen: choose a model, cap, pause, and answer for a project', async ({ page }) => {
  projectId = (await call(page, 'POST', '/api/projects', { name: 'Shop متجر', description: 'A small shop.' })).project.id as string;
  await call(page, 'POST', '/api/agents/profiles', { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] });

  await page.goto('/#/settings//agents');
  await expect(page.getByRole('heading', { name: 'Background work' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: /^Model for background work/ })).toHaveValue('ask');
  await expect(page.getByText(/Spent this month/)).toContainText('$0.00');
  await expect(page.getByText(/counts as \$0\.02/)).toBeVisible();

  await page.getByRole('combobox', { name: /^Model for background work/ }).selectOption('profile');
  await expect(page.getByRole('combobox', { name: /^Model account/ })).toBeVisible();
  await page.getByLabel('Monthly cap in dollars').fill('abc');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'dollar amount' })).toBeVisible();
  await page.getByLabel('Monthly cap in dollars').fill('5');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Background settings saved').first()).toBeVisible();
  await expect(page.getByText(/Spent this month/)).toContainText('of $5.00');

  await page.reload();
  await expect(page.getByRole('combobox', { name: /^Model for background work/ })).toHaveValue('profile');
  await expect(page.getByLabel('Monthly cap in dollars')).toHaveValue('5');
  expect((await call(page, 'GET', '/api/background')).setting).toMatchObject({ choice: { kind: 'profile' }, monthlyCapUsd: 5, paused: false });

  await page.getByRole('button', { name: 'Pause background work' }).click();
  await expect(page.getByRole('button', { name: 'Resume background work' })).toBeVisible();
  await expect(page.getByText('Paused: nothing new starts until you resume.')).toBeVisible();
  await page.getByRole('button', { name: 'Resume background work' }).click();
  await expect(page.getByRole('button', { name: 'Pause background work' })).toBeVisible();

  const group = page.getByRole('radiogroup', { name: 'Background work for Shop متجر' });
  await group.getByRole('radio', { name: 'Never' }).click();
  await expect(group.getByRole('radio', { name: 'Never' })).toBeChecked();
  expect((await call(page, 'GET', '/api/background')).consents).toEqual(expect.arrayContaining([expect.objectContaining({ projectId, decision: 'never' })]));
  await group.getByRole('radio', { name: 'Code graph only' }).focus();
  await page.keyboard.press('Space');
  await expect(group.getByRole('radio', { name: 'Code graph only' })).toBeChecked();
});

test('background screen: every control is named, and the phone has no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/settings//agents');
  await expect(page.getByRole('heading', { name: 'Background work' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  const unnamed = await page.evaluate(() => {
    const root = [...document.querySelectorAll('h2')].find((h) => h.textContent?.startsWith('Background work'))?.closest('section')?.parentElement;
    return [...(root?.querySelectorAll('button, input, select') ?? [])].filter((el) => {
      const labelled = (el as HTMLInputElement).labels?.length || el.getAttribute('aria-label') || el.textContent?.trim();
      return !labelled;
    }).length;
  });
  expect(unnamed).toBe(0);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});

const POPULATED = {
  setting: { choice: { kind: 'profile', profileId: 'claude' }, monthlyCapUsd: 5, paused: false },
  spend: { month: '2026-11', spentUsd: 1.62, capUsd: 5, paused: false }, reserveUsd: 0.02,
  consents: [{ projectId: 'x', decidedAt: '2026-11-17T08:00:00Z', decision: 'allow', model: { kind: 'ask' }, shownPlan: { reads: [], sendsTo: null, estimatedUsd: null } }],
  runs: [
    { runId: 'r1', projectId: 'x', trigger: 'git-head-moved', status: 'finished', spentUsd: 0.031, priced: true, failure: null, startedAt: new Date(Date.now() - 600_000).toISOString(), finishedAt: null },
    { runId: 'r2', projectId: 'x', trigger: 'session-settled', status: 'finished', spentUsd: 0.02, priced: false, failure: null, startedAt: new Date(Date.now() - 3_600_000).toISOString(), finishedAt: null },
    { runId: 'r3', projectId: 'x', trigger: 'index-synced', status: 'failed', spentUsd: 0.02, priced: false, failure: 'The model account did not answer in time.', startedAt: new Date(Date.now() - 7_200_000).toISOString(), finishedAt: null },
  ],
};

for (const [name, scheme, width] of [['desktop-dark', 'dark', 1280], ['desktop-light', 'light', 1280], ['phone', 'dark', 390]] as const) {
  test(`background screen: a populated screen, ${name}`, async ({ page }) => {
    // The e2e agent cannot run a model, so runs and spend are a canned answer; the controls above are tested for real.
    await page.route('**/api/background', (route) => route.request().method() === 'GET'
      ? route.fulfill({ json: { ...POPULATED, consents: POPULATED.consents.map((c) => ({ ...c, projectId })), runs: POPULATED.runs.map((r) => ({ ...r, projectId })) } })
      : route.continue());
    await page.route('**/api/background/spend', (route) => route.fulfill({ json: { month: '2026-11', capUsd: 5, projects: [{ projectId, spentUsd: 0.051 }] } }));
    await page.addInitScript((t) => localStorage.setItem('acc-theme', t), scheme);
    await page.setViewportSize({ width, height: 1000 });
    await page.goto('/#/settings//agents');
    await expect(page.getByRole('heading', { name: /^Recent background runs/ })).toBeVisible();
    await expect(page.getByText('The model account did not answer in time.')).toBeVisible();
    await expect(page.getByText('$0.02 (estimate)').first()).toBeVisible();
    await expect(page.getByTestId('project-spend').first()).toContainText('$0.05 this month (cap for all projects: $5.00)');
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('heading', { name: 'Background work' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, `background-${name}.png`), fullPage: true });
  });
}

test('personal status refreshes on a live event, not on the timer', async ({ page }) => {
  await page.goto('/#/personal');
  await expect(page.getByRole('region', { name: 'New chat' })).toBeVisible();
  const opened = page.waitForRequest((r) => r.url().endsWith('/api/events'));
  await page.reload();
  await opened;
  await expect(page.getByRole('region', { name: 'What is going on' })).toBeVisible();
  const refreshed = page.waitForRequest((r) => r.url().endsWith('/api/personal/status'), { timeout: 5_000 });
  await call(page, 'POST', `/api/background/consent/${projectId}`, { decision: 'allow' });
  await refreshed;
});

for (const [name, scheme, width] of [['desktop-dark', 'dark', 1280], ['desktop-light', 'light', 1280], ['phone', 'dark', 390]] as const) {
  test(`personal status panel, ${name}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('acc-theme', t), scheme);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/#/personal');
    await expect(page.getByRole('region', { name: 'What is going on' })).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: path.join(SHOTS, `status-${name}.png`), fullPage: true });
  });
}
