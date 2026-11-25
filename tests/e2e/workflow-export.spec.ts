import { expect, test } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { call, chain, open, seed, set } from './workflow-support.ts';

const talk: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', required: ['message'], properties: { message: { type: 'string' } } }, outputs: { type: 'object', properties: {} },
  state: { reply: { schema: { type: 'string' }, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.chat', config: { reply: 'reply' } }, set('say', 'reply', '"hello"'), { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: 'say', toPort: 'in' }, { from: 'say', fromPort: 'next', to: 'end', toPort: 'in' }],
};

test('AC-27: the export dialog names the deployment, the hosts and the key, and a chat workflow asks for its documents, the public-pack confirmation and the model run before anything is written', async ({ page }) => {
  const plain = await seed(page, 'Export dialog plain', chain([set('a', 'k', '"x"')]), true);
  await open(page, plain);
  await page.getByRole('button', { name: 'Export' }).click();
  const dialog = page.getByRole('dialog', { name: /Export/ });
  await expect(dialog.getByLabel('Deployment name')).toHaveValue('default');
  await expect(dialog.locator('[data-export-summary]')).toContainText('Release 1 for default');
  await expect(dialog.locator('[data-chat-delivery]')).toHaveCount(0);
  await dialog.getByLabel('Deployment name').fill('acme-support');
  await expect(dialog.locator('[data-export-summary]')).toContainText('Release 1 for acme-support');
  await expect(dialog.locator('[data-export-summary]')).toContainText(/signing key is made on the first export|Signed by key/);
  await dialog.getByRole('button', { name: 'Export to folder' }).click();
  await expect(dialog.getByText('Exported to a folder')).toBeVisible();
  await expect(dialog.locator('[data-public-key]')).not.toBeEmpty();
  await expect(dialog.getByText(/RUNNER_TRUSTED_KEYS/)).toBeVisible();
  await dialog.getByLabel('Deployment name').fill('acme-support');
  await expect(dialog.locator('[data-export-summary]')).toContainText(/Release 2 for acme-support/);
  await expect(dialog.locator('[data-export-summary]')).toContainText(/Signed by key [0-9a-f]{16}/);

  const bot = await seed(page, 'Export dialog bot', talk, true);
  await open(page, bot);
  await page.getByRole('button', { name: 'Export' }).click();
  const chat = page.getByRole('dialog', { name: /Export/ }).locator('[data-chat-delivery]');
  await expect(chat).toBeVisible();
  await expect(chat.getByText('Anything in these documents can be read out to anyone who can reach the chat.')).toBeVisible();
  await expect(chat.getByText(/Tell visitors they are talking to an AI system/)).toBeVisible();
  await expect(chat.getByText(/Run the answer and refusal cases now/)).toBeVisible();
  await expect(chat.getByText(/at least 10 eval cases/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export to folder' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download zip' })).toBeDisabled();
  await chat.getByLabel(/Tell visitors they are talking to an AI system/).uncheck();
  await expect(chat.getByText('The AI disclosure line is off')).toBeVisible();
});
