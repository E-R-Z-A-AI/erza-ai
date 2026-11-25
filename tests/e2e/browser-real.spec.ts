import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// Against the real server and a real browser: run with ACC_BROWSER_ENABLED=1 (and ACC_BROWSER_CHANNEL=msedge on Windows).
test.skip(process.env.ACC_BROWSER_ENABLED !== '1', 'the agent browser is turned off for this run');

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };

async function conversation(page: Page): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const projectId = ((await r.json()) as { project: { id: string } }).project.id;
  const at = new Date().toISOString();
  const session = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, mode: 'default', id: 'live', title: 'Look something up', status: 'running', providerSessionId: null, events: [{ seq: 1, at, turn: 1, kind: 'prompt', text: 'Look something up' }] };
  const { events: _e, ...summary } = session;
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [summary] } }));
  await page.route(/\/api\/sessions\/live$/, (route) => route.fulfill({ json: { session, provider: null } }));
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  return projectId;
}

test('a real browser opens from the panel, streams a picture, is taken over, takes a click, is given back and closes', async ({ page }) => {
  const projectId = await conversation(page);
  await page.goto(`/#/sessions/${projectId}/live`);
  await page.getByRole('button', { name: /^Browser/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Agent browser' });
  await dialog.getByRole('button', { name: 'Open a browser' }).click();
  await expect(dialog.getByRole('list', { name: 'Browsers in this project' })).toContainText('Started by you', { timeout: 60_000 });
  await expect(dialog.getByText('No picture of the page yet.')).toHaveCount(0, { timeout: 30_000 });

  // A browser the person opens starts in their hands; take it back from the agent if it is not.
  await dialog.getByRole('button', { name: 'Pause the agent' }).or(dialog.getByRole('button', { name: 'Give back to the agent' })).first().waitFor();
  if (await dialog.getByRole('button', { name: 'Take over' }).isVisible()) await dialog.getByRole('button', { name: 'Take over' }).click();
  await expect(dialog.getByTestId('browser-controller')).toHaveText('You have the browser. The agent waits until you give it back.');
  const input = page.waitForResponse((r) => r.url().endsWith('/input') && r.request().method() === 'POST');
  await dialog.locator('canvas').click({ position: { x: 20, y: 20 } });
  expect((await input).status()).toBe(204);

  await dialog.getByRole('button', { name: 'Give back to the agent' }).click();
  const back = page.getByRole('dialog', { name: 'Give the browser back' });
  await back.or(dialog.getByText('The agent is using the browser.')).first().waitFor();
  if (await back.isVisible()) await back.getByRole('button', { name: 'Give back', exact: true }).click();
  await expect(dialog.getByTestId('browser-controller')).toHaveText('The agent is using the browser.');

  const closed = page.waitForResponse((r) => r.request().method() === 'DELETE' && /\/api\/browser\/sessions\//.test(r.url()));
  await dialog.getByRole('button', { name: /^Close the browser on/ }).click();
  expect((await closed).status()).toBe(204);
  await expect(dialog.getByText('This browser is closed.')).toBeVisible({ timeout: 30_000 });
});
