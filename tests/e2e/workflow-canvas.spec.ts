import { expect, test, type Page } from '@playwright/test';
import { SAMPLE } from '../support/workflow-sample.ts';
import { addStep, call, chain, inspector, node, open, openSteps, palette, saved, seed, set, sideways } from './workflow-support.ts';

// The full-page canvas: nothing else on screen, zoom and pan, collapsible panels, panels as sheets on a phone.
test.describe.configure({ mode: 'serial' });
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const canvas = (page: Page) => page.locator('[data-canvas]');
const zoom = async (page: Page) => Number(await canvas(page).getAttribute('data-zoom'));
const pan = async (page: Page) => (await canvas(page).getAttribute('data-pan'))!.split(',').map(Number);
const empty = async (page: Page) => {
  const b = (await canvas(page).boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height - 90 };
};
const inside = async (page: Page, id: string) => {
  const c = (await canvas(page).boundingBox())!;
  const n = (await node(page, id).boundingBox())!;
  return n.x >= c.x - 1 && n.y >= c.y - 1 && n.x + n.width <= c.x + c.width + 1 && n.y + n.height <= c.y + c.height + 1;
};
const wide = (id: string) => chain(Array.from({ length: 6 }, (_, i) => set(`s${i}`, `k${i}`, '"x"')).map((n) => ({ ...n, id: `${id}${n.id}` })));

test('the canvas takes the whole window: no rail, no page chrome, a slim bar with the name, type, state and actions, and Exit goes back to the list', async ({ page }) => {
  const id = await seed(page, 'Whole screen', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  await expect(page.locator('aside.bg-rail, nav[aria-label="Main"]')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Whole screen' })).toBeVisible();
  await expect(page.locator('[data-badge="scope"]')).toHaveText('Personal');
  await expect(page.locator('[data-badge="state"]')).toHaveText('Draft');
  for (const name of ['Test', 'Publish', 'History', 'Exit']) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  const bar = (await page.locator('header').first().boundingBox())!;
  expect(bar.height).toBeLessThan(70);
  const c = (await canvas(page).boundingBox())!;
  const win = page.viewportSize()!;
  expect(c.height).toBeGreaterThan(win.height - 80);
  expect(c.y + c.height).toBeLessThanOrEqual(win.height + 1);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Exit', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible();
  await expect(page).toHaveURL(/#\/workflows$/);
});

test('zoom: the buttons and Ctrl + wheel zoom within limits, and Fit puts every step in view', async ({ page }) => {
  const id = await seed(page, 'Zoomable', wide('z'));
  await open(page, id);
  await expect(node(page, 'zs0')).toBeVisible();
  const start = await zoom(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
  expect(await zoom(page)).toBeGreaterThan(start);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  await page.getByRole('button', { name: 'Zoom out' }).click();
  expect(await zoom(page)).toBeLessThan(start);

  const at = await empty(page);
  await page.mouse.move(at.x, at.y);
  const before = await zoom(page);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await expect.poll(() => zoom(page)).toBeGreaterThan(before);
  while (await page.getByRole('button', { name: 'Zoom out' }).isEnabled()) await page.getByRole('button', { name: 'Zoom out' }).click();
  await expect(page.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  expect(await zoom(page)).toBeGreaterThanOrEqual(0.1);

  await page.getByRole('button', { name: 'Fit to view' }).click();
  for (const n of ['start', 'zs0', 'zs5', 'end']) expect(await inside(page, n)).toBe(true);
  await expect(page.getByRole('status', { name: 'Zoom level' })).toHaveText(/\d+%/);
});

test('pan: dragging empty canvas, space + drag over a step and the plain wheel move the view; a step is not moved by them', async ({ page }) => {
  const id = await seed(page, 'Pannable', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  await expect(node(page, 'one')).toBeVisible();
  const [x0, y0] = await pan(page);
  const at = await empty(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 120, at.y + 40, { steps: 6 });
  await page.mouse.up();
  const [x1, y1] = await pan(page);
  expect(x1 - x0).toBeGreaterThan(100);
  expect(y1 - y0).toBeGreaterThan(30);
  await expect(page.locator('[data-node]').first()).toBeVisible();

  const target = (await node(page, 'one').boundingBox())!;
  await page.mouse.move(target.x + 40, target.y + 20);
  await page.keyboard.down('Space');
  await page.mouse.down();
  await page.mouse.move(target.x + 140, target.y + 20, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  const [x2] = await pan(page);
  expect(x2 - x1).toBeGreaterThan(80);
  await page.waitForTimeout(1_200);
  expect((await call(page, 'get', `/api/workflows/${id}`)).draft.revision).toBe(2);

  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, 90);
  await expect.poll(async () => (await pan(page))[1]).toBeLessThan(y1 + 1 - 60);
});

test('collapse: the steps menu opens with its button, a click, or the slash key and closes with Escape; the details panel folds away so the canvas takes the whole screen', async ({ page }) => {
  const id = await seed(page, 'Collapsible', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  await expect(palette(page)).toHaveCount(0);
  const side = page.getByRole('complementary', { name: 'Properties and problems' });
  await expect(side).toBeVisible();
  const full = (await canvas(page).boundingBox())!.width;
  await page.getByRole('button', { name: 'Add a step', exact: true }).click();
  await expect(palette(page)).toBeVisible();
  await expect(palette(page).getByLabel('Find a step')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(palette(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add a step', exact: true })).toBeFocused();
  await canvas(page).focus();
  await page.keyboard.press('/');
  await expect(palette(page)).toBeVisible();
  await page.getByRole('button', { name: 'Close the steps menu' }).click();
  await page.getByRole('button', { name: 'Details panel' }).click();
  await expect(side).toHaveCount(0);
  expect((await canvas(page).boundingBox())!.width).toBeGreaterThan(full + 300);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Details panel' }).click();
  await expect(side).toBeVisible();
});

test('the steps menu groups step types by one category table, including a type and a category it has never seen', async ({ page }) => {
  await page.route('**/api/workflow-nodes', async (route) => {
    const r = await route.fetch();
    const body = await r.json();
    const more = [['knowledge.lookup', 'knowledge'], ['time.pause', 'time'], ['tool.call', 'tool'], ['odd.thing', 'oddity']].map(([type, category]) => ({
      type, category, ports: { in: ['in'], out: ['next'] }, help: { summary: `Does ${type}.`, example: 'x' }, config: { type: 'object', properties: {} },
    }));
    await route.fulfill({ response: r, json: { nodes: [...body.nodes, ...more] } });
  });
  const id = await seed(page, 'Grouped', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  // The step list arrives after the canvas opens; this assertion waits for it instead of reading once.
  await openSteps(page);
  await expect.poll(() => palette(page).locator('[data-group]').evaluateAll((els) => els.map((e) => e.getAttribute('data-group')))).toEqual(['start', 'ai', 'flow', 'data', 'tools', 'human', 'time', 'project', 'oddity']);
  await expect(palette(page).locator('[data-group="data"] [data-step="knowledge.lookup"]')).toBeVisible();
  await expect(palette(page).locator('[data-group="time"] [data-step="time.pause"]')).toBeVisible();
  await expect(palette(page).locator('[data-group="oddity"] [data-step="odd.thing"]')).toBeVisible();
  await palette(page).getByLabel('Find a step').fill('persona');
  await expect(palette(page).locator('[data-step]').first()).toHaveAttribute('data-step', 'agent.persona');
});

test('keyboard: the arrow keys, plus, minus and 0 move, zoom and fit the view, and a step is added from the palette and selected with Enter', async ({ page }) => {
  const id = await seed(page, 'Keys on canvas', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  await canvas(page).focus();
  const [x0] = await pan(page);
  await page.keyboard.press('ArrowRight');
  expect((await pan(page))[0]).toBeLessThan(x0);
  const z = await zoom(page);
  await page.keyboard.press('+');
  expect(await zoom(page)).toBeGreaterThan(z);
  await page.keyboard.press('-');
  await page.keyboard.press('0');
  expect(await inside(page, 'one')).toBe(true);

  await addStep(page, 'Ask for approval');
  await expect(page).toHaveURL(new RegExp(`/${id}/approval$`));
  await node(page, 'one').getByRole('button', { name: /^one/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/${id}/one$`));
  await expect(inspector(page)).toContainText('Step: one');
});

test('test-run overlay and conflict view sit on the canvas, not in the page', async ({ page, context }) => {
  const id = await seed(page, 'Overlays', chain([set('first', 'greeting', '"hello"')]), true);
  await open(page, id);
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  const overlay = page.getByRole('region', { name: 'Test run' });
  await expect(overlay).toBeVisible();
  const c = (await canvas(page).boundingBox())!;
  const o = (await overlay.boundingBox())!;
  expect(o.x).toBeGreaterThanOrEqual(c.x);
  expect(o.y + o.height).toBeLessThanOrEqual(c.y + c.height + 1);
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
  await expect(node(page, 'first').locator('[data-run-state="done"]')).toBeVisible();

  const other = await context.newPage();
  await other.goto(`/#/workflows/x/${id}`);
  await expect(other.getByRole('heading', { level: 1 })).toBeVisible();
  await addStep(page, 'Ask for approval');
  await saved(page);
  await addStep(other, 'Board card');
  await expect(other.getByText('Someone else saved this draft first')).toBeVisible();
  const view = (await other.getByRole('region', { name: 'Your version' }).boundingBox())!;
  const frame = (await other.locator('[data-canvas]').boundingBox())!;
  expect(view.x).toBeGreaterThanOrEqual(frame.x - 1);
  expect(view.x + view.width).toBeLessThanOrEqual(frame.x + frame.width + 1);
  expect(await sideways(other)).toBeLessThanOrEqual(0);
  await other.close();
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the panels are sheets over the canvas, the canvas stays usable and the page never scrolls sideways', async ({ page }) => {
    const id = await seed(page, 'On a phone', SAMPLE);
    await open(page, id);
    await expect(node(page, 'start')).toBeVisible();
    await expect(palette(page)).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: 'Properties and problems' })).toHaveCount(0);
    const c = (await canvas(page).boundingBox())!;
    expect(c.width).toBeGreaterThan(380);
    expect(c.height).toBeGreaterThan(500);
    expect(await sideways(page)).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.getByRole('button', { name: 'Fit to view' }).click();
    expect(await inside(page, 'start')).toBe(true);

    await page.getByRole('button', { name: 'Add a step', exact: true }).click();
    const sheet = palette(page);
    await expect(sheet).toBeVisible();
    const s = (await sheet.boundingBox())!;
    expect(s.x).toBeGreaterThanOrEqual(0);
    expect(s.x + s.width).toBeLessThanOrEqual(391);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await addStep(page, 'Ask for approval');
    await expect(palette(page)).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: 'Properties and problems' })).toBeVisible();
    await page.getByRole('button', { name: 'Close the details panel' }).click();
    await expect(page.getByRole('complementary', { name: 'Properties and problems' })).toHaveCount(0);
    await expect(node(page, 'approval')).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('ports, add buttons and node tools are 44px under a finger and do not overlap', async ({ page }) => {
    const id = await seed(page, 'Under a finger', SAMPLE);
    await open(page, id);
    await expect(node(page, 'start')).toBeVisible();
    await node(page, 'start').locator('[data-main]').click();
    const boxes = async (selector: string) => Promise.all((await page.locator(selector).all()).map(async (l) => (await l.boundingBox())!));
    const targets = [...await boxes('.wf-target'), ...await boxes('[data-toolbar="start"] button')];
    expect(targets.length).toBeGreaterThan(2);
    for (const b of targets) expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(43.5);
    for (const [i, a] of targets.entries()) for (const b of targets.slice(i + 1)) {
      expect(a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5).toBe(true);
    }
  });
});
