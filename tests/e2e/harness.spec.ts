import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickProject } from './project.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { records: string };
const SHOTS = path.join(import.meta.dirname, '..', '..', 'test-results', 'screens');

test.describe.configure({ mode: 'serial' });

async function unfold(page: Page, panel: Locator): Promise<void> {
  const details = panel.locator('details', { has: page.locator('summary', { hasText: 'Technical details' }) });
  if (!(await details.evaluate((e: HTMLDetailsElement) => e.open))) await details.locator('summary').click();
}

async function openRecords(page: Page, view: string): Promise<void> {
  await page.goto('/#/projects');
  const name = path.basename(fixtures().records);
  // count() does not wait: before the list loads it would register again, and that late reply opens the overview.
  const rail = page.getByRole('navigation', { name: 'Main' });
  await expect(rail.getByLabel('Project', { exact: true }).or(rail.getByText('No project yet')).or(page.getByText('No project added yet.'))).toBeVisible();
  if (await page.getByRole('option', { name }).count() === 0) {
    const add = page.getByRole('button', { name: 'Add a project', exact: true });
    if (await add.getAttribute('aria-expanded') !== 'true') await add.click();
    await page.getByLabel('Folder path').fill(fixtures().records);
    await page.getByRole('main').getByRole('button', { name: 'Add project' }).click();
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Project', exact: true })).toContainText(name);
  }
  await pickProject(page, name);
  await page.getByRole('button', { name: view, exact: true }).click();
}

test('the Harness workspace follows a spec to its task and decision, and prefills a session', async ({ page }) => {
  await openRecords(page, 'Harness');
  await expect(page.getByRole('heading', { name: 'Harness' })).toBeVisible();
  await expect(page.getByRole('tab', { name: /^Specs/ })).toHaveAttribute('aria-selected', 'true');

  await page.getByRole('button', { name: /Spec 01 Checkout tax/ }).click();
  const spec = page.getByRole('complementary', { name: 'Spec 01' });
  await expect(spec).toContainText('cart and receipt tax lines');
  await expect(spec.getByRole('heading', { name: '4. Data model' })).toBeVisible();
  await expect(spec.getByRole('cell', { name: 'from the active table' })).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'harness-spec-desktop.png'), fullPage: true });
  await unfold(page, spec);
  await expect(spec.getByRole('button', { name: '02 Refund rounding' })).toBeVisible();

  // Spec 02 depends on 01; its AC-1 is covered by a task that is not done, its AC-2 by none.
  await page.getByRole('button', { name: /Spec 02 Refund rounding/ }).click();
  const refunds = page.getByRole('complementary', { name: 'Spec 02' });
  await unfold(page, refunds);
  await expect(refunds.getByRole('button', { name: '01 Checkout tax' })).toBeVisible();
  await expect(refunds.getByRole('listitem', { name: 'Criterion AC-1' })).toContainText('S-001/T-006');
  await expect(refunds.getByRole('listitem', { name: 'Criterion AC-2' })).toContainText('No task covers it');
  await expect(refunds).toContainText('Built: not built');
  await expect(refunds).toContainText('from SPEC-INDEX.md');
  await expect(refunds).toContainText('1 with no task');
  await page.getByRole('button', { name: /Spec 01 Checkout tax/ }).click();

  await unfold(page, spec);
  await spec.getByRole('button', { name: 'Gift cards use the standard tax table' }).click();
  await expect(page.getByRole('tab', { name: /^Decisions/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('complementary', { name: 'Decision' })).toContainText('Settled');
  await expect(page.locator('time[datetime="2026-11-09"]').first()).toBeVisible();

  const decision = page.getByRole('complementary', { name: 'Decision' });
  await unfold(page, decision);
  await decision.getByRole('button', { name: /S-001\/T-005/ }).click();
  await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveAttribute('aria-selected', 'true');
  const task = page.getByRole('complementary', { name: 'Task S-001/T-005' });
  await expect(task.getByRole('region', { name: 'What it is for' })).toBeVisible();
  await expect(task.getByText('May write')).toBeHidden();
  await unfold(page, task);
  await expect(task).toContainText('.agents/specs/01-checkout-tax.md');
  await page.getByRole('button', { name: 'Continue in a chat' }).click();
  await expect(page.getByPlaceholder('Describe a task or ask a question')).toHaveValue(/^Continue task S-001\/T-005/);
});

test('a spec can be broken into kit tasks from its panel, prefilling a session that stops for review', async ({ page }) => {
  await openRecords(page, 'Harness');
  await page.getByRole('button', { name: /Spec 01 Checkout tax/ }).click();
  await page.getByRole('complementary', { name: 'Spec 01' }).getByRole('button', { name: 'Break into tasks' }).click();
  await expect(page.getByPlaceholder('Describe a task or ask a question')).toHaveValue(/^Break spec 01 \(\.agents\/specs\/01-checkout-tax\.md\) into kit tasks[\s\S]*stop for my review/);
});

test('handoffs, lessons and the old tasks address all land in the workspace', async ({ page }) => {
  await openRecords(page, 'Harness');
  await page.getByRole('tab', { name: /^Handoffs/ }).click();
  await expect(page.getByText('قرار التقريب: bankers أم half-up في src/api/refund/round.py')).toBeVisible();
  await expect(page.getByText('Waiting owner')).toBeVisible();

  await page.getByRole('tab', { name: /^Lessons/ }).click();
  await page.getByPlaceholder(/Search lessons/).fill('looked up by date');
  await expect(page.getByRole('button', { name: '01 — Tax tables' })).toBeVisible();
  await page.getByPlaceholder(/Search lessons/).fill('nothing like this');
  await expect(page.getByText('No lesson matches.')).toBeVisible();

  const id = /#\/harness\/([^/]+)/.exec(page.url())![1];
  await page.goto(`/#/tasks/${id}`);
  await expect(page).toHaveURL(new RegExp(`#/harness/${id}/tasks$`));
  await expect(page.getByRole('tab', { name: /^Tasks/ })).toHaveAttribute('aria-selected', 'true');
});

test('the Kit screen shows the kit in the project in plain words, its files, and the technical view only in Advanced', async ({ page }) => {
  await openRecords(page, 'Kit');
  await expect(page.getByRole('heading', { name: 'Kit', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What it does here' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('Gives every agent working here the same rules to read first.')).toBeVisible();
  await expect(page.getByText('Rules only')).toBeVisible();
  await expect(page.locator('main')).toContainText('May change only src/app/**', { timeout: 60_000 });
  await expect(page.getByRole('region', { name: 'Kit source' })).toHaveCount(0);

  await page.locator('summary', { hasText: '.codex' }).click();
  await page.getByRole('button', { name: /hooks\.json/ }).click();
  const file = page.getByRole('complementary', { name: 'File .codex/hooks.json' });
  await expect(file).toContainText("Turns the kit's guards on in Codex");
  await expect(file.getByRole('region', { name: 'File content' })).toContainText('PreToolUse');
  await page.screenshot({ path: path.join(SHOTS, 'kit-desktop.png'), fullPage: true });

  await page.getByRole('tab', { name: 'Advanced' }).click();
  await expect(page.getByRole('region', { name: 'Kit source' })).toContainText('Source version', { timeout: 60_000 });
  const plan = page.getByRole('region', { name: 'Update plan' });
  await expect(plan.getByText('Kept')).toBeVisible();
  await expect(plan.getByText('Unchanged')).toBeVisible();
  await expect(plan.getByText('Merged')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /hooks.json/ })).toContainText(/sha256 [0-9a-f]{12}/);
  await page.screenshot({ path: path.join(SHOTS, 'kit-advanced.png'), fullPage: true });
  await page.getByRole('tab', { name: 'Summary' }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'What it does here' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Kit source' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: path.join(SHOTS, 'kit-mobile.png'), fullPage: true });

  // The old global address lands on the Kit of the project last open.
  await page.goto('/#/kit');
  await expect(page.getByRole('heading', { name: 'What it does here' })).toBeVisible();
});

for (const [label, size] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`a long spec status stays left of the title (${label})`, async ({ page }) => {
    await openRecords(page, 'Harness');
    await page.setViewportSize(size);
    const row = page.getByRole('group', { name: /Spec 02 Refund rounding/ });
    const badge = row.getByTitle(/OD-12 open/);
    await expect(badge).toBeVisible();
    const [b, t] = await Promise.all([badge.boundingBox(), row.getByText('Refund rounding', { exact: true }).boundingBox()]);
    expect(b!.x + b!.width).toBeLessThanOrEqual(size.width);
    expect(b!.x + b!.width <= t!.x || b!.y + b!.height <= t!.y).toBe(true);
  });
}
