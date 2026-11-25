import { expect, test } from '@playwright/test';
import { call, chain, inspector, node, open, saved, seed, set } from './workflow-support.ts';

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

test.describe('step expects', () => {
  test.describe.configure({ timeout: 120_000 });

  test('the Expects field saves files, the changed-only choice and saved answers', async ({ page }) => {
    const id = await seed(page, 'Expects field', chain([set('one', 'a', '"1"')]));
    await open(page, id, 'one');
    const files = inspector(page).locator('[data-field="expects-files"]');
    await files.fill('docs/ai/PRD.md\nout/*.md');
    await files.blur();
    await inspector(page).locator('[data-field="expects-fresh"]').check();
    await inspector(page).locator('[data-field="expects-state"]').fill('a');
    await inspector(page).locator('[data-field="expects-state"]').blur();
    await saved(page);
    const def = (await call(page, 'get', `/api/workflows/${id}`)).draft.definition;
    expect(def.nodes.find((n: { id: string }) => n.id === 'one').expects).toEqual({ files: ['docs/ai/PRD.md', 'out/*.md'], fresh: true, state: ['a'] });

    await files.fill('../secret.md');
    await files.blur();
    await expect(inspector(page).getByText(/without ".."/)).toBeVisible();
  });

  test('the run shows passed for a met expectation and missing for one that failed the step', async ({ page }) => {
    const def = chain([set('first', 'greeting', '"hello"'), set('second', 'again', '""')]);
    def.nodes[1].expects = { state: ['greeting'] };
    def.nodes[2].expects = { state: ['again'] };
    const id = await seed(page, 'Expects run', def, true);
    await open(page, id);
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await page.getByRole('button', { name: 'Run the test' }).click();
    await expect(page.locator('[data-run-status="failed"]')).toBeVisible();
    await node(page, 'first').getByRole('button', { name: /^first/ }).click();
    await expect(inspector(page).locator('[data-expect="passed"]')).toContainText('state greeting: passed');
    await node(page, 'second').getByRole('button', { name: /^second/ }).click();
    await expect(inspector(page).locator('[data-expect="missing"]')).toContainText('state again: missing');
    await expect(inspector(page)).toContainText('The step finished but state "again" was not set.');
  });
});
