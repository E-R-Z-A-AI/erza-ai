import { expect, test } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { call, chain, inspector, node, open, openSteps, palette, seed, set, text } from './workflow-support.ts';

const errors: string[] = [];
test.beforeEach(({ page }) => { page.on('pageerror', (e) => errors.push(e.message)); });
test.afterAll(() => { expect(errors).toEqual([]); });

const withModel = (): WorkflowDefinition => {
  const def = chain([set('one', 'a', '"1"')]);
  def.state.out = { schema: text, reducer: 'last' };
  def.nodes.splice(2, 0, { id: 'ask', type: 'model.call', config: { profileId: 'local:provider-e5a75cf0-1234:qwen3', prompt: 'hi', output: 'out' } }, { id: 'think', type: 'agent.loop', config: { profileId: 'p', prompt: 'x', tools: [], output: 'out' } } as never);
  def.edges = [{ from: 'start', fromPort: 'next', to: 'one', toPort: 'in' }, { from: 'one', fromPort: 'next', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'next', to: 'think', toPort: 'in' }, { from: 'think', fromPort: 'next', to: 'end', toPort: 'in' }];
  return def;
};

test.describe('builder pieces from the live test', () => {
  test.describe.configure({ timeout: 120_000 });

  test('a model step hides the files it must produce and shows a readable model; the done-when line has room; the agent tabs wrap', async ({ page }) => {
    const id = await seed(page, 'Live fixes', withModel());
    await open(page, id, 'ask');
    await expect(inspector(page).locator('[data-field="expects-files"]')).toHaveCount(0);
    await expect(inspector(page).locator('[data-field="expects-state"]')).toBeVisible();
    await expect(inspector(page).locator('[data-field="profileId"] option:checked')).toHaveText('qwen3');

    await open(page, id, 'think');
    const tabs = inspector(page).getByRole('tablist', { name: 'Agent settings' });
    const box = (await tabs.boundingBox())!;
    for (const t of await tabs.getByRole('tab').all()) {
      const b = (await t.boundingBox())!;
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width + 1);
    }
    const done = inspector(page).locator('[data-field="done-when"]');
    await done.scrollIntoViewIfNeeded();
    expect((await done.boundingBox())!.height).toBeGreaterThanOrEqual(80);
    await page.screenshot({ path: 'tests/.acc-test/live-fixes-agent.png' });
  });

  test('a workflow whose steps are all piled at one point is laid out when opened, and Tidy up lays it out again', async ({ page }) => {
    const def = chain([set('one', 'a', '"1"'), set('two', 'b', '"2"')]);
    const made = await call(page, 'post', '/api/workflows', { name: 'Piled' });
    const id: string = made.workflow.id;
    await call(page, 'put', `/api/workflows/${id}/draft`, { revision: made.draft.revision, definition: def, layout: { nodes: Object.fromEntries(def.nodes.map((n) => [n.id, { x: 0, y: 0 }])) } });
    await open(page, id);
    const xs = async () => Promise.all(['start', 'one', 'two', 'end'].map(async (n) => (await node(page, n).boundingBox())!.x));
    const laid = await xs();
    expect(new Set(laid).size).toBe(4);
    expect([...laid].sort((a, b) => a - b)).toEqual(laid);
    await page.getByRole('button', { name: 'Tidy up' }).click();
    expect(new Set(await xs()).size).toBe(4);
  });

  test('palette names wrap instead of being cut', async ({ page }) => {
    const id = await seed(page, 'Palette', chain([set('one', 'a', '"1"')]));
    await open(page, id);
    await openSteps(page);
    for (const name of await palette(page).locator('button[data-step] > span:last-child').all()) {
      expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
  });
});
