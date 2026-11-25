import { expect, test } from '@playwright/test';

test('a person can send a question to a chat workflow, and a run that waits points to the Inbox', async ({ page }) => {
  await page.route('**/api/workflow-chats', (route) => route.fulfill({ json: { workflows: [{ id: 'wf-1', name: 'Refund helper' }] } }));
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/assistant/route', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    sent.push(body);
    await route.fulfill({ json: { decision: { route: 'answer', confidence: 1, reason: 'You chose to send this to a workflow.' }, answer: { text: 'The workflow is paused for your approval. Open the Inbox to answer it.', sources: [] }, workflow: { runId: 'r1', status: 'waiting', inbox: true } } });
  });

  await page.goto('/#/home');
  await page.getByLabel('Send to a workflow').selectOption({ label: 'Refund helper' });
  const box = page.getByLabel('Ask ERZA');
  await box.fill('Refund order 12');
  await box.press('Enter');
  await expect(page.getByText('paused for your approval')).toBeVisible();
  expect(sent[0]).toMatchObject({ text: 'Refund order 12', workflowId: 'wf-1' });
  await page.getByRole('button', { name: 'Open the Inbox' }).click();
  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible();
});

test('with no chat workflow the selector is not shown and a question carries no workflow', async ({ page }) => {
  await page.route('**/api/workflow-chats', (route) => route.fulfill({ json: { workflows: [] } }));
  const sent: Record<string, unknown>[] = [];
  await page.route('**/api/assistant/route', async (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ json: { decision: { route: 'answer', confidence: 1, reason: 'a question' }, answer: { text: 'Fine.', sources: [] } } });
  });
  await page.goto('/#/home');
  await expect(page.getByLabel('Send to a workflow')).toHaveCount(0);
  const box = page.getByLabel('Ask ERZA');
  await box.fill('Hello');
  await box.press('Enter');
  await expect(page.getByText('Fine.')).toBeVisible();
  expect(sent[0]).not.toHaveProperty('workflowId');
});
