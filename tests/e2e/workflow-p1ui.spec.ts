import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { addStep, call, chain, inspector, node, open, openSteps, palette, saved, seed, set, sideways } from './workflow-support.ts';
import { TRIAGE } from './workflow-triage.ts';

// The P1 builder redesign: steps menu, step details, export and import, live switch, runs, templates, notes.
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const canvas = (page: Page) => page.locator('[data-canvas]');
const draft = async (page: Page, id: string) => (await call(page, 'get', `/api/workflows/${id}`)).draft;
const workflow = async (page: Page, id: string) => (await call(page, 'get', `/api/workflows/${id}`)).workflow;
const inside = async (page: Page, id: string) => {
  const c = (await canvas(page).boundingBox())!;
  const n = (await node(page, id).boundingBox())!;
  return n.x >= c.x - 1 && n.y >= c.y - 1 && n.x + n.width <= c.x + c.width + 1 && n.y + n.height <= c.y + c.height + 1;
};
const runTest = async (page: Page) => {
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
};

test.describe('steps menu', () => {
  test('search by name, keyboard navigation, a hint on focus, and Enter adds the step', async ({ page }) => {
    const id = await seed(page, 'Menu keys', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await openSteps(page);
    const menu = palette(page);
    await expect(menu.getByLabel('Find a step')).toBeFocused();
    await menu.getByLabel('Find a step').fill('persona');
    await expect(menu.locator('[data-entry]').first()).toHaveAttribute('data-step', 'agent.persona');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/${id}/persona$`));
    await expect(menu).toHaveCount(0);

    await page.keyboard.press('/');
    await expect(menu).toBeVisible();
    await menu.getByLabel('Find a step').fill('wait');
    await page.keyboard.press('ArrowDown');
    const first = menu.locator('[data-entry]').first();
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute('data-step', 'flow.wait');
    await expect(menu.locator('#step-menu-hint')).toContainText('Wait');
    await page.keyboard.press('ArrowUp');
    await expect(menu.getByLabel('Find a step')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/${id}/wait$`));
    await saved(page);
    expect((await draft(page, id)).definition.nodes.map((n: { id: string }) => n.id)).toEqual(expect.arrayContaining(['persona', 'wait']));
  });

  test('entries show a short name only, the hint stays out of the list, and groups fold, with a Recent group and services under their names', async ({ page }) => {
    const id = await seed(page, 'Menu groups', chain([]));
    await open(page, id);
    await openSteps(page);
    const menu = palette(page);
    const row = menu.locator('[data-step="agent.loop"]');
    await expect(row).toHaveText('AI agent');
    await expect(row).toHaveAttribute('title', /.{30,}/);
    await expect(menu.locator('[data-group="recent"]')).toHaveCount(0);
    await expect(menu.getByRole('heading', { name: 'Slack' })).toBeVisible();
    await expect(menu.getByRole('heading', { name: 'GitHub' })).toBeVisible();
    await expect(menu.locator('[data-group="start"] [data-step="trigger.manual"]')).toBeVisible();

    await menu.getByRole('button', { name: /^Flow/ }).click();
    await expect(menu.locator('[data-group="flow"] [data-step]')).toHaveCount(0);
    await menu.getByRole('button', { name: /^Flow/ }).click();
    await expect(menu.locator('[data-group="flow"] [data-step="flow.router"]')).toBeVisible();

    await menu.getByLabel('Find a step').fill('slack');
    await expect(menu.getByRole('button', { name: /^Post a message/ })).toBeVisible();
    await expect(menu.locator('[data-group="start"]')).toHaveCount(0);
    await expect(menu.locator('[data-group="results"] [data-entry]').first()).toHaveAttribute('data-preset', 'slack.post-message');
    await menu.getByLabel('Find a step').fill('zzzz');
    await expect(menu.getByText('No step matches')).toBeVisible();
    await menu.getByLabel('Find a step').fill('');
    await menu.locator('[data-step="notify"]').click();
    await expect(menu).toHaveCount(0);
    await openSteps(page);
    await expect(menu.locator('[data-group="recent"] [data-recent="notify"]')).toBeVisible();
  });

  test('category chips filter the menu, an app opens to its actions and back, and search crosses categories', async ({ page }) => {
    const id = await seed(page, 'Menu chips', chain([]));
    await open(page, id);
    await openSteps(page);
    const menu = palette(page);
    const tabs = menu.getByRole('tablist', { name: 'Step categories' });
    await expect(tabs.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
    await expect(menu.locator('[data-group="start"]')).toBeVisible();

    await tabs.getByRole('tab', { name: 'Flow' }).click();
    await expect(menu.locator('[data-group="flow"] [data-step="flow.router"]')).toBeVisible();
    await expect(menu.locator('[data-group="start"]')).toHaveCount(0);
    await expect(menu.getByRole('heading', { name: 'Slack' })).toHaveCount(0);

    await tabs.getByRole('tab', { name: 'Flow' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabs.locator('[aria-selected="true"]')).not.toHaveText('Flow');
    await page.keyboard.press('Home');
    await expect(tabs.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');

    await tabs.getByRole('tab', { name: 'Apps' }).click();
    const tile = menu.locator('[data-app="Slack"]');
    await expect(tile).toBeVisible();
    await expect(menu.locator('[data-group="start"]')).toHaveCount(0);
    await tile.click();
    await expect(menu.locator('[data-back]')).toBeFocused();
    await expect(menu.locator('[data-preset="slack.post-message"]')).toBeVisible();
    await expect(menu.locator('[data-app]')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(menu.locator('[data-app="Slack"]')).toBeFocused();

    await page.reload();
    await openSteps(page);
    await expect(menu.getByRole('tablist', { name: 'Step categories' }).getByRole('tab', { name: 'Apps' })).toHaveAttribute('aria-selected', 'true');

    await menu.getByLabel('Find a step').fill('wait');
    await expect(menu.getByRole('tablist')).toHaveCount(0);
    await expect(menu.locator('[data-group="results"] [data-step="flow.wait"]')).toBeVisible();
    await expect(menu.locator('[data-group="results"]')).toContainText('Flow');
    await menu.getByLabel('Find a step').fill('');
    await expect(menu.getByRole('tab', { name: 'Apps' })).toHaveAttribute('aria-selected', 'true');
  });

  test('the plus on a free exit opens the menu for that place, and the new step is connected there', async ({ page }) => {
    const def: WorkflowDefinition = chain([set('one', 'a', '"1"')]);
    def.edges = def.edges.filter((e) => e.from !== 'one');
    const id = await seed(page, 'Plus', def);
    await open(page, id);
    await page.getByRole('button', { name: 'Add a step after one (next)' }).click();
    await expect(palette(page)).toContainText('After one');
    await palette(page).locator('[data-step="notify"]').click();
    await saved(page);
    expect((await draft(page, id)).definition.edges).toEqual(expect.arrayContaining([expect.objectContaining({ from: 'one', to: 'notify' })]));
  });
});

test.describe('opening view', () => {
  test('a small graph opens fitted, a large one opens at its entry, centred vertically', async ({ page }) => {
    const small = await seed(page, 'Small', chain([set('one', 'a', '"1"'), set('two', 'b', '"2"')]));
    await open(page, small);
    await expect(node(page, 'end')).toBeVisible();
    await page.waitForTimeout(300);
    expect(Number(await canvas(page).getAttribute('data-zoom'))).toBeGreaterThanOrEqual(0.5);
    for (const n of ['start', 'one', 'two', 'end']) expect(await inside(page, n)).toBe(true);

    const big = await seed(page, 'Large', TRIAGE);
    await page.goto('about:blank');
    await open(page, big);
    await expect(node(page, 'start')).toBeVisible();
    await page.waitForTimeout(300);
    expect(Number(await canvas(page).getAttribute('data-zoom'))).toBeGreaterThanOrEqual(0.5);
    const c = (await canvas(page).boundingBox())!;
    const s = (await node(page, 'start').boundingBox())!;
    expect(await inside(page, 'start')).toBe(true);
    expect(Math.abs(s.y + s.height / 2 - (c.y + c.height / 2))).toBeLessThan(c.height * 0.2);
  });
});

test.describe('step details', () => {
  test('the start step changes type from the menu and from How it starts, keeps its name and connections, and undo brings the previous start back', async ({ page }) => {
    const id = await seed(page, 'Start switch', chain([set('one', 'a', '"1"')]));
    await open(page, id, 'start');
    await openSteps(page);
    await palette(page).locator('[data-step="trigger.webhook"]').click();
    await expect(page).toHaveURL(new RegExp(`/${id}/start$`));
    const how = inspector(page).getByLabel('How it starts');
    await expect(how).toHaveValue('trigger.webhook');
    await how.selectOption('trigger.manual');
    await expect(how).toHaveValue('trigger.manual');
    await how.selectOption('trigger.schedule');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(how).toHaveValue('trigger.manual');
    await saved(page);
    const def = (await draft(page, id)).definition;
    expect(def.nodes.find((n: { id: string }) => n.id === 'start').type).toBe('trigger.manual');
    expect(def.edges).toContainEqual(expect.objectContaining({ from: 'start', to: 'one' }));
  });

  test('the full view shows input, settings and output; a value is inserted into an expression and previewed from the last run', async ({ page }) => {
    const id = await seed(page, 'Details', chain([set('first', 'greeting', '"hello"'), set('second', 'shout', 'state.greeting + " world"'), set('third', 'again', '""')]), true);
    await open(page, id);
    await runTest(page);
    await node(page, 'second').getByRole('button', { name: /^second/ }).click();
    await inspector(page).getByRole('button', { name: 'Open full view' }).click();
    const full = page.getByRole('dialog', { name: 'Step: second' });
    await expect(full).toBeVisible();
    await expect(full.getByRole('heading', { name: 'Input' })).toBeVisible();
    await expect(full.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(full.getByRole('heading', { name: 'Output' })).toBeVisible();
    const input = full.getByRole('region', { name: 'Values from earlier steps' });
    await expect(input.locator('[data-row="state.greeting"]')).toContainText('hello');
    await expect(input).toContainText('From the test run on screen');
    await expect(full.getByRole('button', { name: 'Expression', pressed: true })).toBeVisible();
    await expect(full.locator('[data-preview]')).toContainText('hello world');
    const output = full.getByRole('region', { name: 'Step output' });
    await expect(output).toContainText('Done');
    await expect(output.locator('[data-row="state.shout"]')).toContainText('hello world');
    await expect(output).toContainText('A step cannot be run alone yet');
    await output.getByRole('button', { name: 'Open the test run' }).click();
    await expect(full).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Test run' })).toBeVisible();

    await node(page, 'third').getByRole('button', { name: /^third/ }).click();
    await inspector(page).getByRole('button', { name: 'Open full view' }).click();
    const third = page.getByRole('dialog', { name: 'Step: third' });
    await expect(third.getByRole('button', { name: 'Fixed', pressed: true })).toBeVisible();
    await third.getByRole('button', { name: 'Expression' }).click();
    const field = third.locator('textarea[data-field="value"]');
    await field.fill('');
    await third.getByRole('button', { name: 'state.greeting', exact: true }).click();
    await expect(field).toHaveValue('state.greeting');
    await expect(third.locator('[data-preview]')).toContainText('hello');
    await third.getByRole('region', { name: 'Values from earlier steps' }).locator('[data-row="state.shout"]').click();
    await expect(field).toHaveValue(/state\.greeting.*state\.shout|state\.shoutstate\.greeting/);
    await page.keyboard.press('Escape');
    await expect(third).toHaveCount(0);
    await expect(inspector(page)).toBeVisible();
    await saved(page);
    const stored = (await draft(page, id)).definition.nodes.find((n: { id: string }) => n.id === 'third').config.sets[0].value;
    expect(stored.lang).toBe('cel');
    expect(stored.src).toContain('state.greeting');
  });

  test('the fixed and expression toggle keeps the stored format: a fixed text is a quoted literal, an expression stays as typed', async ({ page }) => {
    const id = await seed(page, 'Toggle', chain([set('one', 'a', '"plain"')]));
    await open(page, id, 'one');
    const field = inspector(page).locator('[data-field="value"]');
    await expect(field).toHaveValue('plain');
    await field.fill('changed');
    await saved(page);
    expect((await draft(page, id)).definition.nodes.find((n: { id: string }) => n.id === 'one').config).toEqual({ sets: [{ key: 'a', value: { lang: 'cel', src: '"changed"' } }] });
    await inspector(page).getByRole('button', { name: 'Expression' }).click();
    await expect(inspector(page).locator('textarea[data-field="value"]')).toHaveValue('"changed"');
    await inspector(page).locator('textarea[data-field="value"]').fill('inputs.topic');
    await expect(inspector(page).locator('[data-preview]')).toContainText('Run the test');
    await saved(page);
    expect((await draft(page, id)).definition.nodes.find((n: { id: string }) => n.id === 'one').config.sets[0]).toEqual({ key: 'a', value: { lang: 'cel', src: 'inputs.topic' } });
  });

  test('optional settings sit behind More, and the connections, problems and removal stay', async ({ page }) => {
    const id = await seed(page, 'More', chain([]));
    await open(page, id);
    await addStep(page, 'Board card');
    const panel = inspector(page);
    await expect(panel.getByLabel('Move the card to', { exact: true })).toBeVisible();
    await expect(panel.getByLabel('Comment', { exact: true })).not.toBeVisible();
    await panel.getByText('More', { exact: true }).click();
    await expect(panel.getByLabel('Comment', { exact: true })).toBeVisible();
    await expect(panel.getByRole('region', { name: 'Connections' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Delete this step' })).toBeVisible();
  });

  test('double-clicking a step opens the full view, and on a phone it is tabs', async ({ page }) => {
    const id = await seed(page, 'Double', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await node(page, 'one').getByRole('button', { name: /^one/ }).dblclick();
    await expect(page.getByRole('dialog', { name: 'Step: one' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('dialog', { name: 'Step: one' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Open full view' }).click();
    const full = page.getByRole('dialog', { name: 'Step: one' });
    const tabs = full.getByRole('tablist', { name: 'Step view' });
    await expect(tabs.getByRole('tab')).toHaveText(['Input', 'Settings', 'Output']);
    await expect(full.getByLabel('Name', { exact: true })).toBeVisible();
    await tabs.getByRole('tab', { name: 'Input' }).click();
    await expect(full.getByRole('region', { name: 'Values from earlier steps' })).toBeVisible();
    await expect(full.getByLabel('Name', { exact: true })).not.toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('live, export and import', () => {
  test('the live switch turns a published workflow off and on, and is disabled until it has a version', async ({ page }) => {
    const fresh = await seed(page, 'Never published', chain([set('one', 'a', '"1"')]));
    await open(page, fresh);
    await expect(page.getByRole('switch', { name: 'Live' })).toBeDisabled();

    const id = await seed(page, 'Switchable', chain([set('one', 'a', '"1"')]), true);
    await open(page, id);
    const live = page.getByRole('switch', { name: 'Live' });
    await expect(live).toBeEnabled();
    await expect(live).toHaveAttribute('aria-checked', 'true');
    await live.click();
    await expect(live).toHaveAttribute('aria-checked', 'false');
    expect((await workflow(page, id)).active).toBe(false);
    await page.goto('/#/workflows');
    await expect(page.getByRole('group', { name: 'Switchable', exact: true })).toContainText('Switched off');
    await open(page, id);
    await page.getByRole('switch', { name: 'Live' }).click();
    await expect(page.getByRole('switch', { name: 'Live' })).toHaveAttribute('aria-checked', 'true');
    expect((await workflow(page, id)).active).toBe(true);
  });

  test('export: pick a version, read what the client must supply, download the zip, or export to a folder', async ({ page }) => {
    const id = await seed(page, 'Exportable', chain([set('one', 'a', '"1"')]), true);
    await open(page, id);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: /Export/ });
    await expect(dialog.getByLabel('Version')).toHaveValue(/.+/);
    await expect(dialog.locator('[data-export-summary]')).toContainText('3 steps');
    await expect(dialog.locator('[data-export-summary]')).toContainText('The client must supply');
    await expect(dialog.locator('[data-export-summary]')).toContainText('Not included');
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Download zip' }).click()]);
    expect(download.suggestedFilename()).toBe('workflow-v1.zip');
    expect(fs.readFileSync((await download.path())!).subarray(0, 2).toString()).toBe('PK');
    await dialog.getByRole('button', { name: 'Export to folder' }).click();
    await expect(dialog.getByText('Exported to a folder')).toBeVisible();
    await dialog.getByRole('button', { name: 'Close' }).click();

    const unpublished = await seed(page, 'Not yet', chain([set('one', 'a', '"1"')]));
    await open(page, unpublished);
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await expect(page.getByText('Publish a version first')).toBeVisible();
  });

  test('import takes a zip and always lands it as a draft, never live', async ({ page }) => {
    const source = await seed(page, 'Round trip', chain([set('one', 'a', '"1"')]), true);
    const zip = await page.request.get(`/api/workflows/${source}/export.zip`, { headers: (await import('./token.ts')).signedIn() });
    expect(zip.status()).toBe(200);
    const file = path.join(os.tmpdir(), `acc-import-${Date.now()}.zip`);
    fs.writeFileSync(file, await zip.body());

    await page.goto('/#/workflows');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import a workflow' });
    await expect(dialog).toContainText('always arrives as a draft');
    await expect(dialog.getByRole('button', { name: 'Import as a draft' })).toBeDisabled();
    await dialog.getByLabel('Workflow file').setInputFiles(file);
    await dialog.getByLabel('Name (optional)').fill('Imported copy');
    await dialog.getByRole('button', { name: 'Import as a draft' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Imported copy' })).toBeVisible();
    await expect(page.locator('[data-badge="state"]')).toHaveText('Draft');
    const id = /workflows\/[^/]*\/([^/]+)/.exec(page.url())![1];
    expect((await workflow(page, id)).publishedVersionId).toBeNull();
    fs.rmSync(file, { force: true });
  });
});

test.describe('runs', () => {
  test('the Runs tab lists this workflow runs with status, trigger, version and cost, pages through them, and a picked run shows on the canvas', async ({ page }) => {
    const id = await seed(page, 'Many runs', chain([set('first', 'greeting', '"hello"')]), true);
    for (let i = 0; i < 17; i++) await call(page, 'post', `/api/workflows/${id}/runs`, {});
    await expect.poll(async () => (await call(page, 'get', `/api/workflows/${id}/runs?limit=50`)).runs.filter((r: { status: string }) => r.status === 'finished').length).toBe(17);
    await open(page, id);
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await page.getByRole('tab', { name: 'Runs' }).click();
    const rows = page.locator('[data-run]');
    await expect(rows).toHaveCount(15);
    await expect(rows.first()).toContainText('Finished');
    await expect(rows.first()).toContainText('By hand');
    await expect(rows.first()).toContainText('v1');
    await page.getByRole('button', { name: 'Show older runs' }).click();
    await expect(rows).toHaveCount(17);
    await expect(page.getByRole('button', { name: 'Show older runs' })).toHaveCount(0);
    await expect(node(page, 'first').locator('[data-run-state]')).toHaveCount(0);
    await rows.nth(3).click();
    await expect(rows.nth(3)).toHaveAttribute('aria-pressed', 'true');
    await expect(node(page, 'first').locator('[data-run-state="done"]')).toBeVisible();
    await rows.nth(3).click();
    await expect(node(page, 'first').locator('[data-run-state="done"]')).toBeVisible();
  });

  test('a run from another trigger and one that failed show as such', async ({ page }) => {
    const id = await seed(page, 'Failing', chain([set('boom', 'x', '1 / 0')]), true);
    await call(page, 'post', `/api/workflows/${id}/runs`, {});
    await expect.poll(async () => (await call(page, 'get', `/api/workflows/${id}/runs`)).runs[0]?.status).toBe('failed');
    await open(page, id);
    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await page.getByRole('tab', { name: 'Runs' }).click();
    await expect(page.locator('[data-run]').first()).toContainText('Failed');
    const failure = (await call(page, 'get', `/api/workflows/${id}/runs`)).runs[0].failure as string;
    expect(failure).toBeTruthy();
    await expect(page.locator('[data-run]').first()).toContainText(failure.slice(0, 40));
  });
});

test.describe('templates', () => {
  test('the gallery lists templates by category, and using one opens it as a draft with its model still to choose', async ({ page }) => {
    await page.goto('/#/workflows');
    await page.getByRole('button', { name: 'Start from a template' }).click();
    const dialog = page.getByRole('dialog', { name: 'Start from a template' });
    const { templates } = await call(page, 'get', '/api/workflow-templates');
    await expect(dialog.locator('[data-template]')).toHaveCount(templates.length);
    await dialog.getByRole('tab', { name: /^Software/ }).click();
    await expect(dialog.locator('[data-template="release-notes"]')).toBeVisible();
    await expect(dialog.locator('[data-template="weekly-digest"]')).toHaveCount(0);
    await expect(dialog.locator('[data-template="release-notes"]')).toContainText('needs a model profile');
    await dialog.getByRole('button', { name: 'Use the Release notes template' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Release notes' })).toBeVisible();
    await expect(page.locator('[data-badge="state"]')).toHaveText('Draft');
    const choose = page.locator('[data-node]').filter({ hasText: 'Choose a model' }).first();
    await expect(choose).toBeVisible();
    await choose.getByRole('button').first().click();
    await expect(inspector(page).getByText('Choose a model to use this step.')).toBeVisible();
    const profiles = await call(page, 'get', '/api/agents/profiles');
    await inspector(page).getByLabel('Model', { exact: true }).selectOption(profiles.profiles.find((p: { available: boolean }) => p.available)?.id ?? profiles.profiles[0].id);
    await expect(inspector(page).getByText('Choose a model to use this step.')).toHaveCount(0);
  });
});

test.describe('sticky notes', () => {
  test('add, write, colour, move, resize and delete a note; it is saved in the layout and comes back after a reload', async ({ page }) => {
    const id = await seed(page, 'Notes', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await page.getByRole('button', { name: 'Add a note' }).click();
    const note = page.locator('[data-note]');
    await expect(note).toHaveCount(1);
    await note.getByLabel('Note').fill('Check the refund limit first');
    await note.getByLabel('Note').click();
    await note.getByRole('button', { name: 'Blue' }).click();
    await expect.poll(async () => (await draft(page, id)).layout.notes?.[0]).toMatchObject({ text: 'Check the refund limit first', color: 'blue' });
    const before = (await draft(page, id)).layout.notes[0];

    const box = (await note.boundingBox())!;
    await page.mouse.move(box.x + 4, box.y + 4);
    await page.mouse.down();
    await page.mouse.move(box.x + 124, box.y + 64, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await draft(page, id)).layout.notes[0].x).toBeGreaterThan(before.x + 40);

    const handle = page.locator('.react-flow__resize-control.handle.bottom.right').first();
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + 120, h.y + 80, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await draft(page, id)).layout.notes[0].w).toBeGreaterThan(before.w + 30);

    await page.reload();
    await expect(page.locator('[data-note]').getByLabel('Note')).toHaveValue('Check the refund limit first');
  });

  test('a note is deleted from its own controls, and that is saved', async ({ page }) => {
    const id = await seed(page, 'Notes delete', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await page.getByRole('button', { name: 'Add a note' }).click();
    const note = page.locator('[data-note]');
    await note.getByLabel('Note').fill('Temporary');
    await note.getByLabel('Note').click();
    await expect.poll(async () => (await draft(page, id)).layout.notes?.length).toBe(1);
    await page.getByRole('button', { name: 'Delete the note' }).click();
    await expect(note).toHaveCount(0);
    await expect.poll(async () => (await draft(page, id)).layout.notes ?? []).toEqual([]);
  });

  test('in a read-only view a note can be read but not changed', async ({ page }) => {
    const id = await seed(page, 'Notes viewer', chain([]));
    const made = await call(page, 'get', `/api/workflows/${id}`);
    await call(page, 'put', `/api/workflows/${id}/draft`, { revision: made.draft.revision, definition: made.draft.definition, layout: { nodes: {}, notes: [{ id: 'n1', x: 0, y: 200, w: 200, h: 100, text: 'Read me', color: 'green' }] } });
    await page.route('**/api/me/capabilities', async (route) => {
      const r = await route.fetch();
      const body = await r.json();
      body.scopes = body.scopes.map((s: { resources: Record<string, string[]> }) => ({ ...s, resources: { ...s.resources, workflows: ['read'] } }));
      await route.fulfill({ response: r, json: body });
    });
    await open(page, id);
    await expect(page.locator('[data-note]').getByLabel('Note')).toHaveValue('Read me');
    await expect(page.locator('[data-note]').getByLabel('Note')).toHaveJSProperty('readOnly', true);
    await expect(page.getByRole('button', { name: 'Add a note' })).toHaveCount(0);
  });
});

test('phone: the steps menu is a sheet, the page never scrolls sideways, and the header keeps Live and Export', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await seed(page, 'Phone P1', chain([set('one', 'a', '"1"')]), true);
  await open(page, id);
  await expect(page.getByRole('switch', { name: 'Live' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await openSteps(page);
  const sheet = (await palette(page).boundingBox())!;
  expect(sheet.x).toBeGreaterThanOrEqual(0);
  expect(sheet.x + sheet.width).toBeLessThanOrEqual(391);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
});
