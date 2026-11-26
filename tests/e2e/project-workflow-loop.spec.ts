import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { loopProject } from './loop-support.ts';
import { unregisterUnder } from './project.ts';
import { signedIn } from './token.ts';

test('the project screen runs the loop, fills the items table and cancels one item', async ({ page, request }) => {
  const { id, dir } = await loopProject(page, 'run');
  const items = [
    { index: 0, label: 'S-001 Login', status: 'done', runId: 'r1', costUsd: 0.12, error: null, cardId: null },
    { index: 1, label: 'S-002 Billing', status: 'running', runId: 'r2', costUsd: null, error: null, cardId: null },
    { index: 2, label: 'S-003 Search', status: 'skipped', runId: null, costUsd: null, error: 'The loop budget was reached.', cardId: null },
  ];
  let open: string | null = null;
  const cancelled: string[] = [];
  await page.route(`**/api/projects/${id}/workflows`, (r) => r.fulfill({ json: { workflows: [{ id: 'wf-loop', name: 'Project review loop', chatStart: true, openRunId: open, role: 'items', partOf: null, steps: [], lastRun: null }] } }));
  await page.route('**/api/workflows/wf-loop/runs', (r) => { open = 'run-1'; return r.fulfill({ status: 201, json: { runId: 'run-1' } }); });
  await page.route('**/api/workflow-runs/run-1', (r) => r.fulfill({ json: { run: { id: 'run-1', workflowId: 'wf-loop', versionId: 'v1', status: 'running', failure: null, startedAt: new Date().toISOString(), finishedAt: null, input: {}, output: null, values: {} } } }));
  await page.route('**/api/workflows/wf-loop/versions/v1', (r) => r.fulfill({ json: { version: { definition: { nodes: [{ id: 'each', type: 'flow.map', config: {} }] } } } }));
  await page.route('**/api/workflow-runs/run-1/items**', (r) => r.fulfill({ json: { items: items.map((i) => (cancelled.includes('r2') && i.runId === 'r2' ? { ...i, status: 'cancelled' } : i)), next: null } }));
  await page.route('**/api/workflow-runs/r2/cancel', (r) => { cancelled.push('r2'); return r.fulfill({ json: {} }); });

  await page.goto(`/#/overview/${id}`);
  await page.getByRole('button', { name: 'Run Project review loop' }).click();
  const table = page.getByRole('region', { name: 'Items' });
  await expect(table.getByRole('row')).toHaveCount(4);
  await expect(table.locator('[data-item="2"]')).toContainText('Skipped');
  await page.getByRole('button', { name: 'Cancel S-002 Billing' }).click();
  await expect(table.locator('[data-item="1"]')).toContainText('Cancelled');
  await expect(table.locator('[data-item="0"]')).toContainText('Done');

  await page.setViewportSize({ width: 390, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; });
  await expect(table.locator('[data-item="0"]')).toBeVisible();

  fs.rmSync(dir, { recursive: true, force: true });
  await unregisterUnder(request, dir);
});

test('the project screen says what each workflow does, what is ready and who starts the per-card one', async ({ page, request }) => {
  const { id, dir } = await loopProject(page, 'roles');
  const at = new Date(Date.now() - 5 * 60_000).toISOString();
  await page.route(`**/api/projects/${id}/workflows`, (r) => r.fulfill({ json: { workflows: [
    { id: 'wf-item', name: 'Card item', chatStart: false, openRunId: null, role: 'per-item', partOf: 'Card loop', steps: [], lastRun: null },
    { id: 'wf-cards', name: 'Card loop', chatStart: false, openRunId: null, role: 'cards', partOf: null, steps: ['build', 'review', 'fix'], lastRun: { status: 'cancelled', at } },
  ] } }));
  await page.route(`**/api/projects/${id}/board/start-ready**`, (r) => r.fulfill({ json: { start: ['c1', 'c2'], skipped: [], max: 2, more: 1, uncommitted: 0 } }));
  await page.goto(`/#/overview/${id}`);
  const section = page.locator('[data-project-links]');
  await expect(section).toContainText('The agents build the cards you put in To do. You start them with Run and merge what comes back.');
  const loop = section.locator('[data-linked-workflow="wf-cards"]');
  await expect(loop).toContainText('build → review → fix');
  await expect(loop).toContainText('3 cards ready now: press Run.');
  await expect(loop.locator('[data-card-steps] li')).toHaveCount(5);
  await expect(loop.locator('[data-card-steps]')).toContainText('You check the run branch, merge it into your branch, and mark the cards Done.');
  await expect(loop).toContainText(/Last run was cancelled 5 min/);
  await expect(loop.getByRole('button', { name: 'Run Card loop' })).toBeEnabled();
  const item = loop.locator('[data-linked-workflow="wf-item"]');
  await expect(item).toContainText('Every card goes through');
  await expect(item).toContainText('Card item (build → review → fix)');
  await expect(section.locator('[data-linked-workflow="wf-item"]')).toHaveCount(1);
  await expect(item.getByRole('button', { name: /^Run/ })).toHaveCount(0);
  await expect(section.locator('li').first()).toHaveAttribute('data-role', 'cards');
  const guide = section.locator('details', { hasText: 'Guide: build cards with a workflow, step by step' });
  await expect(guide).not.toHaveAttribute('open', '');
  await guide.locator('summary').click();
  await expect(guide.locator('[data-workflow-guide] ol > li')).toHaveCount(6);
  await expect(guide).toContainText('Publish both drafts');

  await page.route(`**/api/projects/${id}/board/start-ready**`, (r) => r.fulfill({ json: { start: [], skipped: [], max: 2, more: 0, uncommitted: 0 } }));
  await page.reload();
  await expect(loop).toContainText('Nothing to build yet');
  await expect(loop.getByRole('link', { name: 'Open the Board' })).toHaveAttribute('href', `#/work/${id}`);
  await expect(loop.getByRole('button', { name: 'Run Card loop' })).toBeDisabled();
  fs.rmSync(dir, { recursive: true, force: true });
  await unregisterUnder(request, dir);
});

test('AC-30: a card on the board starts with the project\'s workflow through the run route', async ({ page, request }) => {
  const { id, dir } = await loopProject(page, 'card');
  const made = await page.request.post(`/api/projects/${id}/board/cards`, { data: { title: 'Round the prices' }, headers: signedIn() });
  const cardId = ((await made.json()) as { card: { id: string } }).card.id;
  const sent: unknown[] = [];
  await page.route(`**/api/projects/${id}/workflows`, (r) => r.fulfill({ json: { workflows: [{ id: 'wf-loop', name: 'Project build loop', chatStart: false, openRunId: null }] } }));
  await page.route('**/api/workflows/wf-loop/runs', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ status: 201, json: { runId: 'run-1' } }); });

  await page.goto(`/#/work/${id}`);
  await page.locator('[data-card-open]', { hasText: 'Round the prices' }).click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  await panel.getByRole('button', { name: 'Start with Project build loop' }).click();
  await expect(panel.getByRole('status')).toContainText('Project build loop started on this card');
  expect(sent).toEqual([{ input: {}, projectId: id, cardId }]);

  fs.rmSync(dir, { recursive: true, force: true });
  await unregisterUnder(request, dir);
});

test('a card whose workflow run failed shows the reason in plain words beside Try again', async ({ page, request }) => {
  const { id, dir } = await loopProject(page, 'card-failed');
  const made = await page.request.post(`/api/projects/${id}/board/cards`, { data: { title: 'Review the specs' }, headers: signedIn() });
  const cardId = ((await made.json()) as { card: { id: string } }).card.id;
  const reason = 'plan: The agent could not finish the step.';
  await page.route(`**/api/projects/${id}/workflows`, (r) => r.fulfill({ json: { workflows: [{ id: 'wf-loop', name: 'Project review loop', chatStart: true, openRunId: null }] } }));
  await page.route(`**/api/projects/${id}/board/cards/${cardId}`, async (r) => {
    const real = await (await r.fetch()).json() as { card: Record<string, unknown> };
    return r.fulfill({ json: { ...real, card: { ...real.card, status: 'blocked', blockedReason: reason } } });
  });

  await page.goto(`/#/work/${id}`);
  await page.locator('[data-card-open]', { hasText: 'Review the specs' }).click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  await expect(panel.getByRole('alert')).toContainText('Why it stopped');
  await expect(panel.getByRole('alert')).toContainText(reason);
  await expect(panel.getByRole('button', { name: 'Try again' })).toBeVisible();

  fs.rmSync(dir, { recursive: true, force: true });
  await unregisterUnder(request, dir);
});
