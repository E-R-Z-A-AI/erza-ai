import { expect, test, type Page } from '@playwright/test';
import { addStep, call, chain, inspector, node, open, saved, seed, set } from './workflow-support.ts';

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const configOf = async (page: Page, id: string, step: string) => (await call(page, 'get', `/api/workflows/${id}`)).draft.definition.nodes.find((n: { id: string }) => n.id === step).config;
const tab = (page: Page, name: RegExp | string) => inspector(page).getByRole('tab', { name });

test.describe('AI agent: answer, reading, unsure', () => {
  test.describe.configure({ timeout: 240_000 });
  test('a new agent answers in text; Fields with a preset and the unsure exit are saved and shown on the canvas', async ({ page }) => {
    const id = await seed(page, 'Agent output', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await addStep(page, 'AI agent');
    const agent = node(page, 'agent');
    await saved(page);
    const fresh = await configOf(page, id, 'agent');
    expect(fresh.format).toBeUndefined();
    expect(fresh.unsure).toBeUndefined();
    await expect(agent.locator('[data-port-label="unsure"]')).toHaveCount(0);

    await tab(page, 'Prompt').click();
    await expect(inspector(page).locator('[data-format="text"]')).toBeChecked();
    await inspector(page).locator('[data-format="structured"]').check();
    await inspector(page).locator('[data-preset="verdict"]').click();
    await expect(inspector(page).locator('[data-field-row="decision"]')).toBeVisible();
    await expect(inspector(page).locator('[data-field-row="reason"]')).toBeVisible();
    await inspector(page).locator('[data-add-field]').click();
    await expect(inspector(page).locator('[data-field-row="field"]')).toBeVisible();
    await inspector(page).getByRole('button', { name: 'Remove field field' }).click();
    await saved(page);
    const typed = await configOf(page, id, 'agent');
    expect(typed.format).toMatchObject({ kind: 'structured', schema: { type: 'object', required: ['decision', 'reason'], properties: { decision: { enum: ['approve', 'reject'] } } } });

    await inspector(page).locator('[data-unsure]').check();
    await expect(agent.locator('[data-port-label="unsure"]')).toBeVisible();
    await expect(inspector(page).getByLabel('Keep the reason as')).toHaveValue('answer_unsure');
    await saved(page);
    expect(await configOf(page, id, 'agent')).toMatchObject({ unsure: true, reason: 'answer_unsure' });

    await inspector(page).locator('[data-format="text"]').check();
    await saved(page);
    expect((await configOf(page, id, 'agent')).format).toBeUndefined();
  });

  test('a knowledge source brings search and read-a-whole-document, and read can be turned off', async ({ page }) => {
    const id = await seed(page, 'Agent read', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await addStep(page, 'AI agent');
    await tab(page, 'Knowledge').click();
    await expect(inspector(page).locator('[data-knowledge-tools]')).toHaveCount(0);
    await inspector(page).getByLabel('Add a knowledge source').selectOption('project');
    const read = inspector(page).locator('[data-knowledge-tool="read_document"]');
    await expect(inspector(page).locator('[data-knowledge-tool="search"]')).toBeVisible();
    await expect(read.getByRole('checkbox')).toBeChecked();
    await read.getByRole('checkbox').uncheck();
    await saved(page);
    expect((await configOf(page, id, 'agent')).readDocuments).toBe(false);
    await read.getByRole('checkbox').check();
    await saved(page);
    expect((await configOf(page, id, 'agent')).readDocuments).toBeUndefined();
  });
});
