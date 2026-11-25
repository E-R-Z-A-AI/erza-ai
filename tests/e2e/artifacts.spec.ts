import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { unregisterUnder } from './project.ts';
import { signedIn } from './token.ts';

// The review round trip, in the browser against the real bridge: a session writes a file, the person comments on
// passages, the message reaches the conversation's message box, the session revises the file, and each comment says
// what became of its passage. The agent is the scripted ACP stand-in, so no model runs.
const folder = path.join(import.meta.dirname, '..', '..', '.acc-test', `artifacts-${process.env.ACC_E2E_RUN}`);
const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');
const file = (name: string) => path.join(folder, name);

const FIRST = '# Vendor plan\n\nVendor B is the best fit because it has the lowest fees for card payments.\n\nRefunds are paid within ten days of the request.\n\nSupport is open on weekdays.\n';
const SECOND = '# Vendor plan\n\nVendor B is the best fit because it has the cheapest card fees.\n\nRefunds are paid within ten days of the request.\n';

test.afterAll(async ({ request }) => {
  await unregisterUnder(request, folder);
  fs.rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

async function call(page: Page, method: 'GET' | 'POST', url: string, data?: unknown): Promise<Record<string, any>> {
  const r = await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) });
  return (await r.json()) as Record<string, any>;
}
const settled = (page: Page, id: string, turn: number) => expect.poll(async () => { const s = (await call(page, 'GET', `/api/sessions/${id}`)).session; return s.turn === turn ? s.status : 'running'; }, { timeout: 60_000 }).toBe('completed');

// Selects the words as a person would, inside the open file.
const select = (page: Page, words: string) => page.getByRole('article').evaluate((root, needle) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = n.textContent!.indexOf(needle);
    if (at < 0) continue;
    const range = document.createRange();
    range.setStart(n, at);
    range.setEnd(n, at + needle.length);
    const sel = getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
  }
  return false;
}, words);

test('comments on a session\'s file reach its conversation, and say what became of each passage', async ({ page }) => {
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file('.acp-scripts.json'), JSON.stringify({ 'Write the plan': { 'plan.md': FIRST }, 'Revise the plan': { 'plan.md': SECOND } }));
  const projectId = (await call(page, 'POST', '/api/projects', { path: folder })).project.id as string;
  const profileId = (await call(page, 'POST', '/api/agents/profiles', { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT] })).definition.id as string;
  const sessionId = (await call(page, 'POST', '/api/sessions', { projectId, profileId, prompt: 'Write the plan' })).session.id as string;
  await settled(page, sessionId, 1);

  await page.goto(`/#/artifacts/${projectId}`);
  const lately = page.getByRole('region', { name: /^Outputs of / });
  await expect(lately).toContainText('Turn 1');
  await lately.getByRole('button', { name: 'plan.md, New' }).click();
  const reader = page.getByRole('article', { name: 'File plan.md' });
  await expect(reader).toContainText('Vendor B is the best fit');

  expect(await select(page, 'lowest fees for card payments')).toBe(true);
  await page.keyboard.press('c');
  const draft = page.getByRole('form', { name: 'New comment' });
  await draft.getByLabel('Your comment').fill('Revise the plan: say where the fees come from.');
  await draft.getByRole('button', { name: 'Save comment' }).click();

  await reader.getByRole('tab', { name: 'Source' }).click();
  expect(await select(page, 'Support is open on weekdays.')).toBe(true);
  await page.keyboard.press('c');
  await draft.getByLabel('Your comment').fill('This line is not needed.');
  await draft.getByRole('button', { name: 'Save comment' }).click();
  const comments = reader.getByRole('region', { name: 'Comments' });
  await expect(comments.getByRole('listitem')).toHaveCount(2);

  await comments.getByRole('button', { name: /Send 2 comments to the agent/ }).click();
  const message = reader.getByLabel('The message');
  await expect(message).toContainText('<untrusted-content source="plan.md">');
  await expect(message).toContainText('⟦lowest fees for card payments⟧');
  await reader.getByRole('button', { name: 'Put it in the conversation' }).click();

  const box = page.locator('textarea').filter({ hasText: 'untrusted-content' });
  await expect(box).toHaveValue(/Revise the plan: say where the fees come from\./);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await settled(page, sessionId, 2);
  expect(fs.readFileSync(file('plan.md'), 'utf8')).toBe(SECOND);

  await page.goto(`/#/artifacts/${projectId}`);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByRole('button', { name: /^plan\.md, Changed/ }).first().click();
  const again = page.getByRole('region', { name: 'Comments' });
  await expect(again).toContainText('Changed since sent');
  await expect(again).toContainText('Removed since sent');
  await expect(again).not.toContainText('Passage not found');
});
