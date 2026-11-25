import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };

type Json = Record<string, any>;

async function mock(page: Page): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const projectId = ((await r.json()) as { project: { id: string } }).project.id;
  const at = new Date().toISOString();
  let seq = 0;
  const ev = (e: Json) => ({ seq: ++seq, at, turn: 1, ...e });
  const step = (i: number) => [
    ev({ kind: 'tool', phase: 'call', toolId: `t${i}`, name: 'Bash', summary: `npm run step${i}` }),
    ev({ kind: 'approval', approvalId: `a${i}`, tool: 'Bash', summary: `npm run step${i}`, state: 'allowed', decidedBy: i % 2 ? 'rule' : 'policy', reason: 'Allowed by your policy for execute.', tier: 'execute' }),
    ev({ kind: 'tool', phase: 'result', toolId: `t${i}`, name: '', summary: '', output: `ok ${i}` }),
  ];
  const events = [
    ev({ kind: 'prompt', text: 'Run the checks' }),
    ...Array.from({ length: 40 }, (_, i) => step(i)).flat(),
    ev({ kind: 'approval', approvalId: 'person', tool: 'Write', summary: 'src/answer.ts', state: 'allowed', reason: 'You allowed it.', tier: 'write' }),
    ev({ kind: 'text', text: 'All done.' }),
    ev({ kind: 'result', ok: true, subtype: 'success', turns: 2 }),
  ];
  const base = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0 };
  const session = { ...base, id: 'folded', title: 'Run the checks', status: 'completed', providerSessionId: 'p-0123456789abcdef0123456789abcdef0123456789abcdef', mode: 'default', requestedModel: 'sonnet', observedModel: 'claude-sonnet-5-5', events };
  const { events: _e, ...summary } = session;
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [summary] } }));
  await page.route(/\/api\/sessions\/folded$/, async (route) => {
    const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
    await route.fulfill({ json: { session, provider: health.providers.find((p: Json) => p.id === 'claude') ?? null } });
  });
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  return projectId;
}

test('allowed requests fold into their tool lines; one a person decided stays in the open', async ({ page }) => {
  const id = await mock(page);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('button', { name: /Run the checks/ }).first().click();
  await expect(page.getByText('Allowed', { exact: true })).toBeVisible();
  await expect(page.getByText('src/answer.ts')).toBeVisible();
  await expect(page.getByText(/Allowed by your (rule|policy):/)).toHaveCount(0);
  await page.locator('summary', { hasText: 'Worked' }).click();
  await expect(page.getByText('allowed by your rule')).toHaveCount(20);
  await expect(page.getByText('allowed by policy')).toHaveCount(20);
});

const approval = (n: number, dueAt: number) => ({
  id: `approval:wf:i${n}`, kind: 'approval', projectId: null, projectName: null, title: `Weekly note ${n}: ask`, detail: 'Send it?', since: new Date().toISOString(), tone: 'warn',
  open: { label: 'Open', view: 'inbox', projectId: null }, action: null, dismiss: null,
  approval: { runId: `r${n}`, interruptId: `i${n}`, workflowId: 'w1', workflowName: `Weekly note ${n}`, step: 'ask', stepType: 'human.approval', question: 'Send it?', why: 'It waits.', preview: '', onApprove: 'goes on', onReject: 'stops', risk: null, dueAt, since: new Date().toISOString(), canNote: false, remember: null },
});
const waiting = (dueAt: number, count = 1) => ({ items: Array.from({ length: count }, (_, i) => approval(i + 1, dueAt)), counts: { approval: count }, total: count, unavailable: [] });

const fakeNotifications = () => {
  const w = window as unknown as { __notes: string[] };
  w.__notes = [];
  class Fake { static permission = 'granted'; static requestPermission = async () => 'granted'; onclick: unknown; constructor(title: string) { w.__notes.push(title); } close() {} }
  (window as unknown as { Notification: unknown }).Notification = Fake;
  Object.defineProperty(document, 'hidden', { get: () => true });
  localStorage.setItem('acc-notify', 'on');
};
const notes = (page: Page) => page.evaluate(() => (window as unknown as { __notes: string[] }).__notes);

test('an approval raises one toast and a notification, reminds before it closes, and leaves the toast off the Inbox that shows its card', async ({ page }) => {
  const MIN = 60_000;
  await page.addInitScript(fakeNotifications);
  await page.clock.install({ time: Date.now() });
  const dueAt = Date.now() + 10 * MIN;
  await page.route(/\/api\/inbox$/, (route) => route.fulfill({ json: waiting(dueAt) }));
  await page.goto('/#/settings');

  const region = page.getByRole('region', { name: 'Notifications' });
  await expect(region.getByRole('status')).toHaveCount(1);
  await expect(region.getByRole('status')).toContainText('Waiting for your approval');
  await expect(region.getByRole('status')).toContainText('Weekly note 1: Ask for approval');
  expect(await notes(page)).toContain('Waiting for your approval');

  await page.clock.fastForward(8.5 * MIN);
  await expect(region.getByRole('status')).toHaveCount(1);
  await expect(region.getByRole('status')).toContainText('denied in about 2 minutes');
  expect(await notes(page)).toContain('Approval closing soon');

  await page.goto('/#/inbox');
  await expect(page.getByRole('article', { name: 'Send it?' })).toContainText(/Time left: \d+ min/);
  await expect(region.getByRole('status')).toHaveCount(0);
});

test('several approvals share one toast elsewhere and none on Home, which shows their cards', async ({ page }) => {
  await page.addInitScript(fakeNotifications);
  await page.route(/\/api\/inbox$/, (route) => route.fulfill({ json: waiting(Date.now() + 3_600_000, 3) }));
  await page.goto('/#/settings');
  const region = page.getByRole('region', { name: 'Notifications' });
  await expect(region.getByRole('status')).toHaveCount(1);
  await expect(region.getByRole('status')).toContainText('3 need you');
  await page.locator('body').press('?');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
  await expect(region.getByRole('status')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(region.getByRole('status')).toBeVisible();
  await page.goto('/#/home');
  await expect(page.getByText(/3 things need you/)).toBeVisible();
  await expect(region.getByRole('status')).toHaveCount(0);
});

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`the grouped approval notice sits above a chat's composer at ${size.width}px, clear of its send button`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.addInitScript(fakeNotifications);
    const id = await mock(page);
    await page.route(/\/api\/inbox$/, (route) => route.fulfill({ json: waiting(Date.now() + 3_600_000, 2) }));
    await page.goto(`/#/sessions/${id}/folded`);
    const notice = page.getByRole('region', { name: 'Notifications' }).getByRole('status');
    await expect(notice).toContainText('2 need you');
    const send = page.getByRole('button', { name: /^Send/ }).last();
    await expect(send).toBeVisible();
    expect(overlaps((await notice.boundingBox())!, (await send.boundingBox())!)).toBe(false);
  });
}

test('the Inbox never offers notifications over its action rows', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem('acc-notify-asked');
    (window as unknown as { Notification: unknown }).Notification = class { static permission = 'default'; static requestPermission = async () => 'default'; };
  });
  await page.route(/\/api\/inbox$/, (route) => route.fulfill({ json: waiting(Date.now() + 3_600_000, 2) }));
  await page.goto('/#/inbox');
  await expect(page.getByRole('article', { name: 'Send it?' }).first()).toBeVisible();
  await expect(page.getByRole('region', { name: 'Notifications' }).getByRole('status')).toHaveCount(0);
});
