import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const call = async (page: Page, method: string, url: string, data?: unknown) =>
  (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;

let profile = '';
let personaId = '';

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  const created = await call(page, 'POST', '/api/agents/profiles', { label: 'Editor spec agent', runtime: 'acp', command: process.execPath, args: ['x.mjs'], description: '', envNames: [] });
  profile = created.definition.id as string;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  if (personaId) await call(page, 'DELETE', `/api/personas/${personaId}`);
  await call(page, 'DELETE', `/api/agents/profiles/${profile}`);
  await page.close();
});

test('the editor shows the five parts, keeps Arabic text in its own direction and saves a structured personality', async ({ page }) => {
  await page.goto('/#/personas');
  const fresh = page.getByRole('button', { name: 'New persona' });
  if (await fresh.isVisible()) await fresh.click();
  await page.getByRole('button', { name: /^Builder/ }).click();
  for (const part of ['Identity', 'Personality', 'Skills and tools', 'Knowledge and memory', 'Limits']) await expect(page.getByRole('region', { name: part })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Change files' })).not.toBeChecked();

  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('محرر Editor');
  await page.getByRole('button', { name: 'Agent' }).click();
  await page.getByRole('option', { name: 'Editor spec agent' }).click();
  await page.getByRole('button', { name: 'bold' }).click();
  await expect(page.getByRole('button', { name: 'bold' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('textbox', { name: 'Add to traits' }).fill('dry wit');
  await page.getByRole('textbox', { name: 'Add to traits' }).press('Enter');
  await page.getByRole('combobox', { name: 'Replies in' }).selectOption('ar');
  await expect(page.getByRole('textbox', { name: 'Instructions', exact: true })).toHaveAttribute('dir', 'auto');
  await page.getByRole('button', { name: 'Save persona' }).click();
  await expect(page.getByRole('article', { name: 'محرر Editor' })).toBeVisible();

  const list = (await call(page, 'GET', '/api/personas')).personas as { id: string; name: string; personality: { language: string; traits: { picks: string[]; other: string[] } } }[];
  const saved = list.find((p) => p.name === 'محرر Editor')!;
  personaId = saved.id;
  expect(saved.personality.language).toBe('ar');
  expect(saved.personality.traits).toEqual({ picks: ['pragmatic', 'bold', 'methodical'], other: ['dry wit'] });
});

test('try it says what it cannot test, and shows the reason when no chat model answers', async ({ page }) => {
  await page.goto('/#/personas');
  await page.getByRole('article', { name: 'محرر Editor' }).getByRole('button', { name: /^Edit/ }).click();
  await expect(page.getByText(/tests the personality only/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Say something to the draft' }).fill('hello');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'No reply' })).toBeVisible();
});

test('test prompts are added with a check, saved and listed again', async ({ page }) => {
  await page.goto('/#/personas');
  await page.getByRole('article', { name: 'محرر Editor' }).getByRole('button', { name: /^Edit/ }).click();
  await page.getByRole('button', { name: 'Add a test prompt' }).click();
  await page.getByRole('textbox', { name: 'Test title' }).fill('Greets');
  await page.getByRole('textbox', { name: 'Prompt to send' }).fill('hi');
  await page.getByRole('textbox', { name: 'Text to look for' }).fill('hello');
  await page.getByRole('button', { name: 'Save test prompts' }).click();
  await expect.poll(async () => ((await call(page, 'GET', `/api/personas/${personaId}/tests`)).prompts as unknown[]).length).toBe(1);
  await page.reload();
  await page.getByRole('article', { name: 'محرر Editor' }).getByRole('button', { name: /^Edit/ }).click();
  await expect(page.getByRole('textbox', { name: 'Test title' })).toHaveValue('Greets');
});

test('a persona that no longer passes the checks is shown with its reason and can be rebuilt', async ({ page }) => {
  await page.route('**/api/personas', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), flagged: [{ id: 'flagged-e2e', name: 'Old reviewer', reason: 'personality must be an object.' }] } });
  });
  await page.goto('/#/personas');
  const notice = page.getByRole('status').filter({ hasText: 'A persona needs attention' });
  await expect(notice).toContainText('Old reviewer');
  await expect(notice).toContainText('personality must be an object.');
  await notice.getByRole('button', { name: 'Rebuild' }).click();
  await expect(page.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue('Old reviewer');
});
