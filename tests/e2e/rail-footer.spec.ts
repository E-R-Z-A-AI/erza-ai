import { expect, test, type Page } from '@playwright/test';

const BUSY = '1 chat is running: "Refactor the parser". Stop it first, or confirm cancelling it (--force on the command line).';
const newer = {
  state: 'newer', summary: 'The ERZA folder holds 2 newer changes.', commits: { count: 2, shown: [{ hash: 'abc1234', subject: 'Add a rounding helper' }, { hash: 'def5678', subject: 'Fix the rail' }] },
  changes: [], dependencies: 'same', checkedAt: new Date().toISOString(), note: null, lastRestart: null,
  running: { git: true, commit: 'a'.repeat(40), subject: 'old', dirty: false, startedAt: new Date().toISOString(), build: null }, disk: { commit: 'b'.repeat(40), dirty: false },
};

async function newerVersion(page: Page) {
  const posts: unknown[] = [];
  await page.route('**/api/lifecycle/version*', (route) => route.fulfill({ json: newer }));
  await page.route('**/api/lifecycle/update', (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: BUSY, message: BUSY } });
  });
  return posts;
}

test('the update line opens a popover in place and the view does not change', async ({ page }) => {
  await newerVersion(page);
  await page.goto('/#/inbox');
  const hash = await page.evaluate(() => location.hash);
  await page.getByRole('navigation', { name: 'Main' }).getByText('Newer ERZA: 2 changes').click();
  await expect(page.getByText(newer.summary)).toBeVisible();
  await expect(page.getByText('Add a rounding helper')).toBeVisible();
  expect(await page.evaluate(() => location.hash)).toBe(hash);
});

test('Update and restart with a running session asks before cancelling it', async ({ page }) => {
  const posts = await newerVersion(page);
  await page.goto('/#/inbox');
  await page.getByRole('navigation', { name: 'Main' }).getByText('Newer ERZA: 2 changes').click();
  await page.getByRole('button', { name: 'Update and restart' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel running chats and update?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Refactor the parser');
  expect(posts).toEqual([{ force: false }]);
});

test('an unsigned installed app offers the download instead of updating itself, and says it is a test build', async ({ page }) => {
  const download = 'https://updates.example/erza/ERZA-Setup-0.2.0.exe';
  const release = { version: '0.1.0', signature: 'none', newer: { version: '0.2.0', releaseDate: '2026-11-23T00:00:00.000Z', download }, checkedAt: new Date().toISOString(), problem: 'This build of ERZA is not signed, so it does not update itself. Download the new version and install it; your data stays.' };
  await page.route('**/api/lifecycle/version*', (route) => route.fulfill({ json: { ...newer, summary: 'ERZA 0.2.0 is out; this computer runs 0.1.0', commits: { count: 0, shown: [] }, changes: [{ kind: 'release', text: 'ERZA 0.2.0, released 2026-11-23' }], note: release.problem, release } }));
  await page.goto('/#/inbox');
  await page.getByRole('navigation', { name: 'Main' }).getByText('ERZA 0.2.0 is out', { exact: true }).click();
  await expect(page.getByRole('link', { name: 'Download ERZA 0.2.0' })).toHaveAttribute('href', download);
  await expect(page.getByRole('button', { name: 'Update and restart' })).toHaveCount(0);
  await page.goto('/#/settings//computer');
  await expect(page.getByText('Runs ERZA 0.1.0, not signed: test build.')).toBeVisible();
});

test('a runtime that is not found shows the prerequisite hint, and the copy button copies it', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/#/inbox');
  const checks = (await (await page.request.get('/api/lifecycle/checks')).json()) as { checks: { id: string; fix: string | null }[] };
  const claude = checks.checks.find((c) => c.id === 'claude')!;
  const hint = claude.fix!;
  expect(hint).toContain('npm install -g @anthropic-ai/claude-code');
  const nav = page.getByRole('navigation', { name: 'Main' });
  await nav.getByText(/^(No agent ready|Agents ready|Agent not checked yet)$/).click();
  await expect(nav.getByText(hint, { exact: true })).toBeVisible();
  await nav.getByRole('button', { name: /Copy how to install/ }).first().click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(hint);
});

test('the compact rail keeps both lines as icons with the same text as their names', async ({ page }) => {
  await newerVersion(page);
  await page.addInitScript(() => localStorage.setItem('acc-rail-compact', '1'));
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('/#/inbox');
  const summaries = page.getByRole('navigation', { name: 'Main' }).locator('summary');
  await expect(summaries).toHaveCount(2);
  await expect(summaries.nth(0)).toHaveAccessibleName('Newer ERZA: 2 changes');
  await expect(summaries.nth(1)).toHaveAccessibleName(/^(No agent ready|Agents ready|Agent not checked yet)$/);
  await expect(summaries.nth(0).locator('svg')).toBeVisible();
  await expect(summaries.nth(1).locator('svg')).toBeVisible();
});
