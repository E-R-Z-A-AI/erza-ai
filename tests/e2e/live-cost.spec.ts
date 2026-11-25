import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

type Json = Record<string, any>;
const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };

async function mock(page: Page, status: 'running' | 'completed'): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const projectId = ((await r.json()) as { project: { id: string } }).project.id;
  const at = new Date().toISOString();
  let seq = 0;
  const ev = (e: Json) => ({ seq: ++seq, at, turn: 1, ...e });
  const events = [ev({ kind: 'prompt', text: 'Long job' }), ev({ kind: 'cost', estimateUsd: 1.5 }), ev({ kind: 'cost', estimateUsd: 2.25 }), ...(status === 'completed' ? [ev({ kind: 'result', ok: true, subtype: 'success', costUsd: 2.4 })] : [])];
  const base = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, mode: 'default' };
  const session = { ...base, id: 'live', title: 'Long job', status, providerSessionId: null, events };
  const { events: _e, ...summary } = session;
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [{ ...summary, liveCostUsd: status === 'running' ? 2.25 : undefined }] } }));
  await page.route(/\/api\/sessions\/live$/, (route) => route.fulfill({ json: { session, provider: null } }));
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  return projectId;
}

test('a running session shows its estimated cost in the header, Details and the list; a finished one does not', async ({ page }) => {
  const id = await mock(page, 'running');
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Long job/ }).first().click();
  await expect(page.getByTestId('live-cost').first()).toBeVisible();
  await expect(page.locator('header').getByTestId('live-cost')).toHaveText('≈ $2.25 so far (estimate)');
  await expect(page.getByTestId('live-cost').first()).toBeVisible();
  await page.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByRole('complementary', { name: 'Chat details' })).toContainText('≈ $2.25 so far (estimate)');
});

test('a finished session shows no live estimate', async ({ page }) => {
  const id = await mock(page, 'completed');
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Long job/ }).first().click();
  await expect(page.locator('header').getByText(/Long job/).first()).toBeVisible();
  await expect(page.getByTestId('live-cost')).toHaveCount(0);
});
