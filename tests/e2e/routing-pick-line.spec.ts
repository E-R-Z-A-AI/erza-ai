import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { openOptions } from './project.ts';
import { programsFound } from './health.ts';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };

const executor = (profileId: string, model: string, tier: string) => ({ profileId, runtime: 'claude', model, tier, effortProfile: 'light', personaId: null, payer: 'api' });
const decision = (over: Record<string, unknown> = {}) => {
  const haiku = executor('claude:haiku', 'claude-haiku-5-5', 'light');
  const routing = {
    id: 'd1', at: new Date().toISOString(), mode: 'on', policy: 'x', source: 'chat',
    read: { kind: 'question', kindWhy: 'it starts with "how"', domain: null, size: 'S', sizeWhy: 'the request is 30 characters long', critical: false, risk: [], decidedBy: 'rules' },
    floor: 'light', target: 'light', chosen: haiku, picked: haiku, legacy: { ...executor('claude', 'claude-fable-5-2', 'frontier'), model: 'claude-fable-5-2' },
    reason: 'This reads as question work, size S. It needs light.', factors: [{ code: 'kind', text: 'k' }, { code: 'table', text: 'The work table puts question work of size S at light.' }],
    skipped: [{ profileId: 'claude:opus', label: 'Claude Code · Opus 5.5', code: 'below-floor', reason: 'it is strong, and this work needs light or above' }],
    estimate: { usd: 0.1, lowUsd: 0.05, highUsd: 0.2, legacyUsd: 0.8, basis: 'policy-table' }, alternatives: { up: null, down: null }, needsPerson: null,
    attempt: 1, pinned: false, belowFloor: false, label: 'Claude Code · Haiku 5.5', tierLabel: 'light', effort: 'light', ...over,
  };
  return { agentId: 'claude', label: 'Claude Code · Haiku 5.5', kind: 'question', reason: routing.reason, skipped: [], routing };
};

async function open(page: Page, routing: ReturnType<typeof decision>, failFirst = 0) {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const id = ((await r.json()) as { project: { id: string } }).project.id;
  let failures = failFirst;
  await page.route('**/api/agents/auto', (route) => (failures-- > 0 ? route.abort('connectionrefused') : route.fulfill({ json: { decision: routing } })));
  await programsFound(page);
  await page.goto(`/#/work/${id}`);
  await expect(page.getByRole('heading', { name: 'Board', level: 1 })).toBeVisible();
  await page.goto('/#/sessions');
  const chat = page.getByRole('region', { name: 'New chat' });
  await openOptions(page);
  await chat.getByRole('button', { name: /^Agent:/ }).click();
  await page.getByRole('dialog', { name: 'Agent' }).getByRole('radio', { name: /^Auto/ }).click();
  await chat.getByPlaceholder('Describe a task or ask a question').fill('how does the rounding helper work?');
  return chat;
}

test('the composer shows the routed pick with model, effort, reason and estimate, and Why lists what was read, the rules and who was skipped', async ({ page }) => {
  const chat = await open(page, decision());
  const line = chat.getByRole('status').filter({ hasText: /^Auto: / });
  await expect(line).toContainText('claude-haiku-5-5');
  await expect(line).toContainText('light effort');
  await expect(line).toContainText('About $0.05 to $0.20.');
  await expect(line).toContainText('would cost about 8.0x more');
  await line.getByText('Why', { exact: true }).click();
  await expect(line.getByText(/^Read: question work/)).toBeVisible();
  await expect(line.getByText('The work table puts question work of size S at light.')).toBeVisible();
  await expect(line.getByText(/^Below the floor: .*Opus 5\.5/)).toBeVisible();
});

test('Auto decides again by itself once ERZA answers after a failed try', async ({ page }) => {
  const chat = await open(page, decision(), 1);
  const line = chat.getByRole('status').filter({ hasText: /Auto/ });
  await expect(line).toContainText('Auto: ', { timeout: 30_000 });
  await expect(line).not.toContainText('could not decide');
});

test('an unknown cost reads cost unknown, never zero', async ({ page }) => {
  const d = decision();
  d.routing.estimate = { usd: null, lowUsd: null, highUsd: null, legacyUsd: null, basis: 'unknown' } as never;
  const chat = await open(page, d);
  await expect(chat.getByRole('status').filter({ hasText: /^Auto: / })).toContainText('Cost unknown.');
});

test('a pick above the ask tier replaces the wait with one explicit button', async ({ page }) => {
  const chat = await open(page, decision({ needsPerson: 'above-ask-tier', tierLabel: 'frontier' }));
  await expect(chat.getByRole('button', { name: /^Use frontier for this \(about \$0\.10\)$/ })).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Send' })).toBeDisabled();
  await chat.getByRole('button', { name: /^Use frontier/ }).click();
  await expect(chat.getByRole('button', { name: /^Use frontier/ })).toHaveCount(0);
});

test('choosing another agent changes the line to You chose', async ({ page }) => {
  const chat = await open(page, decision());
  await openOptions(page);
  await chat.getByRole('button', { name: /^Agent:/ }).click();
  await page.getByRole('dialog', { name: 'Agent' }).getByRole('radio').nth(1).click();
  await expect(chat.getByRole('status').filter({ hasText: /^You chose / })).toContainText('Auto would use');
});

test('the routing line has no horizontal scroll at 360 px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const chat = await open(page, decision());
  await expect(chat.getByRole('status').filter({ hasText: /^Auto: / })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('Always use this asks first, naming the project and the kind, then saves a project preference', async ({ page, request }) => {
  const chat = await open(page, decision());
  await chat.getByRole('button', { name: 'Always use this for question work here' }).click();
  await expect(chat.getByText(/^Prefer Claude Code · Haiku 5\.5 for question work in /)).toBeVisible();
  await chat.getByRole('button', { name: 'Yes, always' }).click();
  await expect(chat.getByText(/^Saved: .* is preferred for question work in /)).toBeVisible();
  const list = (await (await request.get('/api/projects', { headers: signedIn() })).json()) as { projects: { id: string }[] };
  for (const p of list.projects) await request.delete(`/api/routing/policy/projects/${p.id}`, { headers: signedIn() });
});
