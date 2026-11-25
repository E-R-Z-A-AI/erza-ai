import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';
import { call } from './workflow-support.ts';

test.describe.configure({ mode: 'serial' });

const remove = (page: Page, url: string) => page.request.delete(url, { headers: signedIn() });
let profile = '';
const made: string[] = [];

const persona = async (page: Page, name: string) => {
  const p = await call(page, 'post', '/api/personas', { name, profileId: profile, instructions: `## Role\n${name} of the team.` });
  made.push(p.persona.id);
};
const openTemplate = async (page: Page) => {
  await page.goto('/#/workflows');
  await page.getByRole('button', { name: 'Start from a template' }).click();
  const dialog = page.getByRole('dialog', { name: 'Start from a template' });
  await dialog.getByRole('tab', { name: /Persona teams/ }).click();
  await dialog.getByRole('button', { name: 'Use the Doer and reviewer template' }).click();
  return page.getByRole('dialog', { name: 'Doer and reviewer' });
};

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  profile = (await call(page, 'post', '/api/agents/profiles', { label: 'Team spec agent', runtime: 'acp', command: process.execPath, args: ['x.mjs'], description: '', envNames: [] })).definition.id;
  await page.close();
});
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  for (const id of made) await remove(page, `/api/personas/${id}`);
  await remove(page, `/api/agents/profiles/${profile}`);
  await page.close();
});

test('with one persona the Doer and reviewer template links to the roles instead of making a draft', async ({ page }) => {
  const existing = (await call(page, 'get', '/api/personas')).personas as unknown[];
  test.skip(existing.length > 1, 'needs at most one persona on this server');
  if (existing.length === 0) await persona(page, 'Team Doer');
  const dialog = await openTemplate(page);
  await expect(dialog.getByText('Doer and reviewer needs 2 personas')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Make a persona from a role' })).toHaveAttribute('href', '#/personas');
});

test('the gallery lists Doer and reviewer under Persona teams, and using it with two personas opens a valid draft listed as a team', async ({ page }) => {
  const names = ((await call(page, 'get', '/api/personas')).personas as { name: string }[]).map((p) => p.name);
  for (const name of ['Team Doer', 'Team Reviewer']) if (!names.includes(name)) await persona(page, name);
  const dialog = await openTemplate(page);
  await dialog.getByRole('checkbox', { name: 'Add Team Doer to the team' }).click();
  await dialog.getByRole('checkbox', { name: 'Add Team Reviewer to the team' }).click();
  await dialog.getByRole('textbox', { name: 'Workflow name' }).fill('Spec doer and reviewer');
  await dialog.getByRole('button', { name: 'Make the workflow' }).click();
  await expect(page).toHaveURL(/#\/workflows\/[\w-]*\/[\w-]+$/, { timeout: 15_000 });
  const id = page.url().split('/').pop()!;
  const got = await call(page, 'get', `/api/workflows/${id}`);
  expect(got.issues.filter((i: { level: string }) => i.level === 'error')).toEqual([]);
  expect(got.draft.definition.settings.team).toBe('review-loop');

  await page.goto('/#/workflows');
  await page.getByRole('tab', { name: /Teams/ }).click();
  await expect(page.getByText('Spec doer and reviewer')).toBeVisible();
});

test('the Personas screen has no Teams section and points to workflows instead', async ({ page }) => {
  await page.goto('/#/personas');
  await expect(page.getByRole('button', { name: 'Use in a workflow' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Teams' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'New team' })).toHaveCount(0);
});

test('a persona step row in the trace shows the persona, what it was handed and from whom, its exit, and the personas it asked', async ({ page }) => {
  const { chain, open, seed, set } = await import('./workflow-support.ts');
  const reviewer = ((await call(page, 'get', '/api/personas')).personas as { id: string; name: string }[]).find((p) => p.name === 'Team Reviewer')!;
  const id = await seed(page, 'Trace rows', chain([set('one', 'a', '"1"'), set('two', 'b', '"2"')]), true);
  await page.route('**/api/workflow-runs/*/trace', async (route) => {
    const body = await (await route.fetch()).json();
    body.trace.steps = body.trace.steps.map((s: { nodeId: string }) => (s.nodeId === 'two' ? { ...s, sessionId: 'lead-1', personaId: reviewer.id, exit: 'approved', received: [{ key: 'a', from: ['one'], truncated: true }] } : s));
    await route.fulfill({ json: body });
  });
  await page.route('**/api/sessions/lead-1/team', (route) => route.fulfill({ json: {
    team: { maxParallel: 1, allowedProfiles: [], isolateChildren: false, budget: 3, allowDangerousChildren: false },
    tasks: [{ id: 'ask-1', sessionId: 's-ask', title: 'Ask Team Doer', profileId: 'p', provider: 'p', model: null, status: 'completed', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), pendingApprovals: 0, isolated: false, summary: null, failure: null, writes: [], doneWhen: null, doneWhenCheck: null, passed: true }],
  } }));
  await open(page, id);
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Trace' }).click();
  const row = page.locator('[data-trace-step="two"]');
  await expect(row).toContainText('Team Reviewer');
  await expect(row).toContainText('left by approved');
  await row.click();
  await expect(page.locator('[data-trace-received]')).toContainText('a from one (cut)');
  await expect(page.getByRole('button', { name: 'Ask Team Doer' })).toBeVisible();
});
