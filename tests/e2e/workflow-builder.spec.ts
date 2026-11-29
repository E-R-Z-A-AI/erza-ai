import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { SAMPLE } from '../support/workflow-sample.ts';
import { addStep, call, chain, inspector, node, open, openSteps, palette, saved, seed, set, sideways } from './workflow-support.ts';

// The workflow builder, in the browser, against the real bridge. Test runs use only steps that need no model or agent.
const SHOTS = path.join(import.meta.dirname, '..', '..', '.acc-test', 'shots');
test.describe.configure({ mode: 'serial' });
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

test('AC-1 and AC-8: the four-step task is built without typing JSON, then validated and published', async ({ page }) => {
  const profiles = await call(page, 'get', '/api/agents/profiles');
  const profileId = profiles.profiles[0].id;
  for (const name of ['Writer', 'Reviewer']) await call(page, 'post', '/api/personas', { name, instructions: `You are the ${name}.`, instructionsFile: null, profileId, denies: [], budgetUsdPerMonth: null, next: null });

  const desk = (await call(page, 'post', '/api/projects', { name: `Release desk ${Date.now()}` })).project as { id: string; name: string };
  await page.goto(`/#/workflows/${desk.id}`);
  await page.getByLabel('New workflow').fill('Release notes');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Release notes' })).toBeVisible();
  await expect(inspector(page).getByLabel('Runs in project')).toHaveValue(desk.id);
  await expect(page.locator('[data-badge="state"]')).toHaveText('Draft');
  await expect(page.locator('[data-badge="scope"]')).toHaveText('Personal');
  await expect(page.locator('[data-badge="runs-as"]')).toContainText('Runs as');
  for (const name of ['Test', 'Publish', 'History']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();

  await node(page, 'start').getByRole('button', { name: /^start/ }).click();
  await inspector(page).getByRole('button', { name: /Remove connection from start next to end/ }).click();

  await addStep(page, 'Persona task');
  await inspector(page).getByLabel('Persona', { exact: true }).selectOption({ label: 'Writer' });
  await inspector(page).getByLabel('Instructions', { exact: true }).fill('Draft release notes for the topic.');
  await inspector(page).getByLabel('Keep the answer as', { exact: true }).fill('draft');
  await inspector(page).getByLabel('Name', { exact: true }).fill('write');
  await inspector(page).getByLabel('Name', { exact: true }).press('Enter');

  await addStep(page, 'Ask for approval');
  await inspector(page).getByLabel('Ask', { exact: true }).fill('Approve the draft?');
  await inspector(page).getByLabel('Name', { exact: true }).fill('approve');
  await inspector(page).getByLabel('Name', { exact: true }).press('Enter');

  await addStep(page, 'Persona task');
  await inspector(page).getByLabel('Persona', { exact: true }).selectOption({ label: 'Reviewer' });
  await inspector(page).getByLabel('Instructions', { exact: true }).fill('Review the draft.');
  await inspector(page).getByLabel('Keep the answer as', { exact: true }).fill('review');
  await inspector(page).getByLabel('Name', { exact: true }).fill('review');
  await inspector(page).getByLabel('Name', { exact: true }).press('Enter');

  await addStep(page, 'Board card');
  await inspector(page).getByLabel('Move the card to', { exact: true }).selectOption('in_review');
  await inspector(page).getByLabel('Name', { exact: true }).fill('done');
  await inspector(page).getByLabel('Name', { exact: true }).press('Enter');
  await inspector(page).getByLabel('Connect next of done to', { exact: true }).selectOption('end');

  await page.getByRole('button', { name: 'Fit to view' }).click();
  await node(page, 'approve').getByRole('button', { name: /^approve/ }).click();
  await inspector(page).getByLabel('Connect rejected of approve to', { exact: true }).selectOption('end');

  await saved(page);
  await expect(page.getByRole('region', { name: 'Problems' })).toContainText('Nothing to fix');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await page.getByRole('button', { name: 'Approve and make it live' }).click();
  await expect(page.getByText('Approved and live')).toBeVisible();
  await expect(page.locator('[data-badge="state"]')).toHaveText('Published, version 1');

  const wid = /workflows\/[^/]*\/([^/]+)/.exec(page.url())![1];
  const version = (await call(page, 'get', `/api/workflows/${wid}`)).workflow.publishedVersionId;
  const def = (await call(page, 'get', `/api/workflows/${wid}/versions/${version}`)).version.definition as WorkflowDefinition;
  expect(def.nodes.map((n) => n.id).sort()).toEqual(['approve', 'done', 'end', 'review', 'start', 'write']);
  expect(def.edges.map((e) => `${e.from}.${e.fromPort}>${e.to}`).sort()).toEqual(['approve.approved>review', 'approve.rejected>end', 'done.next>end', 'review.next>done', 'start.next>write', 'write.next>approve']);
});

test('a workflow with no project is flagged before publish, and choosing "Runs in project" clears it', async ({ page }) => {
  const desk = (await call(page, 'post', '/api/projects', { name: `Unplaced ${Date.now()}` })).project as { id: string; name: string };
  const profileId = (await call(page, 'get', '/api/agents/profiles')).profiles[0].id;
  const ids: Record<string, string> = {};
  for (const name of ['writer', 'reviewer']) ids[name] = (await call(page, 'post', '/api/personas', { name: `${name} ${Date.now()}`, instructions: `You are the ${name}.`, instructionsFile: null, profileId, denies: [], budgetUsdPerMonth: null, next: null })).persona.id;
  const placed = structuredClone(SAMPLE);
  for (const n of placed.nodes) if (n.type === 'agent.persona') (n.config as { personaId: string }).personaId = ids[(n.config as { personaId: string }).personaId];
  const id = await seed(page, 'Unplaced', placed);
  await open(page, id);
  const problems = page.getByRole('region', { name: 'Problems' });
  await expect(problems).toContainText('Runs in project');
  await inspector(page).getByLabel('Runs in project').selectOption(desk.id);
  await saved(page);
  await expect(problems).toContainText('Nothing to fix');
  expect((await call(page, 'get', `/api/workflows/${id}`)).draft.definition.settings).toEqual({ projectId: desk.id });
});

test('a webhook start says it needs a project that turned webhooks on, and where to do that', async ({ page }) => {
  const def = chain([set('keep', 'label', '"x"')]);
  def.nodes[0] = { id: 'start', type: 'trigger.webhook', config: { secret: 'HOOK' } };
  const id = await seed(page, 'Hook personal', def);
  await open(page, id, 'start');
  await expect(inspector(page).locator('[data-hint="webhook-opt-in"]')).toContainText('this workflow has no project');
  await expect(inspector(page).getByText(/cannot run/)).toHaveCount(1);
  await expect(inspector(page).getByRole('list', { name: 'Problems with this step' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Problems' })).toContainText('Runs in project');
  const desk = (await call(page, 'post', '/api/projects', { name: `Hook desk ${Date.now()}` })).project as { id: string };
  const placed = await seed(page, 'Hook placed', { ...def, settings: { projectId: desk.id } });
  await open(page, placed, 'start');
  await expect(inspector(page).getByRole('link', { name: "this workflow's project settings" })).toHaveAttribute('href', `#/project-settings/${desk.id}`);
  await expect(inspector(page).locator('[data-hint="webhook-opt-in"]')).toContainText('Webhooks are off in this project');
  await expect(inspector(page).getByText(/Webhooks are off in this project/)).toHaveCount(1);
  await expect(inspector(page).locator('[data-hint="webhook-opt-in"]')).toContainText('Step "start" cannot run');
  await expect(page.getByRole('region', { name: 'Problems' })).not.toContainText('trigger.webhook');
  await expect(page.getByRole('region', { name: 'Problems' })).toContainText('turn them on in Project settings, under Triggers');
});

test('AC-2: a node with an error is highlighted, and its problem row moves focus to the node and its field', async ({ page }) => {
  const def = structuredClone(SAMPLE);
  (def.nodes[1].config as Record<string, unknown>).prompt = undefined;
  delete (def.nodes[1].config as Record<string, unknown>).prompt;
  const id = await seed(page, 'Broken prompt', def);
  await open(page, id);
  await expect(node(page, 'write')).toHaveClass(/border-bad/);
  await expect(node(page, 'write').getByRole('img', { name: 'Has an error' })).toBeVisible();
  await page.getByRole('region', { name: 'Problems' }).getByRole('button', { name: /write/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/${id}/write$`));
  await expect(page.locator(':focus')).toHaveAttribute('data-field', 'prompt');
});

test('AC-3: the picker on the review step lists what the write step keeps, and a key nothing writes is flagged before publish', async ({ page }) => {
  const id = await seed(page, 'Picker', SAMPLE);
  await open(page, id, 'review');
  const values = inspector(page).getByRole('region', { name: 'Values from earlier steps' });
  await expect(values).toContainText('state.draft');
  await expect(values).toContainText('from write');
  await expect(values).not.toContainText('state.review');

  const def = chain([set('keep', 'label', '"x"')]);
  def.nodes.push({ id: 'pick', type: 'flow.router', config: { cases: ['good'] } });
  def.edges = [
    { from: 'start', fromPort: 'next', to: 'keep', toPort: 'in' }, { from: 'keep', fromPort: 'next', to: 'pick', toPort: 'in' },
    { from: 'pick', fromPort: 'good', to: 'end', toPort: 'in', when: { lang: 'cel', src: 'state.ghost == "x"' } }, { from: 'pick', fromPort: 'default', to: 'end', toPort: 'in' },
  ];
  const ghost = await seed(page, 'Ghost key', def);
  await open(page, ghost);
  await expect(page.getByRole('region', { name: 'Problems' })).toContainText('reads state "ghost", which no node writes');
  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(page.getByText(/Fix this error before publishing/)).toBeVisible();
  expect((await call(page, 'get', `/api/workflows/${ghost}/versions`)).versions).toHaveLength(0);
});

test('AC-4: with viewer capabilities the builder is read only, says who owns it, and no edit control is reachable', async ({ page }) => {
  const id = await seed(page, 'Look only', SAMPLE);
  await page.route('**/api/me/capabilities', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    body.scopes = body.scopes.map((s: { resources: Record<string, string[]> }) => ({ ...s, resources: { ...s.resources, workflows: ['read'] } }));
    await route.fulfill({ response: r, json: body });
  });
  await open(page, id, 'write');
  await expect(page.getByText('You can look at this workflow but not change it')).toBeVisible();
  await expect(page.getByText(/Ask owner, who owns it/)).toBeVisible();
  for (const name of ['Add a step', 'Publish', 'Test', 'Undo', 'Redo', 'Delete this step', 'Remove', 'Export']) await expect(page.getByRole('button', { name })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'History' })).toBeVisible();
  const live = await page.locator('main').locator('input, textarea, select, [data-out], [data-in]').evaluateAll((els) => els.filter((e) => !(e as HTMLInputElement).disabled).length);
  expect(live).toBe(0);
  await node(page, 'write').getByRole('button', { name: /^write/ }).focus();
  await page.keyboard.press('Delete');
  await expect(node(page, 'write')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'viewer-desktop-dark.png'), fullPage: true });
});

test('AC-5: the canvas works by keyboard, and its controls all have names', async ({ page }) => {
  const id = await seed(page, 'Keys', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  const node1 = node(page, 'one').getByRole('button', { name: /^one/ });
  await node1.focus();
  await page.keyboard.press('Enter');
  await expect(node1).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(new RegExp(`/${id}/one$`));

  const edges = page.locator('svg [data-edge]');
  await expect(edges).toHaveCount(2);
  await page.locator('svg [data-edge]').first().focus();
  await page.keyboard.press('Delete');
  await expect(edges).toHaveCount(1);

  await page.locator('[data-out="start|out|next"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Connecting from start')).toBeVisible();
  await page.locator('[data-in="one|in|in"]').focus();
  await page.keyboard.press('Enter');
  await expect(edges).toHaveCount(2);
  await saved(page);
  expect((await call(page, 'get', `/api/workflows/${id}`)).draft.definition.edges).toHaveLength(2);

  await page.locator('[data-out="start|out|next"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('[data-in="start|in|in"]').count();
  await page.locator('[data-in="one|in|in"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('already connected')).toBeVisible();
  await page.keyboard.press('Escape');

  const unnamed = await page.locator('main').evaluate((main) => [...main.querySelectorAll<HTMLElement>('button, input, select, textarea, [role="button"]')].filter((e) => {
    const labelled = (e as HTMLInputElement).labels?.length ? true : false;
    return !labelled && !(e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || e.textContent?.trim() || e.getAttribute('title'));
  }).map((e) => e.outerHTML.slice(0, 80)));
  expect(unnamed).toEqual([]);
  const doubled = await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map((e) => e.id); return ids.filter((x, i) => ids.indexOf(x) !== i); });
  expect(doubled).toEqual([]);
});

test('AC-6: a test run shows status, duration, cost and failure per step, a step shows its input and output, and a past run reopens', async ({ page }) => {
  const ok = await seed(page, 'Runs fine', chain([set('first', 'greeting', '"hello"'), set('second', 'shout', 'state.greeting + " world"')]), true);
  await open(page, ok);
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
  for (const id of ['first', 'second']) {
    const state = node(page, id).locator('[data-run-state="done"]');
    await expect(state).toContainText('Done');
    await expect(state).toContainText(/\d+(\.\d)? ?(ms|s)/);
    // Set-value steps call no priced service, so they cost nothing rather than an unknown amount.
    await expect(state).toContainText('$0');
  }
  await node(page, 'second').getByRole('button', { name: /^second/ }).click();
  const result = inspector(page).getByRole('region', { name: 'Run result' });
  await expect(result).toContainText('hello world');
  await expect(result).toContainText('Input');

  const bad = await seed(page, 'Runs badly', chain([set('boom', 'x', '1 / 0')]), true);
  await open(page, bad);
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.locator('[data-run-status="failed"]')).toBeVisible();
  const failed = node(page, 'boom').locator('[data-run-state="failed"]');
  await expect(failed).toContainText('Failed');
  await expect(failed).toContainText('Division by zero');
  await node(page, 'boom').getByRole('button', { name: /^boom/ }).click();
  await expect(inspector(page).getByText('Why it failed')).toBeVisible();

  await open(page, ok);
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(node(page, 'first').locator('[data-run-state]')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Runs' }).click();
  await page.locator('[data-run]').first().click();
  await expect(node(page, 'first').locator('[data-run-state="done"]')).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'run-desktop-dark.png'), fullPage: true });
});

test('AC-7: two tabs on one draft: the second save gets the conflict view and nothing is lost', async ({ page, context }) => {
  const id = await seed(page, 'Race', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  const other = await context.newPage();
  await other.goto(`/#/workflows/x/${id}`);
  await expect(other.getByRole('heading', { level: 1 })).toBeVisible();

  await addStep(page, 'Ask for approval');
  await saved(page);

  await addStep(other, 'Board card');
  await expect(other.getByText('Someone else saved this draft first')).toBeVisible();
  await expect(other.getByRole('region', { name: 'Your version' })).toContainText('board');
  await expect(other.getByRole('region', { name: 'The saved version' })).toContainText('approval');
  const kept = (await call(page, 'get', `/api/workflows/${id}`)).draft.definition.nodes.map((n: { id: string }) => n.id);
  expect(kept).toContain('approval');
  expect(kept).not.toContain('card');
  await expect(other.getByRole('button', { name: 'Add a step', exact: true })).toHaveCount(0);

  await other.getByRole('button', { name: 'Keep mine and replace the saved one' }).click();
  await expect(other.getByText('Someone else saved this draft first')).toHaveCount(0);
  await expect.poll(async () => (await call(page, 'get', `/api/workflows/${id}`)).draft.definition.nodes.map((n: { id: string }) => n.id)).toContain('card');
  await other.close();
});

test('ready-made service steps sit in the steps panel and add a step with its blanks to fill', async ({ page }) => {
  const id = await seed(page, 'Presets', chain([]));
  await open(page, id);
  await openSteps(page);
  await palette(page).getByRole('button', { name: 'Post with an incoming webhook', exact: true }).click();
  await expect.poll(async () => (await call(page, 'get', `/api/workflows/${id}`)).draft.definition.nodes.find((n: { type: string }) => n.type === 'http.request')?.config.url).toBe('{{secret.SLACK_WEBHOOK_URL}}');
  await node(page, 'request').click();
  await expect(inspector(page).getByRole('button', { name: 'Expression', pressed: true })).toBeVisible();
  await expect(inspector(page).locator('textarea[data-field="body"]')).toHaveValue('state.payload');
  await openSteps(page);
  await palette(page).getByLabel('Find a step').fill('github');
  await expect(palette(page).getByRole('button', { name: /^Create an issue/ })).toBeVisible();
  await expect(palette(page).getByRole('button', { name: /Post/ })).toHaveCount(0);
});

test('a schedule can start a published workflow', async ({ page }) => {
  const title = `Nightly ${Date.now()}`;
  const id = await seed(page, 'Scheduled one', chain([set('one', 'a', '"1"')]), true);
  // A schedule belongs to a project; run alone, this test would otherwise find none.
  await call(page, 'post', '/api/projects', { name: `Schedules home ${Date.now()}`, description: 'For the schedule test.' });
  await page.goto('/#/schedules');
  await page.getByRole('button', { name: 'New schedule' }).click();
  await page.getByRole('radio', { name: 'A workflow' }).click();
  const create = page.getByRole('button', { name: 'Create schedule' });
  await page.getByLabel('Title').fill(title);
  await expect(create).toBeDisabled();
  await page.locator('label').filter({ hasText: /^Workflow/ }).locator('select').selectOption(id);
  await expect(create).toBeEnabled();
  await create.click();
  await expect.poll(async () => (await call(page, 'get', '/api/schedules')).schedules.find((x: { title: string }) => x.title === title)?.workflowId).toBe(id);
});

const VIEWPORTS = [
  { name: 'desktop-dark', width: 1440, height: 900, theme: 'dark' },
  { name: 'desktop-light', width: 1440, height: 900, theme: 'light' },
  { name: 'phone', width: 390, height: 844, theme: 'dark' },
  { name: 'phone-light', width: 390, height: 844, theme: 'light' },
];
for (const v of VIEWPORTS) {
  test(`screens: ${v.name} has no sideways page scroll`, async ({ page }) => {
    fs.mkdirSync(SHOTS, { recursive: true });
    await page.setViewportSize({ width: v.width, height: v.height });
    await page.addInitScript((t) => { localStorage.setItem('acc-theme', t); }, v.theme);
    const id = await seed(page, `Shot ${v.name}`, SAMPLE, true);
    await open(page, id, v.width < 500 ? '' : 'review');
    await expect(node(page, 'review')).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(SHOTS, `builder-${v.name}.png`), fullPage: true });
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.goto('/#/workflows');
    await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible();
    await page.screenshot({ path: path.join(SHOTS, `list-${v.name}.png`), fullPage: true });
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}
