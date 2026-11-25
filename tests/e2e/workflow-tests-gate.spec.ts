import { expect, test } from '@playwright/test';
import { call, chain, open, saved, seed, set } from './workflow-support.ts';

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const def = () => chain([set('one', 'a', '"1"')]);
const equals = (value: string) => [{ id: 'c1', name: 'sets a', input: {}, expect: { checks: [{ kind: 'equals', key: 'a', value }] } }];

test('the Tests tab adds a case from the last run, runs it and shows pass or fail', async ({ page }) => {
  const id = await seed(page, 'Tests tab', def(), true);
  await open(page, id);
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.getByText('Finished', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: /^Tests/ }).click();
  await expect(page.locator('[data-gate-note]')).toContainText('publishes straight away');
  await page.getByRole('button', { name: 'Add from the last run' }).click();
  await page.getByRole('button', { name: 'Save case' }).click();
  const row = page.locator('[data-test-case]');
  await expect(row).toHaveCount(1);
  await expect(page.locator('[data-gate-note]')).toContainText('Publishing runs these 1 test first');
  await page.getByRole('button', { name: 'Run the tests' }).click();
  await expect(row.locator('[data-outcome="passed"]')).toBeVisible();

  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Expected value (JSON)').fill('"wrong"');
  await page.getByRole('button', { name: 'Save case' }).click();
  await page.getByRole('button', { name: 'Run the tests' }).click();
  await expect(row.locator('[data-outcome="failed"]')).toBeVisible();
  await expect(row).toContainText('state "a" is "1", expected "wrong"');
});

test('publishing is refused with the failing case, and Publish anyway goes through', async ({ page }) => {
  const id = await seed(page, 'Gate message', def());
  await call(page, 'put', `/api/workflows/${id}/tests`, { cases: equals('nope') });
  await open(page, id);
  await saved(page).catch(() => undefined);
  await expect(page.getByRole('button', { name: 'Publish' })).toHaveAttribute('title', /Runs 1 test first/);
  await page.getByRole('button', { name: 'Publish' }).click();
  const gate = page.getByText('Not published: a test failed');
  await expect(gate).toBeVisible();
  await expect(page.getByText(/"sets a": state "a" is "1", expected "nope"/).first()).toBeVisible();
  expect((await call(page, 'get', `/api/workflows/${id}`)).workflow.publishedVersionId).toBeNull();
  await page.getByRole('button', { name: 'Publish anyway' }).click();
  await expect(page.getByText(/^Published, version 1/)).toBeVisible();
});
