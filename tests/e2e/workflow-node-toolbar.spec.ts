import { expect, test } from '@playwright/test';
import { call, chain, node, open, palette, openSteps, saved, seed, set } from './workflow-support.ts';

test.describe.configure({ mode: 'serial' });
const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const draft = async (page: import('@playwright/test').Page, id: string) => (await call(page, 'get', `/api/workflows/${id}`)).draft.definition;

test('hovering a step shows its toolbar; deactivate, the D key and delete work from it', async ({ page }) => {
  const id = await seed(page, 'Toolbar', chain([set('one', 'a', '"1"'), set('two', 'b', '"2"')]));
  await open(page, id);
  const bar = page.locator('[data-toolbar="one"]');
  await expect(bar).toBeHidden();
  await node(page, 'one').hover();
  await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Deactivate one' }).click();
  await expect(node(page, 'one').getByText('Off', { exact: true })).toBeVisible();
  await saved(page);
  expect((await draft(page, id)).nodes.find((n: { id: string }) => n.id === 'one').disabled).toBe(true);

  await node(page, 'two').locator('[data-main]').focus();
  await expect(page.locator('[data-toolbar="two"]')).toBeVisible();
  await page.keyboard.press('d');
  await expect(node(page, 'two').getByText('Off', { exact: true })).toBeVisible();
  await page.keyboard.press('d');
  await expect(node(page, 'two').getByText('Off', { exact: true })).toHaveCount(0);

  await node(page, 'two').hover();
  await page.locator('[data-toolbar="two"]').getByRole('button', { name: 'Delete two' }).click();
  await expect(node(page, 'two')).toHaveCount(0);
  await saved(page);
});

test('right-click opens the step menu with arrow keys and Escape, and the canvas menu adds a step', async ({ page }) => {
  const id = await seed(page, 'Menus', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  await node(page, 'one').click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Actions for one' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem')).toHaveText([/Open settings/, /Rename/, /Deactivate/, /Duplicate/, /Copy/, /Delete/]);
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: /Rename/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  await node(page, 'one').click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Duplicate/ }).click();
  await expect(node(page, 'one2')).toBeVisible();

  const box = (await page.locator('[data-canvas]').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 90, { button: 'right' });
  const pane = page.getByRole('menu', { name: 'Canvas actions' });
  await expect(pane.getByRole('menuitem')).toHaveText([/Add step here/, /Paste/, /Tidy up/, /Select all/]);
  await pane.getByRole('menuitem', { name: /Add step here/ }).click();
  await expect(palette(page)).toBeVisible();
});

test('the plus on a connection puts a step in between, and the cross removes the connection', async ({ page }) => {
  const id = await seed(page, 'Edges', chain([set('one', 'a', '"1"'), set('two', 'b', '"2"')]));
  await open(page, id);
  await page.locator('[data-edge="1"]').hover({ position: { x: 5, y: 5 }, force: true }).catch(() => undefined);
  await page.getByRole('button', { name: 'Add a step here' }).nth(1).click({ force: true });
  await openSteps(page);
  await palette(page).getByRole('button', { name: 'Set value', exact: true }).last().click();
  await saved(page);
  const def = await draft(page, id);
  const middle = def.nodes.find((n: { id: string }) => !['start', 'one', 'two', 'end'].includes(n.id)).id;
  expect(def.edges.map((e: { from: string; to: string }) => `${e.from}>${e.to}`)).toEqual(['start>one', 'one>' + middle, middle + '>two', 'two>end']);

  await page.getByRole('button', { name: 'Delete this connection' }).first().click({ force: true });
  await saved(page);
  expect((await draft(page, id)).edges).toHaveLength(3);
});

test('a workflow is deleted from its list row after a confirm that names it and counts its runs', async ({ page }) => {
  const id = await seed(page, 'Delete me', chain([set('one', 'a', '"1"')]), true);
  await call(page, 'post', `/api/workflows/${id}/runs`, { input: {} });
  await expect.poll(async () => (await call(page, 'get', `/api/workflows/${id}/runs`)).runs[0]?.status).toBe('finished');
  await page.goto('/#/workflows');
  await page.getByRole('button', { name: 'Delete Delete me' }).click();
  const dialog = page.getByRole('dialog', { name: /Delete Delete me\?/ });
  await expect(dialog).toContainText('1 run');
  await expect(dialog).toContainText('cannot be undone');
  await dialog.getByRole('button', { name: 'Delete workflow' }).click();
  await expect(page.getByRole('button', { name: 'Delete Delete me' })).toHaveCount(0);
  expect((await page.request.get(`/api/workflows/${id}`, { headers: (await import('./token.ts')).signedIn() })).status()).toBe(404);
});

test('the builder menu deletes the open workflow and returns to the list', async ({ page }) => {
  const id = await seed(page, 'From the builder', chain([set('one', 'a', '"1"')]));
  await open(page, id);
  await page.getByRole('button', { name: 'Workflow menu' }).click();
  await page.locator('[data-delete-workflow]').click();
  await page.getByRole('button', { name: 'Delete workflow' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Workflows' })).toBeVisible();
});
