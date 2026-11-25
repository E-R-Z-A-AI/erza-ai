import { expect, test, type Page } from '@playwright/test';
import { call, chain, open, seed, set } from './workflow-support.ts';

// The three workflow types: personal, client and ERZA.
test.describe.configure({ mode: 'serial' });
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const ERZA_ID = { current: '' };
const tag = Date.now().toString(36);

// ERZA's own workflows come from a model run in the background; the page is shown one by relabelling a seeded workflow in the responses.
async function asSystem(page: Page, id: string) {
  await page.route(/\/api\/workflows(\/[^/?]+)?(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') { await route.continue(); return; }
    const r = await route.fetch();
    const body = await r.json();
    const mark = <T extends { id?: string; scope?: unknown }>(w: T) => (w.id === id ? { ...w, scope: { kind: 'system', id: 'erza' } } : w);
    await route.fulfill({ response: r, json: body.workflows ? { workflows: body.workflows.map(mark) } : { ...body, workflow: mark(body.workflow) } });
  });
}

test('create one of each type: a personal workflow, and a client workflow whose client is made by name then picked again', async ({ page }) => {
  await page.goto('/#/workflows');
  await page.getByLabel('New workflow').fill('Mine');
  await expect(page.getByRole('radio', { name: 'Personal' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'ERZA' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mine' })).toBeVisible();
  await expect(page.locator('[data-badge="scope"]')).toHaveText('Personal');
  await page.getByRole('button', { name: 'Exit', exact: true }).click();

  await page.getByLabel('New workflow').fill('Onboarding');
  await page.getByRole('radio', { name: 'Client' }).check();
  await page.getByRole('textbox', { name: 'Client' }).fill('Acme Ltd');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Onboarding' })).toBeVisible();
  await expect(page.locator('[data-badge="scope"]')).toHaveText('Client: Acme Ltd');
  await expect(page.locator('[data-badge="scope"]')).toHaveAttribute('data-type', 'client');
  await page.getByRole('button', { name: 'Exit', exact: true }).click();

  await page.getByLabel('New workflow').fill('Offboarding');
  await page.getByRole('radio', { name: 'Client' }).check();
  await page.getByRole('group', { name: 'Your clients' }).getByRole('button', { name: 'Acme Ltd' }).click();
  await expect(page.getByRole('textbox', { name: 'Client' })).toHaveValue('Acme Ltd');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Offboarding' })).toBeVisible();
  await expect(page.locator('[data-badge="scope"]')).toHaveText('Client: Acme Ltd');
  const clients = (await call(page, 'get', '/api/workflow-clients')).clients as { name: string }[];
  expect(clients.filter((c) => c.name === 'Acme Ltd')).toHaveLength(1);
});

test('a client workflow can be published, run and exported', async ({ page }) => {
  const id = await seed(page, 'Client run', chain([set('one', 'a', '"1"')]), true, { type: 'client', clientName: 'Export Co' });
  expect((await call(page, 'post', `/api/workflows/${id}/runs`, {})).runId).toBeTruthy();
  const exported = await call(page, 'post', `/api/workflows/${id}/export`, {});
  expect(exported.exportId).toBeTruthy();
});

test('the list badges every workflow by type and filters by type', async ({ page }) => {
  const mine = await seed(page, `List personal ${tag}`, chain([set('one', 'a', '"1"')]));
  const theirs = await seed(page, `List client ${tag}`, chain([set('one', 'a', '"1"')]), false, { type: 'client', clientName: 'Filter Co' });
  ERZA_ID.current = await seed(page, `List erza ${tag}`, chain([set('one', 'a', '"1"')]));
  await asSystem(page, ERZA_ID.current);
  await page.goto('/#/workflows');
  const row = (name: string) => page.getByRole('group', { name, exact: true });
  await expect(row(`List personal ${tag}`)).toBeVisible();
  await expect(row(`List personal ${tag}`).locator('[data-badge="scope"]')).toHaveText('Personal');
  await expect(row(`List client ${tag}`).locator('[data-badge="scope"]')).toHaveText('Client: Filter Co');
  await expect(row(`List erza ${tag}`).locator('[data-badge="scope"]')).toHaveText('ERZA');
  expect(mine && theirs).toBeTruthy();

  const tabs = page.getByRole('tablist', { name: 'Workflow type' });
  await tabs.getByRole('tab', { name: /^Client/ }).click();
  await expect(row(`List client ${tag}`)).toBeVisible();
  await expect(row(`List personal ${tag}`)).toHaveCount(0);
  await expect(row(`List erza ${tag}`)).toHaveCount(0);
  await tabs.getByRole('tab', { name: /^ERZA/ }).click();
  await expect(row(`List erza ${tag}`)).toBeVisible();
  await expect(row(`List client ${tag}`)).toHaveCount(0);
  await tabs.getByRole('tab', { name: /^Personal/ }).click();
  await expect(row(`List personal ${tag}`)).toBeVisible();
  await expect(row(`List erza ${tag}`)).toHaveCount(0);
  await tabs.getByRole('tab', { name: /^All/ }).click();
  await expect(row(`List erza ${tag}`)).toBeVisible();
});

test('an ERZA workflow is badged as system, opens view only with a warning, and Edit a copy makes a personal copy and leaves the original', async ({ page }) => {
  const id = await seed(page, 'System summary', chain([set('one', 'a', '"1"')]), true);
  await asSystem(page, id);
  await open(page, id);
  await expect(page.locator('[data-badge="scope"]')).toHaveText('ERZA');
  await expect(page.locator('[data-badge="scope"]')).toHaveAttribute('data-type', 'system');
  await expect(page.getByText('ERZA runs this workflow itself')).toBeVisible();
  await expect(page.getByText(/undone the next time ERZA needs it/)).toBeVisible();
  for (const name of ['Publish', 'Test', 'Undo', 'Add a step', 'Export']) await expect(page.getByRole('button', { name })).toHaveCount(0);
  await expect(page.getByRole('complementary', { name: 'Steps' })).toHaveCount(0);
  await expect(page.locator('[data-node="one"]')).toBeVisible();
  await page.locator('[data-node="one"]').getByRole('button', { name: /^one/ }).focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-node="one"]')).toBeVisible();
  const before = (await call(page, 'get', `/api/workflows/${id}`)).draft.revision;

  await page.getByRole('button', { name: 'Edit a copy' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'System summary (copy)' })).toBeVisible();
  await expect(page.locator('[data-badge="scope"]')).toHaveText('Personal');
  await expect(page.locator('[data-node="one"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
  expect((await call(page, 'get', `/api/workflows/${id}`)).draft.revision).toBe(before);
});
