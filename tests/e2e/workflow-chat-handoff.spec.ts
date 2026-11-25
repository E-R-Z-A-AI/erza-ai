import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { call, inspector, node, open, seed, set, sideways } from './workflow-support.ts';

const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });
const handedOff: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
  state: { chat: { schema: { type: 'array' }, reducer: 'last' }, last: { schema: { type: 'string' }, reducer: 'last' } },
  nodes: [
    { id: 'start', type: 'trigger.chat', config: { reply: 'last' } }, { id: 'staff', type: 'chat.handoff', config: { history: 'chat' } },
    set('back', 'last', '"staff ended"'), set('late', 'last', '"nobody answered"'), { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [edge('start', 'staff'), edge('staff', 'back', 'back'), edge('staff', 'late', 'timeout'), edge('staff', 'late', 'unavailable'), edge('back', 'end'), edge('late', 'end')],
};

// The panel stays open after a run, so only the first round opens it.
async function handedToStaff(page: Page, id: string, opened = false): Promise<string> {
  if (!opened) {
    await open(page, id);
    await page.getByRole('button', { name: 'Test', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.locator('[data-run-status="waiting"]')).toHaveText('Handed to staff');
  const runs = (await call(page, 'get', '/api/workflow-runs')).runs as { id: string; workflowId: string; status: string }[];
  return runs.find((r) => r.workflowId === id && r.status === 'waiting')!.id;
}

const lastOf = async (page: Page, runId: string) => (await call(page, 'get', `/api/workflow-runs/${runId}`)).run.values.last as string;

test('AC-40: in the test panel Staff ends takes back and Nobody answers takes timeout', async ({ page }) => {
  const id = await seed(page, 'Hand to staff', handedOff, true);
  const first = await handedToStaff(page, id);
  await page.getByRole('button', { name: 'Staff ends' }).click();
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
  await expect(node(page, 'back').locator('[data-run-state="done"]')).toBeVisible();
  expect(await lastOf(page, first)).toBe('staff ended');

  const second = await handedToStaff(page, id, true);
  await page.getByRole('button', { name: 'Nobody answers' }).click();
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
  await expect(node(page, 'late').locator('[data-run-state="done"]')).toBeVisible();
  expect(await lastOf(page, second)).toBe('nobody answered');
});

test('AC-40: at 390px the handoff choice fits without sideways scroll and works from the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await seed(page, 'Hand to staff narrow', handedOff, true);
  const run = await handedToStaff(page, id);
  const ends = page.getByRole('button', { name: 'Staff ends' });
  const nobody = page.getByRole('button', { name: 'Nobody answers' });
  for (const b of [ends, nobody]) {
    await expect(b).toBeInViewport();
    const box = (await b.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    expect(box.height).toBeGreaterThanOrEqual(24);
  }
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await ends.focus();
  await page.keyboard.press('Tab');
  await expect(nobody).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-run-status="finished"]')).toBeVisible();
  expect(await lastOf(page, run)).toBe('nobody answered');
});

test('the export of a handoff workflow keeps the Telegram box, names the need inline, and ticking it clears the need without a failed request', async ({ page }) => {
  const failed: string[] = [];
  page.on('response', (r) => { if (r.url().includes('/export-preview') && !r.ok()) failed.push(`${r.status()} ${r.url()}`); });
  page.on('console', (m) => { if (m.type() === 'error') failed.push(m.text()); });
  const id = await seed(page, 'Hand to staff export', handedOff, true);
  await open(page, id);
  await page.getByRole('button', { name: 'Export' }).click();
  const chat = page.getByRole('dialog', { name: /Export/ }).locator('[data-chat-delivery]');
  const need = chat.getByText(/Step "staff" hands the conversation to staff.*tick Telegram to export/);
  await expect(need).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export to folder' })).toBeDisabled();
  const previewed = page.waitForResponse((r) => r.url().includes('/export-preview') && r.request().postDataJSON()?.telegram === true);
  await chat.getByLabel(/Also answer on the client's own Telegram bot/).check();
  expect((await previewed).status()).toBe(200);
  await expect(need).toHaveCount(0);
  await expect(chat.getByText(/at least 10 eval cases/)).toBeVisible();
  expect(failed).toEqual([]);
});

test('the handoff step asks for no files, and at 390px its step shows on the canvas above the details sheet', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = await seed(page, 'Hand to staff phone', handedOff, true);
  await open(page, id, 'staff');
  await expect(inspector(page)).toBeVisible();
  await expect(inspector(page).locator('[data-field="expects-files"]')).toHaveCount(0);
  await expect(inspector(page).locator('[data-field="expects-state"]')).toHaveCount(1);
  const sheet = (await page.getByRole('complementary', { name: 'Properties and problems' }).boundingBox())!;
  await expect(node(page, 'staff')).toBeInViewport({ ratio: 0.99 });
  const step = (await node(page, 'staff').boundingBox())!;
  expect(step.y + step.height).toBeLessThanOrEqual(sheet.y);
});

test('the canvas ports and nodes meet the 24px target size at the opening zoom, and port names stay readable beside them', async ({ page }) => {
  const id = await seed(page, 'Hand to staff targets', handedOff, true);
  await open(page, id);
  await expect(node(page, 'staff')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withRules(['target-size']).include('[data-canvas]').analyze();
  expect(violations.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')} ${n.failureSummary}`))).toEqual([]);
  const label = (await node(page, 'staff').locator('[data-port-label="timeout"]').boundingBox())!;
  const port = (await node(page, 'staff').locator('[data-handleid="timeout"]').boundingBox())!;
  expect(label.x + label.width).toBeLessThanOrEqual(port.x);
});

test.describe('touch', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the handoff step passes axe target size under a finger and its ports are 44px', async ({ page }) => {
    const id = await seed(page, 'Hand to staff touch', handedOff, true);
    await open(page, id, 'staff');
    await expect(node(page, 'staff')).toBeVisible();
    await page.waitForTimeout(500);
    const { violations } = await new AxeBuilder({ page }).withRules(['target-size']).analyze();
    expect(violations.flatMap((v) => v.nodes.map((n) => n.target.join(' ')))).toEqual([]);
    for (const l of await node(page, 'staff').locator('.wf-target').all()) {
      const b = (await l.boundingBox())!;
      expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(43.5);
    }
  });
});
