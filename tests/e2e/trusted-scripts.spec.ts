import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };
type Json = Record<string, any>;

async function register(page: Page): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const id = ((await r.json()) as { project: { id: string } }).project.id;
  const { sessions } = (await (await page.request.get(`/api/sessions?projectId=${id}`, { headers: signedIn() })).json()) as { sessions: { id: string }[] };
  for (const s of sessions) await page.request.delete(`/api/sessions/${s.id}`, { headers: signedIn() });
  return id;
}

test('trusting a project for agent scripts is a deliberate toggle, saved and audited', async ({ page }) => {
  const id = await register(page);
  await page.goto(`/#/sessions/${id}`);
  await page.getByRole('region', { name: 'New chat' }).getByRole('button', { name: 'Options' }).click();
  const approvals = page.locator('details', { has: page.locator('summary', { hasText: /^Approvals/ }) });
  await approvals.locator('summary').click();
  const box = approvals.getByRole('checkbox', { name: /Trust agent scripts in this project/ });
  await expect(box).not.toBeChecked();
  await expect(approvals).toContainText('still refuse or ask');
  await box.click();
  await expect(approvals.getByText('Trust agent scripts in this project?')).toBeVisible();
  await approvals.getByRole('button', { name: 'Keep asking' }).click();
  await expect(box).not.toBeChecked();
  await box.click();
  await approvals.getByRole('button', { name: 'Trust agent scripts', exact: true }).click();
  await expect(box).toBeChecked();
  const read = async () => ((await (await page.request.get('/api/projects', { headers: signedIn() })).json()) as { projects: Json[] }).projects.find((p) => p.id === id)!;
  expect((await read()).trustedScripts).toBe(true);
  await box.click();
  await expect(box).not.toBeChecked();
  expect((await read()).trustedScripts).toBeUndefined();
});

test('a soft danger approval offers its kind for the session, and a hard one offers nothing of the sort', async ({ page }) => {
  const projectId = await register(page);
  const at = new Date().toISOString();
  const ev = (seq: number, e: Json) => ({ seq, at, turn: 1, ...e });
  const kind = 'runs a script it wrote in the same command';
  const events = [
    ev(1, { kind: 'prompt', text: 'Tidy up' }),
    ev(2, { kind: 'approval', approvalId: 'soft', tool: 'Bash', summary: 'python a.py', state: 'pending', tier: 'shell', danger: kind, scope: 'session', reason: `this kind of command (${kind})` }),
    ev(3, { kind: 'approval', approvalId: 'hard', tool: 'Bash', summary: 'echo hi > a.sh; sh a.sh; rm -rf build', state: 'pending', tier: 'shell', danger: `recursive delete, ${kind}` }),
  ];
  const base = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 2 };
  const session = { ...base, id: 'gate', title: 'Tidy up', status: 'awaiting-approval', providerSessionId: 'p-gate', mode: 'default', events };
  const { events: _e, ...summary } = session;
  const decisions: Json[] = [];
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [summary] } }));
  await page.route(/\/api\/sessions\/gate$/, async (route) => {
    const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
    await route.fulfill({ json: { session, provider: health.providers.find((p: Json) => p.id === 'claude') ?? null } });
  });
  await page.route(/\/api\/sessions\/gate\/approvals\/soft$/, async (route) => { decisions.push(route.request().postDataJSON()); await route.fulfill({ json: { ok: true } }); });
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  await page.goto(`/#/sessions/${projectId}`);
  await page.getByRole('button', { name: /Tidy up/ }).first().click();

  const soft = page.getByRole('group', { name: 'The agent wants to run a command' }).filter({ hasText: 'python a.py' });
  await expect(soft.getByRole('button', { name: 'Allow this kind for the rest of this chat' })).toBeVisible();
  const hard = page.getByRole('group', { name: 'The agent wants to run a command' }).filter({ hasText: 'rm -rf build' });
  await expect(hard.getByRole('button', { name: 'Allow', exact: true })).toBeVisible();
  await expect(hard.getByRole('button', { name: /for the rest of this chat|for this chat/ })).toHaveCount(0);
  await soft.getByRole('button', { name: 'Allow this kind for the rest of this chat' }).click();
  await expect.poll(() => decisions).toEqual([{ decision: 'allow-session' }]);
});
