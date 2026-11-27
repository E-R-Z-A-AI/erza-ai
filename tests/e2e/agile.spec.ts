import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// Agile work on the board: epics that roll up, the done gate on Approve, and the review limit. The agent is the scripted ACP stand-in.
test.describe.configure({ mode: 'serial' });

const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');
const SHOTS = process.env.ACC_SHOTS_DIR ?? '';
const headers = () => (signedIn());
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });

async function project(request: APIRequestContext, repo = false): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-agile-'));
  if (repo) {
    git(folder, 'init', '-q'); git(folder, 'config', 'user.email', 'e2e@example.invalid'); git(folder, 'config', 'user.name', 'e2e');
    fs.writeFileSync(path.join(folder, 'README.md'), '# fixture\n'); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'fixture');
  }
  return ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
}
const card = async (request: APIRequestContext, projectId: string, title: string, extra: Record<string, unknown> = {}) =>
  ((await (await request.post(`/api/projects/${projectId}/board/cards`, { headers: headers(), data: { title, ...extra } })).json()) as { card: { id: string } }).card.id;
const post = (request: APIRequestContext, projectId: string, p: string, data: unknown = {}) => request.post(`/api/projects/${projectId}/board/cards/${p}`, { headers: headers(), data });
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

test('a big job shows its progress from its cards on its own page and only the person closes it', async ({ page, request }) => {
  const id = await project(request);
  const epic = await card(request, id, 'Checkout rounding', { kind: 'epic' });
  const kids = [await card(request, id, 'Round line totals', { parentId: epic, criteria: [{ text: 'Rounds to cents', state: 'met' }] }), await card(request, id, 'Round the receipt', { parentId: epic }), await card(request, id, 'Document it', { parentId: epic })];
  await post(request, id, `${kids[0]}/done`);
  await post(request, id, `${kids[1]}/move`, { status: 'in_review' });

  await page.goto(`/#/work/${id}/jobs`);
  const row = page.getByRole('list', { name: 'Big jobs' }).getByRole('listitem').filter({ hasText: 'Checkout rounding' });
  await expect(row).toContainText('1 of 3 approved, 1 waiting for you, 1 not started');
  await expect(row.getByRole('img')).toHaveAttribute('aria-label', /1 of 3 approved/);
  await row.getByRole('link', { name: 'Checkout rounding' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Checkout rounding' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Waiting for you' })).toContainText('Round the receipt');
  await expect(page.getByRole('region', { name: 'Progress' })).toContainText('Criteria met 1 of 1');
  await shot(page, 'big-job');

  await post(request, id, `${kids[1]}/done`);
  await post(request, id, `${kids[2]}/done`);
  await expect(page.getByText('Ready to close').first()).toBeVisible();
  expect(await status(request, id, epic)).toBe('todo');
  await page.getByRole('button', { name: 'Close big job' }).click();
  await expect.poll(() => status(request, id, epic)).toBe('done');
});

test('a big job leaves the To do column, and closing one with open cards asks first, naming how many', async ({ page, request }) => {
  const id = await project(request);
  const epic = await card(request, id, 'Half-done goal', { kind: 'epic' });
  await card(request, id, 'Still open', { parentId: epic });
  await page.goto(`/#/work/${id}`);
  await expect(page.locator('[data-card]').filter({ hasText: 'Still open' })).toBeVisible();
  await expect(page.locator(`[data-card-open="${epic}"]`)).toHaveCount(0);

  await page.goto(`/#/work/${id}/jobs/${epic}`);
  await page.getByRole('button', { name: 'Close big job' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('1 card is still open');
  expect(await status(request, id, epic)).toBe('todo');
  await shot(page, 'big-job-open-children');
  await dialog.getByRole('button', { name: 'Close it anyway' }).click();
  await expect.poll(() => status(request, id, epic)).toBe('done');
});

test('a big job from a spec file shows what it would add and creates nothing until you say so', async ({ page, request }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-spec-'));
  fs.mkdirSync(path.join(folder, 'specs'), { recursive: true });
  fs.writeFileSync(path.join(folder, 'specs/one.md'), ['# Round prices', '', '## Acceptance criteria', '- AC-1: rounds to cents', '- AC-2: keeps the sign', ''].join(String.fromCharCode(10)));
  const id = ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
  await page.goto(`/#/work/${id}/jobs`);
  await page.getByText('More ways to add: from a spec file').click();
  await page.getByLabel('Spec file in the project').fill('specs/one.md');
  await page.getByRole('button', { name: 'Propose cards' }).click();
  await expect(page.getByText('Nothing is created yet.')).toContainText('2 cards');
  await expect(page.getByRole('list', { name: 'Big jobs' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add them to the board' }).click();
  await expect(page.getByRole('list', { name: 'Big jobs' })).toContainText('Round prices');
  await expect(page.getByRole('list', { name: 'Big jobs' })).toContainText('0 of 2 approved');
});

test('Done on a card in review goes through the gate: no machine check passes, an open criterion needs a reason', async ({ page, request }) => {
  const id = await project(request);
  const plain = await card(request, id, 'Plain card');
  const open = await card(request, id, 'Card with an open criterion', { criteria: [{ text: 'Totals match the receipt' }] });
  for (const c of [plain, open]) await post(request, id, `${c}/move`, { status: 'in_review' });

  await page.goto(`/#/work/${id}`);
  const tile = (c: string) => page.locator(`[data-card="${c}"]`);
  await tile(plain).getByRole('button', { name: 'Approve', exact: true }).click();
  await expect.poll(() => status(request, id, plain)).toBe('done');

  await tile(open).getByRole('button', { name: 'Approve', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  await expect(panel.getByRole('region', { name: 'Definition of done' })).toContainText('Needs your attention');
  await expect(panel).toContainText('No machine check');
  expect(await status(request, id, open)).toBe('in_review');
  const anyway = panel.getByRole('button', { name: 'Approve anyway' });
  await expect(anyway).toBeDisabled();
  await panel.getByRole('region', { name: 'Definition of done' }).scrollIntoViewIfNeeded();
  await shot(page, 'gate');
  await panel.getByLabel('Why approve it anyway?').fill('Checked the receipt by hand');
  await anyway.click();
  await expect.poll(() => status(request, id, open)).toBe('done');
});

test('at the review limit the Start button is off, the meter says so, and the person may start anyway with a reason', async ({ page, request }) => {
  const id = await project(request, true);
  const profileId = ((await (await request.post('/api/agents/profiles', { headers: headers(), data: { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] } })).json()) as { definition: { id: string } }).definition.id;
  for (const n of [1, 2, 3, 4]) await post(request, id, `${await card(request, id, `Waiting ${n}`)}/move`, { status: 'in_review' });
  const next = await card(request, id, 'Next job', { assignee: { kind: 'agent', profileId } });

  await page.goto(`/#/work/${id}`);
  const meter = page.getByRole('region', { name: 'Waiting for you' });
  await expect(meter).toContainText('Review 4 of 5');
  await expect(page.locator(`[data-card="${next}"]`).getByRole('button', { name: /^Start with/ })).toBeEnabled();
  await post(request, id, `${await card(request, id, 'Waiting 5')}/move`, { status: 'in_review' });
  await page.reload();
  await expect(meter).toContainText('Review 5 of 5');
  await expect(meter).toContainText('Review queue full. Review something before starting more.');
  const start = page.locator(`[data-card="${next}"]`).getByRole('button', { name: /^Start with/ });
  await expect(start).toBeDisabled();
  await page.locator(`[data-card="${next}"]`).getByRole('button', { name: 'Start anyway…' }).click();
  const notice = page.getByRole('dialog', { name: 'Starting this would go past a limit' });
  await expect(notice).toBeVisible();
  await expect(notice.getByLabel('Why start it anyway?')).toBeVisible();
  const go = notice.getByRole('button', { name: 'Start anyway', exact: true });
  await expect(go).toBeDisabled();
  await shot(page, 'limit');
  await page.getByLabel('Why start it anyway?').fill('The customer is waiting');
  await go.click();
  await expect.poll(() => status(request, id, next), { timeout: 60_000 }).toMatch(/in_progress|in_review/);
});
