import fs from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };

type Json = Record<string, any>;

async function mock(page: Page, onlySteps = false): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const projectId = ((await r.json()) as { project: { id: string } }).project.id;
  const at = new Date().toISOString();
  let seq = 0;
  const ev = (e: Json) => ({ seq: ++seq, at, turn: 1, ...e });
  const tool = (id: string, name: string, summary: string, output: string) => [
    ev({ kind: 'tool', phase: 'call', toolId: id, name, summary }),
    ev({ kind: 'tool', phase: 'result', toolId: id, name: '', summary: '', output }),
  ];
  const reads = Array.from({ length: 30 }, (_, i) => tool(`r${i}`, i % 6 === 5 ? 'Grep' : 'Read', `src/file${i}.ts`, `contents ${i}`)).flat();
  const events = [ev({ kind: 'prompt', text: 'Survey the code' }), ...reads, ...tool('w1', 'Edit', 'src/round.ts', 'edited'), ev({ kind: 'text', text: 'All done.' }), ev({ kind: 'result', ok: true, subtype: 'success', turns: 2 })];
  const base = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0 };
  const session = { ...base, id: 'dense', title: 'Survey the code', status: 'completed', providerSessionId: 'p-0123456789abcdef0123456789abcdef0123456789abcdef', mode: 'default', requestedModel: 'sonnet', observedModel: 'claude-sonnet-5-5', events };
  const { events: _e, ...summary } = session;
  const flow = { ...summary, id: 'flow', title: 'Workflow step prd', unattended: true, origin: 'workflow' };
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: onlySteps ? [flow] : [summary, flow] } }));
  await page.route(/\/api\/sessions\/dense$/, async (route) => {
    const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
    await route.fulfill({ json: { session, provider: health.providers.find((p: Json) => p.id === 'claude') ?? null } });
  });
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  return projectId;
}

test('a run of reads folds into one line, a write stays visible, and a result opens from its row', async ({ page }) => {
  const id = await mock(page);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Survey the code/ }).first().click();
  await page.locator('summary', { hasText: 'Worked' }).click();
  const run = page.getByRole('button', { name: /Read 25 files · searched 5 times/ });
  await expect(run).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('src/file0.ts')).toHaveCount(0);
  const write = page.getByRole('button', { name: /Edit.*round\.ts/ });
  await expect(write).toBeVisible();
  await write.click();
  await expect(page.getByLabel('Result')).toContainText('edited');
  await run.click();
  await expect(run).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('src/file0.ts')).toBeVisible();
});

for (const [name, size] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]] as const) {
  test(`Details stacks label over value without breaking the provider id at ${name} width`, async ({ page }) => {
    await page.setViewportSize(size);
    const id = await mock(page);
    await page.goto(`/#/sessions/${id}`);
    await page.getByRole('button', { name: 'Details' }).click();
    const panel = page.getByRole('complementary', { name: 'Chat details' });
    for (const g of ['Agent', 'Spend', 'Timing']) await expect(panel.getByRole('region', { name: g })).toBeVisible();
    const idEl = panel.getByTitle(/^p-0123/);
    const box = await idEl.boundingBox();
    expect(box!.height).toBeLessThan(24);
    expect((await panel.boundingBox())!.x + (await panel.boundingBox())!.width).toBeLessThanOrEqual(size.width);
    await expect(panel.getByRole('button', { name: 'Copy agent chat id' })).toBeVisible();
  });
}

test('a workflow-step session is labelled as coming from a workflow', async ({ page }) => {
  const id = await mock(page);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('switch', { name: /^Workflow steps/ }).click();
  await expect(page.getByRole('button', { name: /Workflow step prd/ })).toContainText('from a workflow');
});

test('a project whose only chats are workflow steps still offers them, so the Chats count is never a dead end', async ({ page }) => {
  await mock(page, true);
  await page.goto('/#/sessions');
  const show = page.getByRole('group', { name: 'Show' });
  for (const f of [/^All/, /^Needs me/, /^Running/, /^Stopped/]) await expect(show.getByRole('button', { name: f })).toBeVisible();
  await expect(page.getByRole('switch', { name: /^Workflow steps/ })).toBeVisible();
  await show.getByRole('button', { name: /^Stopped/ }).click();
  await expect(page.getByText(/^No chat stopped./)).toBeVisible();
  await show.getByRole('button', { name: /^All/ }).click();
  await page.getByRole('switch', { name: /^Workflow steps/ }).click();
  await expect(page.getByRole('button', { name: /Workflow step prd/ })).toBeVisible();
});
