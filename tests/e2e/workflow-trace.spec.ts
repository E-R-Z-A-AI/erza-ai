import { expect, test } from '@playwright/test';
import { call, chain, open, seed, set } from './workflow-support.ts';

test('the run trace lists each step with its time and totals, and a step opens its details', async ({ page }) => {
  const id = await seed(page, 'Trace', chain([set('one', 'a', '"1"'), set('two', 'b', '"2"')]), true);
  await open(page, id);
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Trace' }).click();
  await expect(page.getByTestId('trace-total')).toContainText('tokens not recorded');
  const step = page.locator('[data-trace-step="one"]');
  await expect(step).toBeVisible();
  await expect(page.locator('[data-trace-step="two"]')).toBeVisible();
  await step.click();
  await expect(step).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText(/Tokens not recorded for this step/)).toBeVisible();
  const runs = (await call(page, 'get', `/api/workflows/${id}/runs`)).runs as { id: string }[];
  const trace = (await call(page, 'get', `/api/workflow-runs/${runs[0].id}/trace`)).trace;
  expect(trace.steps.map((s: { nodeId: string }) => s.nodeId)).toEqual(expect.arrayContaining(['one', 'two']));
});
