import { expect, test } from '@playwright/test';

const KINDS = ['approval', 'session', 'memory', 'proposal', 'background', 'skill', 'schedule', 'health', 'copy', 'card', 'note'];

const card = (n: number) => ({
  runId: `run-${n}`, interruptId: `int-${n}`, workflowId: 'wf', workflowName: `Flow ${n}`, step: 'Ask', question: `Send report ${n}?`, why: 'The workflow stops at this step until you decide.', preview: '',
  onApprove: 'The workflow continues on its Approved path.', onReject: 'The workflow takes its Rejected path.', risk: null, dueAt: null, since: `2026-01-0${n}T10:00:00.000Z`, canNote: true, remember: null,
});
const item = (n: number) => {
  const a = card(n);
  const path = `/api/workflow-runs/${a.runId}/interrupts/${a.interruptId}`;
  return {
    id: `workflow-approval:${a.interruptId}`, kind: 'approval', projectId: null, projectName: null, title: `${a.workflowName}: ${a.step}`, detail: a.question, since: a.since, tone: 'warn',
    open: { label: 'Open the run', view: 'workflows', projectId: null, workflowId: a.workflowId, focus: a.runId },
    action: { label: 'Approve', done: 'Approved', method: 'POST', path, body: { decision: 'approve' } },
    dismiss: { label: 'Reject', done: 'Rejected', method: 'POST', path, body: { decision: 'reject' } }, approval: a,
  };
};

test('Load more reads the next page of approvals after the newest one shown, adds them, and goes away at the end', async ({ page }) => {
  const asked: string[] = [];
  await page.route('**/api/inbox', (route) => route.fulfill({
    json: { items: [item(1)], counts: Object.fromEntries(KINDS.map((k) => [k, k === 'approval' ? 1 : 0])), total: 1, unavailable: [], moreApprovals: true },
  }));
  await page.route('**/api/workflow-approvals**', (route) => {
    const after = new URL(route.request().url()).searchParams.get('after') ?? '';
    asked.push(after);
    return route.fulfill({ json: after.endsWith('int-1') ? { approvals: [card(2)], next: `${card(2).since}|int-2` } : { approvals: [card(3)], next: null } });
  });
  await page.goto('/#/inbox');
  await expect(page.getByText('Send report 1?').first()).toBeVisible();
  const more = page.getByRole('button', { name: 'Load more decisions' });
  await more.click();
  await expect(page.getByText('Send report 2?').first()).toBeVisible();
  await more.click();
  await expect(page.getByText('Send report 3?').first()).toBeVisible();
  await expect(more).toHaveCount(0);
  expect(asked).toEqual([`${card(1).since}|int-1`, `${card(2).since}|int-2`]);
  await expect(page.getByText('Send report 1?').first()).toBeVisible();
});

test('without a full first page there is no Load more', async ({ page }) => {
  await page.route('**/api/inbox', (route) => route.fulfill({
    json: { items: [item(1)], counts: Object.fromEntries(KINDS.map((k) => [k, k === 'approval' ? 1 : 0])), total: 1, unavailable: [] },
  }));
  await page.goto('/#/inbox');
  await expect(page.getByText('Send report 1?').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Load more decisions' })).toHaveCount(0);
});

test('a chat approval the Inbox does not answer in one click is sent only on the second click', async ({ page }) => {
  const sent: string[] = [];
  const path = '/api/sessions/s1/approvals/a1';
  const ask = {
    id: 'approval:s1:a1', kind: 'approval', projectId: null, projectName: null, title: 'Workflow step review', detail: 'Allowing it takes a second click. The agent wants to use an outside tool: npm test', since: '2026-01-01T10:00:00.000Z', tone: 'warn',
    open: { label: 'Open chat', view: 'sessions', projectId: null, sessionId: 's1' },
    action: { label: 'Allow', done: 'Allowed', method: 'POST', path, body: { decision: 'allow' }, confirm: true },
    dismiss: { label: 'Deny', done: 'Denied', method: 'POST', path, body: { decision: 'deny' } },
  };
  await page.route('**/api/inbox', (route) => route.fulfill({ json: { items: [ask], counts: Object.fromEntries(KINDS.map((k) => [k, k === 'approval' ? 1 : 0])), total: 1, unavailable: [] } }));
  await page.route(`**${path}`, (route) => { sent.push(route.request().postData() ?? ''); return route.fulfill({ json: { ok: true } }); });
  await page.goto('/#/inbox');
  const row = page.getByRole('listitem').filter({ hasText: 'Workflow step review' });
  await row.getByRole('button', { name: /^Allow/ }).click();
  await expect(row.getByRole('button', { name: /^Confirm: Allow/ })).toBeVisible();
  expect(sent).toEqual([]);
  await row.getByRole('button', { name: /^Confirm: Allow/ }).click();
  await expect(page.getByText('Allowed', { exact: true })).toBeVisible();
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(1);
});
