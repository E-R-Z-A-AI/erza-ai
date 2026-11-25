import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';
import { listedProjects } from './project.ts';

// The personal space in the browser against the real bridge, with the scripted ACP stand-in as the agent so no model
// runs. The stand-in calls no MCP tool, so the hand-off is proposed through the same bridge route ERZA's tool server
// calls; the MCP side is covered in tests/integration/personal-space.test.ts.
const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');

async function call(page: Page, method: 'GET' | 'POST', url: string, data?: unknown): Promise<Record<string, any>> {
  const r = await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) });
  return (await r.json()) as Record<string, any>;
}

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

test('Personal: a conversation above the projects, then work handed to a project once the person starts it', async ({ page }) => {
  const garden = (await call(page, 'POST', '/api/projects', { name: 'Garden plan حديقة', description: 'Plant the spring beds.' })).project as { id: string; name: string };
  const profileId = (await call(page, 'POST', '/api/agents/profiles', { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] })).definition.id as string;
  await page.addInitScript((agent) => sessionStorage.setItem('acc-draft:chat-agent', agent), JSON.stringify({ provider: 'acp', mode: 'default', profileId }));

  await page.goto('/#/home');
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Personal', exact: true })).toHaveCount(0);
  await page.goto('/#/projects');
  await page.getByRole('button', { name: 'Open Personal', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Personal');
  // Not one more project: the picker of projects never lists it.
  const listed = await listedProjects(page);
  expect(listed.filter((name) => name === garden.name)).toHaveLength(1);
  expect(listed.filter((name) => /^Personal/.test(name))).toEqual([]);

  const chat = page.getByRole('region', { name: 'New chat' });
  const ideas = chat.getByRole('list', { name: 'Ways to start' });
  for (const label of ['What did I work on this week, across everything?', 'What is waiting for me?', 'Tell ERZA about yourself', 'Plan my week from what is still open']) {
    await expect(ideas.getByRole('button', { name: label })).toBeVisible();
  }
  // Its own files only: nothing here leads into a project's screens.
  await chat.getByRole('button', { name: 'Attach files' }).click();
  const attach = page.getByRole('dialog', { name: 'Attach files' });
  await expect(attach).toBeVisible();
  await expect(attach.getByRole('button', { name: 'Browse in Knowledge' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await ideas.getByRole('button', { name: 'What is waiting for me?' }).click();
  const box = chat.getByPlaceholder('Describe a task or ask a question');
  await expect(box).toHaveValue(/What is waiting for me across all my projects\?/);
  await box.fill('What is waiting for me? ما الذي ينتظرني؟');
  await chat.getByRole('button', { name: 'Send' }).click();

  const session = page.getByRole('region', { name: 'Chat', exact: true });
  await expect(session).toContainText('Hello from ACP in Personal', { timeout: 60_000 });
  const personalId = (await call(page, 'GET', '/api/projects')).personalId as string;
  expect(personalId).toBeTruthy();

  // What the personal conversation's tool records; the person reads it, edits it and starts it.
  await call(page, 'POST', `/api/projects/${personalId}/tools/personal/handoff`, { project: 'Garden plan حديقة', title: 'Order the seeds', request: 'List the seeds to order for the spring beds.' });
  const waiting = page.getByRole('region', { name: 'Waiting for you to start' });
  await expect(waiting).toContainText('Order the seeds', { timeout: 15_000 });
  await expect(waiting).toContainText('Not started');
  expect((await call(page, 'GET', `/api/sessions?projectId=${garden.id}`)).sessions).toEqual([]);

  await waiting.getByRole('button', { name: /Order the seeds/ }).click();
  const request = waiting.getByLabel('What it will send, as your first message there');
  await expect(request).toHaveValue('List the seeds to order for the spring beds.');
  await request.fill('List the seeds to order for the spring beds, with quantities. اذكر الكميات.');
  await waiting.getByRole('button', { name: /^Start in Garden plan/ }).click();
  await expect(waiting.getByRole('status')).toContainText('Started in Garden plan حديقة');
  const started = (await call(page, 'GET', `/api/sessions?projectId=${garden.id}`)).sessions as { id: string; title: string }[];
  expect(started.map((s) => s.title)).toEqual(['Order the seeds']);

  await waiting.getByRole('button', { name: 'Open it' }).click();
  await expect(page).toHaveURL(new RegExp(`#/sessions/${garden.id}`));
  await expect(page.getByRole('region', { name: 'Chat', exact: true })).toContainText('اذكر الكميات', { timeout: 60_000 });

  // A link to a personal conversation, as Home and Inbox give, lands on Personal.
  await page.goto(`/#/sessions/${personalId}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Personal');
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  }
});
