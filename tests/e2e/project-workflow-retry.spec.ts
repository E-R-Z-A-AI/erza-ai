import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import type { RunItem } from '../../contracts/workflows.ts';
import { loopProject } from './loop-support.ts';
import { unregisterUnder } from './project.ts';

test('AC-56: the items table shows Retry on a failed, blocked or cancelled item while the run is open, and the item runs again', async ({ page, request }) => {
  const { id, dir } = await loopProject(page, 'retry');
  const items: RunItem[] = [
    { index: 0, label: 'S-001 Login', status: 'done', runId: 'r1', costUsd: 0.12, error: null, cardId: null, attempts: 1 },
    { index: 1, label: 'S-002 Billing', status: 'failed', runId: 'r2', costUsd: null, error: 'The tests failed.', cardId: 'c2', attempts: 1 },
    { index: 2, label: 'S-003 Search', status: 'blocked', runId: 'r3', costUsd: null, error: 'Waited for your answer.', cardId: 'c3', attempts: 1 },
    { index: 3, label: 'S-004 Export', status: 'cancelled', runId: 'r4', costUsd: null, error: 'Cancelled.', cardId: null, attempts: 1 },
    { index: 4, label: 'S-005 Import', status: 'running', runId: 'r5', costUsd: null, error: null, cardId: null, attempts: 1 },
  ];
  const retried: { path: string; body: string | null }[] = [];
  await page.route(`**/api/projects/${id}/workflows`, (r) => r.fulfill({ json: { workflows: [{ id: 'wf-loop', name: 'Project build loop', chatStart: false, openRunId: 'run-1', role: 'items', partOf: null, steps: [], lastRun: null }] } }));
  await page.route('**/api/workflow-runs/run-1', (r) => r.fulfill({ json: { run: { id: 'run-1', workflowId: 'wf-loop', versionId: 'v1', status: 'waiting', failure: null, startedAt: new Date().toISOString(), finishedAt: null, input: {}, output: null, values: {} } } }));
  await page.route('**/api/workflows/wf-loop/versions/v1', (r) => r.fulfill({ json: { version: { definition: { nodes: [{ id: 'fan', type: 'flow.map', config: {} }] } } } }));
  await page.route('**/api/workflow-runs/run-1/items/*/retry**', (r) => {
    retried.push({ path: new URL(r.request().url()).pathname + new URL(r.request().url()).search, body: r.request().postData() });
    const i = items[1];
    items[1] = { ...i, status: 'running', runId: 'r2b', error: null, attempts: 2 };
    return r.fulfill({ json: { runId: 'r2b', attempts: 2 } });
  });
  await page.route('**/api/workflow-runs/run-1/items?**', (r) => r.fulfill({ json: { items, next: null } }));

  await page.goto(`/#/overview/${id}`);
  const table = page.getByRole('region', { name: 'Items' });
  await expect(table.getByRole('row')).toHaveCount(6);
  for (const label of ['S-002 Billing', 'S-003 Search', 'S-004 Export']) await expect(table.getByRole('button', { name: `Retry ${label}` })).toBeVisible();
  await expect(table.getByRole('button', { name: 'Retry S-001 Login' })).toHaveCount(0);
  await expect(table.getByRole('button', { name: 'Retry S-005 Import' })).toHaveCount(0);

  await table.getByRole('button', { name: 'Retry S-002 Billing' }).click();
  await expect(table.locator('[data-item="1"]')).toContainText('Running');
  await expect(table.getByRole('button', { name: 'Retry S-002 Billing' })).toHaveCount(0);
  expect(retried).toEqual([{ path: '/api/workflow-runs/run-1/items/1/retry?node=fan', body: null }]);

  fs.rmSync(dir, { recursive: true, force: true });
  await unregisterUnder(request, dir);
});
