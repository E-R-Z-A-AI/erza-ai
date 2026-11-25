import { expect, test } from '@playwright/test';
import { addStep, call, chain, inspector, node, open, palette, openSteps, saved, seed, set } from './workflow-support.ts';

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const configOf = async (page: import('@playwright/test').Page, id: string) => {
  const { draft } = await call(page, 'get', `/api/workflows/${id}`);
  return draft.definition.nodes.find((n: { id: string }) => n.id === 'ask_typed').config;
};

test.describe('Ask a typed question', () => {
  test('is listed under AI, and its form follows the kind of answer', async ({ page }) => {
    const id = await seed(page, 'Typed question', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await openSteps(page);
    await expect(palette(page).locator('button[data-step]').filter({ hasText: 'Ask a typed question' })).toBeVisible();
    await page.keyboard.press('Escape');
    await addStep(page, 'Ask a typed question');
    const form = inspector(page);
    await expect(node(page, 'ask_typed').locator('[data-port-label]')).toHaveText(['yes', 'no', 'unsure']);
    await expect(form.getByLabel('Choices', { exact: true })).toHaveCount(0);
    await expect(form.getByLabel('How sure it must be (0.5 to 1)')).toBeVisible();

    await form.getByLabel('Question', { exact: true }).fill('Is the customer asking for a refund?');
    await form.getByLabel('Question', { exact: true }).blur();
    await saved(page);
    await form.getByLabel('Kind of answer').selectOption('choice');
    await expect(form.getByLabel('How sure it must be (0.5 to 1)')).toBeVisible();
    await form.getByRole('button', { name: 'Add' }).click();
    await expect(form.getByLabel('Choices 1', { exact: true })).toBeVisible();
    await form.getByRole('button', { name: 'Add' }).click();
    await expect(form.getByLabel('Choices 2', { exact: true })).toBeVisible();
    await form.getByLabel('Choices 1', { exact: true }).fill('refund');
    await form.getByLabel('Choices 2', { exact: true }).fill('question');
    await form.getByLabel('How sure it must be (0.5 to 1)').fill('0.8');
    await expect(node(page, 'ask_typed').locator('[data-port-label]')).toHaveText(['refund', 'question', 'unsure']);
    await saved(page);
    expect(await configOf(page, id)).toMatchObject({ kind: 'choice', choices: ['refund', 'question'], threshold: 0.8, question: 'Is the customer asking for a refund?', output: 'verdict' });

    await form.getByLabel('Kind of answer').selectOption('score');
    await expect(form.getByLabel('Choices', { exact: true })).toHaveCount(0);
    await expect(form.locator('[id$="-levels"]')).toBeVisible();
    await expect(form.getByLabel('How sure it must be (0.5 to 1)')).toHaveCount(0);
    await expect(node(page, 'ask_typed').locator('[data-port-label]')).toHaveText(['']);
  });
});
