import { expect, test, type Page } from '@playwright/test';
import type { InboxResponse } from '../../contracts/inbox.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { call, seed, sideways, text } from './workflow-support.ts';

const link = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });
const asking = (message: string): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { note: { schema: text, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ask', type: 'human.approval', config: { message, output: 'note' } }, { id: 'end', type: 'flow.end', config: {} }],
  edges: [link('start', 'ask'), link('ask', 'end', 'approved'), link('ask', 'end', 'rejected')],
});

async function waiting(page: Page, name: string, message: string): Promise<string> {
  const id = await seed(page, name, asking(message), true);
  const { runId } = await call(page, 'post', `/api/workflows/${id}/runs`, { input: {} });
  await expect.poll(async () => (await call(page, 'get', `/api/workflow-runs/${runId}`)).run.status).toBe('waiting');
  return runId;
}
const status = async (page: Page, runId: string) => (await call(page, 'get', `/api/workflow-runs/${runId}`)).run as { status: string; values: Record<string, unknown> };

test('an approval card says what happens, takes a note, answers once and reports the outcome', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const runId = await waiting(page, 'Weekly note', 'Send the weekly note to the team?');

  await page.goto('/#/inbox');
  const card = page.getByRole('article', { name: 'Send the weekly note to the team?' });
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText('Weekly note');
  await expect(card).toContainText('If you approve');
  await expect(card).toContainText('If you reject');
  await expect(card).toContainText('The workflow stops at this step until you decide.');
  await expect(card.getByText('Acts outside ERZA')).toHaveCount(0);

  await card.getByLabel('Note (optional)').fill('looks fine');
  await card.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(card.getByRole('status')).toContainText('Approved. The workflow continues');
  await expect(card.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  await expect.poll(async () => (await status(page, runId)).status).toBe('finished');
  expect((await status(page, runId)).values.note).toBe('looks fine');
  expect(errors).toEqual([]);
});

test('Reject works from Home, and a second answer is refused', async ({ page }) => {
  const runId = await waiting(page, 'Reject me', 'Publish the draft?');
  await page.goto('/#/home');
  const card = page.getByRole('article', { name: 'Publish the draft?' });
  await expect(card).toBeVisible({ timeout: 60_000 });
  const { approvals } = await call(page, 'get', `/api/workflow-runs/${runId}/approvals`);
  await card.getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(card.getByRole('status')).toContainText('Rejected');
  await expect.poll(async () => (await status(page, runId)).status).toBe('finished');
  const again = await page.request.post(`/api/workflow-runs/${runId}/interrupts/${approvals[0].interruptId}`, { headers: (await import('./token.ts')).signedIn(), data: { decision: 'approve' } });
  expect(again.status()).toBe(409);
});

test('a risky approval is marked plainly, and the card fits a phone', async ({ page }) => {
  const runId = await waiting(page, 'Risky one', 'Send the invoice?');
  await page.route('**/api/inbox', async (route) => {
    try {
      const body = (await (await route.fetch()).json()) as InboxResponse;
      for (const i of body.items) if (i.approval) i.approval = { ...i.approval, risk: 'Runs "Send an email" on Mail: it would send something to other people.', onApprove: 'Runs "Send an email" on Mail: it would send something to other people.', dueAt: Date.now() + 3_600_000 };
      await route.fulfill({ json: body });
    } catch { /* a request the page dropped while it was in flight */ }
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/inbox');
  const card = page.getByRole('article', { name: 'Send the invoice?' });
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card.getByText('Acts outside ERZA')).toBeVisible();
  await expect(card).toContainText('it would send something to other people');
  await expect(card).toContainText('Answer before');
  const box = await card.boundingBox();
  expect(box!.width).toBeLessThanOrEqual(390);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await card.getByRole('button', { name: 'Approve', exact: true }).focus();
  await expect(card.getByRole('button', { name: 'Approve', exact: true })).toBeFocused();
  await call(page, 'post', `/api/workflow-runs/${runId}/cancel`, {});
});
