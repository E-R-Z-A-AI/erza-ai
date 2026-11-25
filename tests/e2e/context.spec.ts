import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// The context chip, the mid-turn warning and Compact, against the real bridge with session data routed in flight.
const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };
type Json = Record<string, any>;

test.describe.configure({ mode: 'serial' });

async function register(page: Page, folder: string): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: folder } });
  return ((await r.json()) as { project: { id: string } }).project.id;
}

const at = new Date().toISOString();
const WINDOW = 200_000;
let seq = 0;
const ev = (turn: number, e: Json) => ({ seq: ++seq, at, turn, ...e });
const turnOf = (n: number, share: number) => [
  ev(n, { kind: 'prompt', text: `Request ${n}` }),
  ev(n, { kind: 'text', text: `Answer ${n}` }),
  ev(n, { kind: 'result', ok: true, subtype: 'success', context: { used: share * WINDOW, window: WINDOW } }),
];

async function mock(page: Page, projectId: string, opts: { events: () => Json[]; status: string; compact: boolean; blockCompact?: boolean; stream?: Json[]; contextFull?: number }) {
  const base = { id: 'ctx', title: 'Long refactor', provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 2, droppedEvents: 0, lastResult: null, pendingApprovals: 0, providerSessionId: 'p-ctx', mode: 'default' };
  const session = () => ({ ...base, status: opts.status, events: opts.events(), ...(opts.contextFull ? { contextFull: opts.contextFull } : {}) });
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [(({ events, ...s }) => s)(session())] } }));
  await page.route(/\/api\/sessions\/ctx$/, async (route) => {
    try {
      const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
      const claude = health.providers.find((p: Json) => p.id === 'claude');
      await route.fulfill({ json: { session: session(), provider: { ...claude, capabilities: { ...claude.capabilities, compact: opts.compact } } } });
    } catch { /* a request the page dropped while it was in flight */ }
  });
  await page.route(/\/api\/sessions\/ctx\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: (opts.stream ?? []).map((e) => JSON.stringify(e)).join('\n') + (opts.stream ? '\n' : '') }));
  if (opts.blockCompact) {
    await page.route(/\/api\/health$/, async (route) => {
      const json = await (await route.fetch()).json();
      await route.fulfill({ json: { ...json, limits: { ...json.limits, handoffBlockCompact: true } } });
    });
  }
}

const session = (page: Page) => page.getByRole('region', { name: 'Chat', exact: true });
const chip = (page: Page) => session(page).getByText(/^context \d+%$/);

test('the chip rises across two turns and turns to the warning tone at the threshold', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  seq = 0;
  let second = false;
  const first = turnOf(1, 0.4);
  const both = [...first, ...turnOf(2, 0.75)];
  await mock(page, id, { events: () => (second ? both : first), status: 'completed', compact: true });
  await page.route(/\/api\/sessions\/ctx\/continue$/, async (route) => { second = true; await route.fulfill({ status: 202, json: { session: { id: 'ctx', events: [] } } }); });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Long refactor/ }).click();
  await expect(chip(page)).toHaveText('context 40%');
  await expect(chip(page)).not.toHaveClass(/text-warn/);

  const box = session(page).getByRole('form', { name: 'Message' }).locator('textarea');
  await box.fill('keep going');
  await box.press('Enter');
  await expect(chip(page)).toHaveText('context 75%');
  await expect(chip(page)).toHaveClass(/text-warn/);
});

test('a turn that crosses the threshold shows one warning while it runs', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  seq = 0;
  const events = [...turnOf(1, 0.4), ev(2, { kind: 'prompt', text: 'Request 2' })];
  const readings = [ev(2, { kind: 'context', used: 0.71 * WINDOW, window: WINDOW }), ev(2, { kind: 'context', used: 0.74 * WINDOW, window: WINDOW }), ev(2, { kind: 'context', used: 0.78 * WINDOW, window: WINDOW })];
  let streamed = false;
  await mock(page, id, { events: () => (streamed ? [...events, ...readings] : events), status: 'running', compact: true, stream: readings });
  await page.route(/\/api\/sessions\/ctx\/stream/, (route) => { streamed = true; return route.fallback(); });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Long refactor/ }).click();
  await expect(session(page).getByText('The context is 78% full')).toHaveCount(1);
  await expect(session(page).getByText(/continue in a fresh chat so nothing the agent was told is lost/)).toHaveCount(1);
  await expect(chip(page)).toHaveClass(/text-warn/);
});

test('Compact is absent where the runtime cannot do it, and disabled with its reason while compaction is blocked', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  seq = 0;
  const events = turnOf(1, 0.8);
  await mock(page, id, { events: () => events, status: 'completed', compact: false, contextFull: 0.8 });
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Long refactor/ }).click();
  await expect(session(page).getByRole('button', { name: 'Continue in a fresh chat' })).toBeVisible();
  await expect(session(page).getByRole('button', { name: 'Compact' })).toHaveCount(0);
  await expect(chip(page)).toHaveAttribute('title', /cannot compact a chat from here/);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mock(page, id, { events: () => events, status: 'completed', compact: true, blockCompact: true, contextFull: 0.8 });
  await page.reload();
  await page.getByRole('button', { name: /Long refactor/ }).click();
  const compact = session(page).getByRole('button', { name: 'Compact' });
  await expect(compact).toBeDisabled();
  await expect(compact).toHaveAttribute('title', /Compacting is turned off in settings/);
});

test('Compact asks the bridge to compact when the runtime can', async ({ page }) => {
  const id = await register(page, fixtures().rich);
  seq = 0;
  const events = turnOf(1, 0.8);
  await mock(page, id, { events: () => events, status: 'completed', compact: true, contextFull: 0.8 });
  const asked = page.waitForRequest((r) => r.url().endsWith('/api/sessions/ctx/compact') && r.method() === 'POST');
  await page.route(/\/api\/sessions\/ctx\/compact$/, (route) => route.fulfill({ status: 202, json: { session: { id: 'ctx', events: [] } } }));
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Long refactor/ }).click();
  await session(page).getByRole('button', { name: 'Compact' }).click();
  await asked;
});

test('the threshold is a labelled setting in the sessions group', async ({ page }) => {
  await page.goto('/#/settings');
  await expect(page.getByText('Suggest a fresh chat when the context is this full').first()).toBeVisible();
});
