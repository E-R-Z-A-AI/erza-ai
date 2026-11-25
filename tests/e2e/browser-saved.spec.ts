import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { BrowserProfileView, BrowserSessionView, BrowserSignInView, BrowserSiteRule } from '../../contracts/browser.ts';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };
const now = () => new Date().toISOString();

async function conversation(page: Page): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const projectId = ((await r.json()) as { project: { id: string } }).project.id;
  const at = now();
  const session = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, mode: 'default', id: 'live', title: 'Find a flight', status: 'running', providerSessionId: null, events: [{ seq: 1, at, turn: 1, kind: 'prompt', text: 'Find a flight' }] };
  const { events: _e, ...summary } = session;
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [summary] } }));
  await page.route(/\/api\/sessions\/live$/, (route) => route.fulfill({ json: { session, provider: null } }));
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  return projectId;
}

const opened = (projectId: string): BrowserSessionView => ({
  id: 'b1', projectId, owner: { kind: 'person', id: 'p' }, status: 'open', controller: 'agent', epoch: 1,
  tabs: [{ tabId: 't1', url: 'https://shop.example/', title: 'Shop', active: true }], viewport: { width: 1280, height: 800 },
  profile: { id: 'pr1', name: 'Work' }, authorityDomains: [], pending: null, refusals: [], mayControl: true, signingIn: true,
  files: [{ fileId: '11111111-1111-4111-8111-111111111111', name: 'invoice.pdf', mime: 'application/pdf', size: 20480 }],
  createdAt: now(), lastActiveAt: now(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
});

test('saved profiles, sign-ins and site rules: add, see presence only, remove, and open with a profile', async ({ page }) => {
  const projectId = await conversation(page);
  const profiles: BrowserProfileView[] = [{ id: 'pr1', projectId, name: 'Work', authorityDomains: ['shop.example'], bytes: 10, inUse: false, createdAt: now(), lastUsedAt: now(), expiresAt: now() }];
  const signIns: BrowserSignInView[] = [];
  const sites: BrowserSiteRule[] = [];
  const bodies: { method: string; body: any }[] = [];
  const started: any[] = [];
  const session = opened(projectId);

  await page.route(/\/api\/browser\/sessions(\?|$)/, async (route) => {
    const req = route.request();
    if (req.method() === 'POST') { started.push(req.postDataJSON()); return route.fulfill({ status: 201, json: session }); }
    return route.fulfill({ json: { sessions: [], max: 3, enabled: true, problem: null } });
  });
  await page.route(/\/api\/browser\/sessions\/[^/]+\/stream$/, (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: `retry: 3600000\n\ndata: ${JSON.stringify({ type: 'state', session })}\n\n` }));
  await page.route(/\/api\/browser\/sessions\/[^/]+\/actions/, (route) => route.fulfill({ json: { rows: [], next: null } }));
  await page.route(/\/browser\/profiles(\/|$)/, (route) => {
    const req = route.request();
    if (req.method() === 'POST') { const b = req.postDataJSON(); bodies.push({ method: 'POST', body: b }); const p = { ...profiles[0], id: 'pr2', name: b.name, authorityDomains: [] }; profiles.push(p); return route.fulfill({ status: 201, json: p }); }
    if (req.method() === 'DELETE') { profiles.splice(0, profiles.length); return route.fulfill({ status: 204, body: '' }); }
    return route.fulfill({ json: { profiles, max: 5 } });
  });
  await page.route(/\/browser\/sign-ins(\/|$)/, (route) => {
    const req = route.request();
    if (req.method() === 'POST') { const b = req.postDataJSON(); bodies.push({ method: 'POST', body: b }); signIns.push({ id: 's1', projectId, label: b.label, origin: b.origin, createdAt: now(), lastUsedAt: null }); return route.fulfill({ status: 201, json: signIns[0] }); }
    if (req.method() === 'DELETE') { signIns.splice(0, signIns.length); return route.fulfill({ status: 204, body: '' }); }
    return route.fulfill({ json: { signIns, max: 5, enabled: true, vault: true } });
  });
  await page.route(/\/browser\/sites(\/|$)/, (route) => {
    const req = route.request();
    if (req.method() === 'PUT') { const b = req.postDataJSON(); bodies.push({ method: 'PUT', body: b }); sites.push({ domain: decodeURIComponent(req.url().split('/').pop()!), decision: b.decision, by: 'person', at: now() }); return route.fulfill({ json: sites[0] }); }
    if (req.method() === 'DELETE') { sites.splice(0, sites.length); return route.fulfill({ status: 204, body: '' }); }
    return route.fulfill({ json: { sites, max: 5 } });
  });

  await page.goto(`/#/sessions/${projectId}/live`);
  await page.getByRole('button', { name: /^Browser/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Agent browser' });

  await dialog.getByLabel('Open with a saved profile').selectOption({ label: 'Work' });
  await dialog.getByRole('button', { name: 'Open a browser' }).click();
  await expect.poll(() => started).toEqual([{ projectId, profileId: 'pr1' }]);
  await expect(dialog.getByText('Using the saved profile')).toBeVisible();
  await expect(dialog.getByText('ERZA is typing a saved sign-in.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: /invoice\.pdf/ })).toHaveAttribute('href', '/api/files/11111111-1111-4111-8111-111111111111');

  await dialog.getByText('Saved profiles, sign-ins and site rules').click();
  await expect(dialog.getByRole('list', { name: 'Saved profiles' })).toContainText('shop.example');
  await dialog.getByLabel('Profile name').fill('Personal');
  await dialog.getByRole('button', { name: 'Add profile' }).click();
  await expect(dialog.getByRole('list', { name: 'Saved profiles' })).toContainText('Personal');
  expect(bodies.at(-1)!.body).toEqual({ name: 'Personal' });

  await dialog.getByLabel('Name', { exact: true }).fill('Shop login');
  await dialog.getByLabel('Site address').fill('https://shop.example');
  await dialog.getByLabel('User name').fill('sam');
  await dialog.getByLabel('Password').fill('hunter2-secret');
  await expect(dialog.getByLabel('Password')).toHaveAttribute('type', 'password');
  await dialog.getByRole('button', { name: 'Save sign-in' }).click();
  const list = dialog.getByRole('list', { name: 'Saved sign-ins' });
  await expect(list).toContainText('Shop login');
  await expect(list).toContainText('Password saved');
  await expect(dialog).not.toContainText('hunter2-secret');
  await expect(dialog.getByLabel('Password')).toHaveValue('');

  await dialog.getByLabel('Site', { exact: true }).fill('bank.example');
  await dialog.getByRole('combobox', { name: 'What the rule does' }).selectOption('allow');
  await dialog.getByRole('button', { name: 'Add rule' }).click();
  await expect(dialog.getByText('Let the agent act on bank.example without asking?')).toBeVisible();
  expect(bodies.some((b) => b.method === 'PUT')).toBe(false);
  await dialog.getByRole('button', { name: 'Allow it' }).click();
  await expect(dialog.getByRole('list', { name: 'Site rules' })).toContainText('Agent acts without asking');
  expect(bodies.at(-1)!.body).toEqual({ decision: 'allow' });

  await dialog.getByRole('button', { name: 'Remove the sign-in Shop login' }).click();
  await dialog.getByRole('group', { name: 'Remove the sign-in Shop login?' }).getByRole('button', { name: 'Yes, remove' }).click();
  await expect(dialog.getByText('No saved sign-in yet.')).toBeVisible();

  const axe = await new AxeBuilder({ page }).include('dialog[open]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});
