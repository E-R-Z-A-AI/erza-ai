import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { loopProject } from './loop-support.ts';
import { unregisterUnder } from './project.ts';

test('a loop that starts from the project chat is marked Start and the answer opens its run', async ({ page, request }) => {
  const { id, dir } = await loopProject(page, 'chat');
  const sent: Record<string, unknown>[] = [];
  await page.route(`**/api/workflow-chats?project=${id}`, (r) => r.fulfill({ json: { workflows: [{ id: 'wf-loop', name: 'Project review loop', starts: true }] } }));
  await page.route('**/api/assistant/route', async (r) => {
    sent.push(r.request().postDataJSON() as Record<string, unknown>);
    await r.fulfill({ json: { decision: { route: 'answer', confidence: 1, reason: 'You chose to send this to a workflow.' }, answer: { text: 'Started the Project review loop.', sources: [] }, workflow: { runId: 'run-1', status: 'running', inbox: false, awaiting: false } } });
  });

  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('region', { name: 'New chat' }).getByRole('button', { name: 'Options' }).click();
  await page.getByLabel('Send to a workflow').selectOption({ label: 'Start: Project review loop' });
  await page.keyboard.press('Escape');
  const box = page.getByRole('region', { name: 'New chat' }).getByRole('textbox');
  await box.fill('Review every spec');
  await box.press('Enter');
  await expect(page.getByText('Started the Project review loop.')).toBeVisible();
  expect(sent[0]).toMatchObject({ workflowId: 'wf-loop' });

  fs.rmSync(dir, { recursive: true, force: true });
  await unregisterUnder(request, dir);
});
