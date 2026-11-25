import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const call = async (page: Page, method: string, url: string, data?: unknown) =>
  (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;

let profile = '';
const made: string[] = [];

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  const created = await call(page, 'POST', '/api/agents/profiles', { label: 'Persona spec agent', runtime: 'acp', command: process.execPath, args: ['x.mjs'], description: '', envNames: [] });
  profile = created.definition.id as string;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  for (const id of made) await call(page, 'DELETE', `/api/personas/${id}`);
  await call(page, 'DELETE', `/api/agents/profiles/${profile}`);
  await page.close();
});

async function newPersona(page: Page, role: string, name: string) {
  await page.goto('/#/personas');
  const fresh = page.getByRole('button', { name: 'New persona' });
  if (await fresh.isVisible()) await fresh.click();
  await page.getByRole('button', { name: new RegExp(`^${role}`) }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill(name);
  await page.getByRole('button', { name: 'Agent' }).click();
  await page.getByRole('option', { name: 'Persona spec agent' }).click();
  await page.getByRole('button', { name: 'Save persona' }).click();
  await expect(page.getByText('Persona created').first()).toBeVisible();
  await expect(page.getByRole('article', { name })).toBeVisible();
}

test('a persona is made from a visible role template and its card shows the job', async ({ page }) => {
  await newPersona(page, 'Builder', 'Spec Maker');
  await newPersona(page, 'Builder', 'Spec Checker');
  const list = (await call(page, 'GET', '/api/personas')).personas as { id: string; name: string }[];
  made.push(...list.filter((p) => p.name.startsWith('Spec ')).map((p) => p.id));
  const card = page.getByRole('article', { name: 'Spec Maker' });
  await expect(card.getByText('You build the change you are asked for')).toBeVisible();
  await expect(card.getByText('Runs on Persona spec agent')).toBeVisible();
  await expect(card.getByText('No limits')).toBeVisible();
});

test('the Use it menu offers every place a persona works', async ({ page }) => {
  await page.goto('/#/personas');
  await page.getByRole('article', { name: 'Spec Maker' }).getByRole('button', { name: 'Use it' }).click();
  const menu = page.getByRole('dialog', { name: 'Use Spec Maker' });
  for (const entry of ['Start a chat', 'Put it on a Board card', 'Use it in a workflow', 'Schedule it']) await expect(menu.getByRole('button', { name: new RegExp(entry) })).toBeVisible();
});

test('an old agents link opens Models, whose Agents section groups what you added by where it runs, folded, each with a checked status', async ({ page }) => {
  await page.goto('/#/agents');
  await expect(page).toHaveURL(/#\/models/);
  await expect(page.getByRole('heading', { name: 'Agents', exact: true })).toBeVisible();
  const yours = page.getByRole('region', { name: 'Added by you' });
  await expect(yours.locator('summary', { hasText: /Agent programs|On this computer|Online models/ }).first()).toBeVisible();
  await expect(yours.locator('summary').first()).toContainText(/Ready|Needs attention|Not checked yet|In use/);
  await expect(page.getByRole('heading', { name: 'Built in' })).toBeVisible();
});
