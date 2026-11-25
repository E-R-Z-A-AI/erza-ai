import { expect, test } from '@playwright/test';
import { call, inspector, node, openSteps, palette } from './workflow-support.ts';

test('the palette offers Answer from knowledge under AI and the reply steps under Human', async ({ page }) => {
  await page.goto('/#/workflows');
  await page.getByRole('button', { name: 'Start from a template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start from a template' });
  await dialog.getByRole('button', { name: 'Use the Chatbot over your documents template' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Chatbot over your documents' })).toBeVisible();
  for (const id of ['start', 'find', 'talk']) await expect(node(page, id)).toBeVisible();

  await openSteps(page);
  const steps = palette(page);
  await expect(steps.getByRole('button', { name: 'Answer from knowledge', exact: true })).toBeVisible();
  await expect(steps.getByRole('button', { name: 'Reply and wait', exact: true })).toBeVisible();
  await expect(steps.getByRole('button', { name: 'Reply', exact: true })).toBeVisible();

  await node(page, 'find').getByRole('button').first().click();
  await expect(inspector(page).getByText('Where the answer is looked up.')).toBeVisible();
  await expect(inspector(page).getByLabel('Model', { exact: true })).toBeVisible();
  await expect(inspector(page).getByRole('radio', { name: /Fields/ })).toBeVisible();
});

test('a reply step in a workflow that does not start from chat is refused with the reason', async ({ page }) => {
  const made = await call(page, 'post', '/api/workflows', { name: 'Reply without chat' });
  const def = {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { chat: { schema: { type: 'array' }, reducer: 'last' } }, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'say', type: 'chat.reply', config: { message: 'Hi', history: 'chat' } }, { id: 'end', type: 'flow.end', config: {} }],
    edges: [{ from: 'start', fromPort: 'next', to: 'say', toPort: 'in' }, { from: 'say', fromPort: 'next', to: 'end', toPort: 'in' }],
  };
  const saved = await call(page, 'put', `/api/workflows/${made.workflow.id}/draft`, { revision: made.draft.revision, definition: def, layout: { nodes: {} } });
  expect(saved.issues.map((i: { message: string }) => i.message).join(' ')).toMatch(/must start from a chat message or a signed webhook/);
});

test('a person chats with a workflow from Ask ERZA, answers in place and sees the sources', async ({ page }) => {
  await page.route('**/api/workflow-chats', (route) => route.fulfill({ json: { workflows: [{ id: 'wf-1', name: 'Docs bot' }] } }));
  const sent: Record<string, unknown>[] = [];
  const cite = { sourceId: 'documents', project: 'handbook', path: 'refunds.md', title: 'refunds.md', snippet: 'Refunds are possible for 30 days after purchase.', score: 1 };
  await page.route('**/api/assistant/route', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(body);
    const first = sent.length === 1;
    const text = first ? 'Refunds are possible for 30 days [1].' : 'I could not find that in the knowledge I was given.';
    await route.fulfill({ json: { decision: { route: 'answer', confidence: 1, reason: 'You chose to send this to a workflow.' }, answer: { text, sources: first ? ['refunds.md'] : [] }, workflow: { runId: 'run-1', status: 'waiting', inbox: false, awaiting: true, ...(first ? { citations: [cite] } : {}) } } });
  });

  await page.goto('/#/home');
  await page.getByLabel('Send to a workflow').selectOption({ label: 'Docs bot' });
  const box = page.getByLabel('Ask ERZA');
  await box.fill('What is the refund window?');
  await box.press('Enter');
  await expect(page.getByText('Refunds are possible for 30 days [1].')).toBeVisible();
  await expect(page.locator('[data-citation]')).toContainText('refunds.md');
  await expect(page.locator('[data-citation]')).toContainText('Refunds are possible for 30 days after purchase.');
  expect(sent[0]).toMatchObject({ workflowId: 'wf-1' });
  expect(sent[0]).not.toHaveProperty('conversationId');

  await expect(page.getByText('The workflow is waiting for your reply')).toBeVisible();
  await box.fill('And shipping?');
  await box.press('Enter');
  await expect(page.getByText('I could not find that in the knowledge I was given.')).toBeVisible();
  expect(sent[1]).toMatchObject({ workflowId: 'wf-1', conversationId: 'run-1' });

  await page.getByRole('button', { name: 'Start over' }).click();
  await box.fill('A new question');
  await box.press('Enter');
  await expect.poll(() => sent.length).toBe(3);
  expect(sent[2]).not.toHaveProperty('conversationId');
});
