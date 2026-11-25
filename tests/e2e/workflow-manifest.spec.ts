import { expect, test } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { call, open, seed } from './workflow-support.ts';

const quiet: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: {}, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'end', type: 'flow.end', config: {} }], edges: [{ from: 'start', fromPort: 'next', to: 'end', toPort: 'in' }],
};
const calling = (url: string): WorkflowDefinition => ({
  ...quiet, state: { page: { schema: {}, reducer: 'last' } },
  nodes: [quiet.nodes[0]!, { id: 'call', type: 'http.request', config: { method: 'GET', url, output: 'page' } }, quiet.nodes[1]!],
  edges: [{ from: 'start', fromPort: 'next', to: 'call', toPort: 'in' }, { from: 'call', fromPort: 'next', to: 'end', toPort: 'in' }],
});

test('a publish that reaches more asks first, in plain words, and goes live only after approval', async ({ page }) => {
  const id = await seed(page, 'Fetcher', quiet, true);
  const made = await call(page, 'get', `/api/workflows/${id}`);
  await call(page, 'put', `/api/workflows/${id}/draft`, { revision: made.draft.revision, definition: calling('https://a.example.com/page'), layout: { nodes: {} } });
  await open(page, id);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  const dialog = page.locator('[data-dialog="manifest-approval"]');
  await expect(dialog).toContainText('Calls these websites: a.example.com');
  await expect(dialog).toContainText('last approved version keeps running');
  expect((await call(page, 'get', `/api/workflows/${id}`)).workflow.publishedVersionId).toBe((await call(page, 'get', `/api/workflows/${id}/versions`)).versions[1].id);
  await page.getByRole('button', { name: 'Approve and make it live' }).click();
  await expect(page.getByText('Approved and live')).toBeVisible();
  await expect(page.locator('[data-badge="state"]')).toHaveText('Published, version 2');
});

test('a publish that reaches nothing new goes live without asking, and History shows what each version can reach', async ({ page }) => {
  const id = await seed(page, 'Quiet one', quiet);
  await open(page, id);
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText('Published version 1')).toBeVisible();
  await expect(page.locator('[data-dialog="manifest-approval"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'History' }).click();
  await page.getByRole('button', { name: 'What it can reach' }).click();
  await expect(page.getByText('Nothing beyond ERZA itself.')).toBeVisible();
});
