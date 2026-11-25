import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// Estimates beside actuals on the card, and iterations: off until the project turns them on, committed only by a click.
test.describe.configure({ mode: 'serial' });

const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');
const SHOTS = process.env.ACC_SHOTS_DIR ?? '';
const headers = () => (signedIn());
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

async function project(request: APIRequestContext, repo = false): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-iter-'));
  if (repo) {
    git(folder, 'init', '-q'); git(folder, 'config', 'user.email', 'e2e@example.invalid'); git(folder, 'config', 'user.name', 'e2e');
    fs.writeFileSync(path.join(folder, 'README.md'), '# fixture\n'); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'fixture');
  }
  return ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
}
const card = async (request: APIRequestContext, projectId: string, title: string, extra: Record<string, unknown> = {}) =>
  ((await (await request.post(`/api/projects/${projectId}/board/cards`, { headers: headers(), data: { title, ...extra } })).json()) as { card: { id: string } }).card.id;
const estimate = (request: APIRequestContext, projectId: string, id: string, data: unknown) => request.put(`/api/projects/${projectId}/work/cards/${id}/estimate`, { headers: headers(), data });
const status = async (request: APIRequestContext, projectId: string, id: string) =>
  ((await (await request.get(`/api/projects/${projectId}/board/cards/${id}`, { headers: headers() })).json()) as { card: { status: string } }).card.status;

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const [label, size] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, `${name}-${label}.png`), fullPage: false });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test('a card shows its estimate beside what it cost, and an unreported cost reads unknown, never $0', async ({ page, request }) => {
  const id = await project(request, true);
  const profileId = ((await (await request.post('/api/agents/profiles', { headers: headers(), data: { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] } })).json()) as { definition: { id: string } }).definition.id;
  const work = await card(request, id, 'Round the receipt totals', { assignee: { kind: 'agent', profileId } });

  await page.goto(`/#/work/${id}`);
  await page.locator(`[data-card-open="${work}"]`).click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  const section = panel.getByRole('region', { name: 'Estimate and actual' });
  await expect(section.getByRole('table', { name: 'Estimate and actual' })).toContainText('no estimate');
  await section.getByRole('button', { name: 'Suggest an estimate' }).click();
  await expect(section).toContainText('type one');

  await section.getByLabel('Dollars').fill('2');
  await section.getByLabel('Reviews').fill('2');
  await section.getByRole('button', { name: 'Save estimate' }).click();
  await expect(section.getByRole('table')).toContainText('$2.00');
  await expect(section.getByRole('table')).toContainText('nothing yet');
  const detail = (await (await request.get(`/api/projects/${id}/board/cards/${work}`, { headers: headers() })).json()) as { card: { budgetUsd: number | null } };
  expect(detail.card.budgetUsd).toBe(3);

  await panel.getByRole('button', { name: /^Start with/ }).click();
  await expect.poll(() => status(request, id, work), { timeout: 60_000 }).toBe('in_review');
  await expect(section.getByRole('table')).not.toContainText('$0');
  await section.scrollIntoViewIfNeeded();
  await shot(page, 'estimate');
});

test('the first Plan a round turns rounds on; planning, an over-limit start that reads Start anyway, then finishing early', async ({ page, request }) => {
  const id = await project(request);
  const a = await card(request, id, 'Price rounding');
  const b = await card(request, id, 'Receipt layout');
  await estimate(request, id, a, { usd: 4, reviewRounds: 2 });
  await estimate(request, id, b, { usd: 3, reviewRounds: 1 });
  const rounds = async () => ((await (await request.get(`/api/projects/${id}/work/settings`, { headers: headers() })).json()) as { iterations: boolean }).iterations;
  expect(await rounds()).toBe(false);

  await page.goto(`/#/work/${id}/plan`);
  await expect(page.getByText('A round is a week or so of work with a goal.')).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Checkout polish');
  await page.getByLabel('Goal').fill('Receipts round correctly');
  await page.getByRole('button', { name: 'Plan a round' }).click();
  const next = page.getByRole('region', { name: 'Next round' });
  await expect(next.getByRole('heading', { name: 'Checkout polish' })).toBeVisible();
  expect(await rounds()).toBe(true);

  const notPlanned = page.getByRole('region', { name: 'Not planned yet' });
  await notPlanned.locator('li', { hasText: 'Price rounding' }).getByRole('button', { name: /to the round$/ }).click();
  await notPlanned.locator('li', { hasText: 'Receipt layout' }).getByRole('button', { name: /to the round$/ }).click();
  await expect(next.getByRole('status')).toContainText('2 cards, about 3 reviews and $7.00. That fits.');
  await expect(next.getByRole('button', { name: 'Start this round' })).toBeVisible();

  const fits = page.getByRole('complementary', { name: 'What fits' });
  await fits.getByRole('button', { name: 'Change limits' }).click();
  await fits.getByLabel('Reviews you can give').fill('2');
  await fits.getByLabel('Money limit').fill('5');
  await fits.getByRole('button', { name: 'Save limits' }).click();
  await expect(next.getByRole('status')).toContainText('more reviews and more money');
  await expect(fits).toContainText('Over the limit');
  await shot(page, 'plan-over');
  await next.getByRole('button', { name: 'Start anyway' }).click();
  await expect(page).toHaveURL(/\/rounds\//);
  await expect(page.getByRole('heading', { level: 1, name: 'Checkout polish' })).toBeVisible();
  await expect(page.getByText('Running', { exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Limits' })).toContainText('Money');
  await shot(page, 'round');

  await page.getByRole('button', { name: 'Finish early' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Finish round' })).toBeVisible();
  await shot(page, 'round-finish');
  await page.getByRole('button', { name: 'Finish round' }).click();
  await expect(page.getByRole('region', { name: 'Report' })).toContainText('0 of 2 approved');
  await expect(page.getByText('Finished', { exact: true })).toBeVisible();
  expect(await status(request, id, a)).toBe('todo');
});

test('finishing asks what happens to each unfinished card, and a repeated round name is refused', async ({ page, request }) => {
  const id = await project(request);
  const a = await card(request, id, 'Left over A');
  const b = await card(request, id, 'Left over B');
  await request.patch(`/api/projects/${id}`, { headers: headers(), data: { agile: { iterations: true } } });
  const made = (await (await request.post(`/api/projects/${id}/work/iterations`, { headers: headers(), data: { name: 'First window', goal: '' } })).json()) as { iteration: { id: string; version: number } };
  await request.patch(`/api/projects/${id}/work/iterations/${made.iteration.id}`, { headers: headers(), data: { version: made.iteration.version, cardIds: [a, b] } });
  await request.post(`/api/projects/${id}/work/iterations/${made.iteration.id}/commit`, { headers: headers(), data: { confirmOver: true } });
  const again = await request.post(`/api/projects/${id}/work/iterations`, { headers: headers(), data: { name: 'first window', goal: '' } });
  expect(again.status()).toBe(409);

  await page.goto(`/#/work/${id}/rounds/${made.iteration.id}/finish`);
  const list = page.getByRole('list', { name: 'Unfinished cards' });
  await expect(list.getByRole('combobox')).toHaveCount(2);
  await list.getByRole('combobox').first().selectOption('backlog');
  await shot(page, 'finish-decisions');
  await page.getByRole('button', { name: 'Finish round' }).click();
  await expect(page.getByRole('region', { name: 'Report' })).toBeVisible();

  await page.goto(`/#/work/${id}/rounds`);
  await expect(page.getByRole('region', { name: 'Finished' })).toContainText('First window');
  await page.reload();
  await expect(page.getByRole('region', { name: 'Finished' })).toContainText('First window');
});

test('the not planned list leaves out done cards and cards another round holds', async ({ page, request }) => {
  const id = await project(request);
  await card(request, id, 'Free card');
  const held = await card(request, id, 'Held card');
  const finished = await card(request, id, 'Finished card');
  await request.post(`/api/projects/${id}/board/cards/${finished}/done`, { headers: headers(), data: {} });
  await request.patch(`/api/projects/${id}`, { headers: headers(), data: { agile: { iterations: true } } });
  const one = (await (await request.post(`/api/projects/${id}/work/iterations`, { headers: headers(), data: { name: 'Window one', goal: '' } })).json()) as { iteration: { id: string; version: number } };
  await request.patch(`/api/projects/${id}/work/iterations/${one.iteration.id}`, { headers: headers(), data: { version: one.iteration.version, cardIds: [held] } });

  await page.goto(`/#/work/${id}/plan`);
  const free = page.getByRole('region', { name: 'Not planned yet' });
  await expect(free).toContainText('Free card');
  await expect(free).not.toContainText('Held card');
  await expect(free).not.toContainText('Finished card');
  await expect(page.getByRole('region', { name: 'Next round' })).toContainText('Held card');
});

test('Start all ready counts only the cards that can start now and says why the rest wait', async ({ page, request }) => {
  const id = await project(request, true);
  const profileId = ((await (await request.post('/api/agents/profiles', { headers: headers(), data: { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] } })).json()) as { definition: { id: string } }).definition.id;
  await request.patch(`/api/projects/${id}`, { headers: headers(), data: { agile: { reviewLimit: 1 } } });
  const waiting = await card(request, id, 'Waiting for review');
  await request.post(`/api/projects/${id}/board/cards/${waiting}/move`, { headers: headers(), data: { status: 'in_review' } });
  for (const n of [1, 2]) await card(request, id, `Ready ${n}`, { assignee: { kind: 'agent', profileId } });

  await page.goto(`/#/work/${id}`);
  const all = page.getByRole('button', { name: /^Start all ready/ });
  await expect(all).toHaveText('Start all ready (0)');
  await expect(all).toBeDisabled();
  await expect(page.getByText('None can start now')).toContainText('Review queue full');
  await shot(page, 'start-all-held');
});
