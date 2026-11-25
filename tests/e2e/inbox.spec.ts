import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { signedIn } from './token.ts';

// The memory folder of this run's bridge (playwright.config.ts); the proposal queue is read from it on every request.
const DATA = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-data-${process.env.ACC_E2E_RUN}`);
const MEMORY = path.join(DATA, 'memory');

test('a memory waiting for a decision shows on Home and in the Inbox, and is settled from the Inbox by keyboard', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const text = 'أفضّل الإجابات القصيرة، in short paragraphs';
  fs.mkdirSync(MEMORY, { recursive: true });
  fs.writeFileSync(path.join(MEMORY, 'proposed.json'), JSON.stringify([
    { id: 'inbox-e2e', kind: 'preference', text, projectId: null, sessionId: 's', sessionTitle: 'Planning the week', source: 'rule', confidence: 1, createdAt: new Date().toISOString() },
  ]));
  // Home shows first-run setup until a project exists; run alone, this test would otherwise find none.
  await page.request.post('/api/projects', { headers: signedIn(), data: { name: `Inbox check ${Date.now()}`, description: 'For the inbox test.' } });

  await page.goto('/#/home');
  const card = page.getByRole('region', { name: 'Needs you' });
  await expect(card.getByText(text)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^Inbox \d+ waiting for you$/ })).toBeVisible();
  await card.getByRole('button', { name: /^See all/ }).click();

  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: text });
  await expect(row).toContainText('Preference · from “Planning the week”');
  await row.focus();
  await page.keyboard.press('a');
  await expect(row).toHaveCount(0);
  const toast = page.getByRole('status').filter({ hasText: 'Remembered' });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'Dismiss' }).click();

  await expect.poll(async () => (await page.request.get('/api/memory', { headers: signedIn() }).then((r) => r.json())).entries.map((e: { text: string }) => e.text)).toContain(text);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  await expect(page.getByText(text)).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
  // The memory spec that runs next starts from an empty memory.
  fs.rmSync(path.join(MEMORY, 'entries'), { recursive: true, force: true });
});

test('every line of one kind is settled at once, with one note for the lot', async ({ page }) => {
  const texts = ['Always answer in short paragraphs.', 'Never push to the main branch.'];
  fs.mkdirSync(MEMORY, { recursive: true });
  fs.writeFileSync(path.join(MEMORY, 'proposed.json'), JSON.stringify(texts.map((text, i) => (
    { id: `bulk-${i}`, kind: 'preference', text, projectId: null, sessionId: 's', sessionTitle: 'Planning', source: 'rule', confidence: 1, createdAt: new Date().toISOString() }
  ))));

  await page.goto('/#/inbox');
  for (const text of texts) await expect(page.getByText(text)).toBeVisible({ timeout: 60_000 });
  // With other kinds waiting from earlier specs, the bulk action shows once the list is narrowed to one kind.
  const only = page.getByRole('group', { name: 'Show' }).getByRole('button', { name: /^To remember/ });
  if (await only.count()) await only.click();
  await page.getByRole('button', { name: 'Remember: all 2' }).click();
  for (const text of texts) await expect(page.getByText(text)).toHaveCount(0);
  const toast = page.getByRole('status').filter({ hasText: 'Remember: 2 done' });
  await expect(toast).toBeVisible();
  await toast.getByRole('button', { name: 'Dismiss' }).click();

  await expect.poll(async () => (await page.request.get('/api/memory', { headers: signedIn() }).then((r) => r.json())).entries.map((e: { text: string }) => e.text).sort()).toEqual([...texts].sort());
  fs.rmSync(path.join(MEMORY, 'entries'), { recursive: true, force: true });
});

test('a workflow approval names its workflow, step and what is being approved, and opens its run', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const def = {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { draft: { schema: { type: 'string' }, reducer: 'last' } }, entry: 'start',
    nodes: [
      { id: 'start', type: 'trigger.manual', config: {} },
      { id: 'write', type: 'data.set', config: { key: 'draft', value: { lang: 'cel', src: '"Release notes for version 2"' } } },
      { id: 'check', type: 'human.approval', config: { message: 'Publish this draft?' } },
      { id: 'end', type: 'flow.end', config: {} },
    ],
    edges: [
      { from: 'start', fromPort: 'next', to: 'write', toPort: 'in' }, { from: 'write', fromPort: 'next', to: 'check', toPort: 'in' },
      { from: 'check', fromPort: 'approved', to: 'end', toPort: 'in' }, { from: 'check', fromPort: 'rejected', to: 'end', toPort: 'in' },
    ],
  };
  const headers = signedIn();
  const made = await (await page.request.post('/api/workflows', { headers, data: { name: 'Release helper' } })).json();
  const workflowId: string = made.workflow.id;
  await page.request.put(`/api/workflows/${workflowId}/draft`, { headers, data: { revision: made.draft.revision, definition: def, layout: { nodes: {} } } });
  const pub = await (await page.request.post(`/api/workflows/${workflowId}/publish`, { headers })).json();
  if (pub.approval === 'required') await page.request.post(`/api/workflows/${workflowId}/versions/${pub.version.id}/approve`, { headers, data: { manifestHash: pub.manifestHash } });
  const { runId } = await (await page.request.post(`/api/workflows/${workflowId}/runs`, { headers, data: {} })).json();

  await page.goto('/#/inbox');
  const row = page.getByRole('article', { name: 'Publish this draft?' });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText('Release helper');
  await expect(row).toContainText('Release helper · Ask for approval');
  await expect(row).toContainText('draft: Release notes for version 2');
  await row.getByRole('button', { name: 'Open the run' }).click();

  await expect(page).toHaveURL(new RegExp(`#/workflows/[^/]*/${workflowId}$`));
  await expect(page.getByRole('region', { name: 'Test run' }).getByRole('status')).toHaveAttribute('data-run-status', 'waiting', { timeout: 30_000 });
  await page.request.post(`/api/workflow-runs/${runId}/cancel`, { headers, data: {} });
  expect(errors).toEqual([]);
});

test('a note a workflow left shows in the Inbox and is dismissed from there', async ({ page }) => {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'inbox-notes.json'), JSON.stringify([{ id: 'e2e-note', title: 'Nightly review', message: 'All 12 checks passed.', at: new Date().toISOString() }]));

  await page.goto('/#/inbox');
  const row = page.getByRole('listitem').filter({ hasText: 'All 12 checks passed.' });
  await expect(row).toBeVisible({ timeout: 60_000 });
  await expect(row).toContainText('Nightly review');
  await row.getByRole('button', { name: 'Dismiss' }).click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
  await expect(page.getByText('All 12 checks passed.')).toHaveCount(0);
});

test('the Inbox narrows to one project and remembers it; a note opens as formatted text and is marked read', async ({ page }) => {
  const headers = signedIn();
  const name = `Filter check ${Date.now()}`;
  const made = await (await page.request.post('/api/projects', { headers, data: { name, description: 'For the inbox filter test.' } })).json();
  const projectId: string = made.project?.id ?? made.id;
  const mine = 'Keep the filter test memory.';
  fs.mkdirSync(MEMORY, { recursive: true });
  fs.writeFileSync(path.join(MEMORY, 'proposed.json'), JSON.stringify([
    { id: 'filter-1', kind: 'preference', text: mine, projectId, sessionId: 's', sessionTitle: 'Planning', source: 'rule', confidence: 1, createdAt: new Date().toISOString() },
  ]));
  fs.writeFileSync(path.join(DATA, 'inbox-notes.json'), JSON.stringify([{ id: 'filter-note', title: 'Your weekly digest', message: '- First **point**\n\n| Topic | Count |\n|---|---|\n| Docs | 3 |', at: new Date().toISOString() }]));

  await page.goto('/#/inbox');
  const filter = page.getByRole('combobox', { name: 'Project' });
  await expect(page.getByText(mine)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Your weekly digest')).toBeVisible();

  await filter.selectOption({ value: projectId });
  await expect(page.getByText(mine)).toBeVisible();
  await expect(page.getByText('Your weekly digest')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Project' })).toHaveValue(projectId);
  await expect(page.getByText('Your weekly digest')).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Project' }).selectOption({ value: '__none__' });
  await expect(page.getByText(mine)).toHaveCount(0);
  const row = page.getByRole('listitem').filter({ hasText: 'Your weekly digest' });
  await row.getByRole('button', { name: 'Read' }).click();
  const note = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Close' }) });
  await expect(note.locator('strong')).toHaveText('point');
  await expect(note.locator('table')).toBeVisible();
  await expect(note).not.toContainText('|---|');
  await note.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('table')).toHaveCount(0);
  await row.getByRole('button', { name: 'Read' }).click();
  await page.getByRole('button', { name: 'Mark read' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Your weekly digest' })).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Project' }).selectOption('');
  fs.rmSync(path.join(MEMORY, 'proposed.json'), { force: true });
  fs.rmSync(path.join(DATA, 'inbox-notes.json'), { force: true });
});
