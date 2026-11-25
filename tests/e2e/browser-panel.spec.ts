import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Request } from '@playwright/test';
import type { BrowserSessionsResponse, BrowserSessionView, BrowserStreamEvent } from '../../contracts/browser.ts';
import { signedIn } from './token.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { rich: string };

// A conversation the panel opens from, served by fakes so no runtime starts.
async function conversation(page: Page): Promise<string> {
  const r = await page.request.post('/api/projects', { headers: signedIn(), data: { path: fixtures().rich } });
  const projectId = ((await r.json()) as { project: { id: string } }).project.id;
  const at = new Date().toISOString();
  const session = { provider: 'claude', projectId, projectName: 'checkout-service', root: fixtures().rich, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, mode: 'default', id: 'live', title: 'Find a flight', status: 'running', providerSessionId: null, events: [{ seq: 1, at, turn: 1, kind: 'prompt', text: 'Find a flight' }] };
  const { events: _e, ...summary } = session;
  await page.route(/\/api\/sessions\?projectId=/, (route) => route.fulfill({ json: { sessions: [summary] } }));
  await page.route(/\/api\/sessions\/live$/, (route) => route.fulfill({ json: { session, provider: null } }));
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
  return projectId;
}

const view = (projectId: string, over: Partial<BrowserSessionView> = {}): BrowserSessionView => ({
  id: 'b1', projectId, owner: { kind: 'session', id: 'live' }, status: 'open', controller: 'agent', epoch: 1,
  tabs: [{ tabId: 't1', url: 'https://shop.example/cart', title: 'Cart', active: true }], viewport: { width: 1280, height: 800 },
  profile: null, authorityDomains: [], pending: null, refusals: [], mayControl: true,
  createdAt: new Date().toISOString(), lastActiveAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString(), ...over,
});

// One SSE body; the long retry keeps EventSource from asking again once the fake body ends.
const sse = (events: BrowserStreamEvent[]) => `retry: 3600000\n\n${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}`;

async function jpeg(page: Page): Promise<string> {
  return page.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 40; const g = c.getContext('2d')!; g.fillStyle = '#c33'; g.fillRect(0, 0, 64, 40); return c.toDataURL('image/jpeg').split(',')[1]; });
}

interface Fake { list: BrowserSessionsResponse; stream: BrowserStreamEvent[]; posts: { url: string; body: any }[]; answer?: (req: Request) => { status: number; json?: unknown } | null }

async function fake(page: Page, f: Fake) {
  await page.route(/\/api\/browser\/sessions(\?|$)/, (route) => route.fulfill({ json: f.list }));
  await page.route(/\/api\/browser\/sessions\/[^/]+\/stream$/, (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(f.stream) }));
  await page.route(/\/api\/browser\/sessions\/[^/]+\/actions/, (route) => route.fulfill({ json: { rows: [{ seq: 1, at: new Date().toISOString(), actor: 'agent', kind: 'click', class: 'act', host: 'shop.example', outcome: 'done' }], next: null } }));
  await page.route(/\/api\/browser\/sessions\/[^/]+\/(control|input|tabs)$/, async (route) => {
    const req = route.request();
    f.posts.push({ url: new URL(req.url()).pathname, body: req.postDataJSON() });
    const a = f.answer?.(req);
    if (a) return route.fulfill({ status: a.status, ...(a.json !== undefined ? { json: a.json } : { body: '' }) });
    return route.fulfill({ status: 204, body: '' });
  });
}

async function openPanel(page: Page, projectId: string) {
  await page.goto(`/#/sessions/${projectId}/live`);
  await page.getByRole('button', { name: /^Browser/ }).click();
  return page.getByRole('dialog', { name: 'Agent browser' });
}

test('with the agent browser turned off, a conversation shows no Browser button', async ({ page }) => {
  const projectId = await conversation(page);
  const answered = page.waitForResponse(/\/api\/browser\/sessions\?projectId=/);
  await page.goto(`/#/sessions/${projectId}/live`);
  expect(((await (await answered).json()) as BrowserSessionsResponse).enabled).toBe(false);
  await expect(page.getByRole('button', { name: 'Details' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Browser/ })).toHaveCount(0);
});

test('a message that asks for the browser shows a notice while the agent browser is off, and none while it is on', async ({ page }) => {
  const projectId = await conversation(page);
  await page.goto(`/#/sessions/${projectId}/live`);
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('open example.com in the browser');
  await expect(page.getByText(/The ERZA browser is off, so the agent can only read pages/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open Settings' })).toBeVisible();
  await box.fill('open example.com');
  await expect(page.getByText(/The ERZA browser is off/)).toHaveCount(0);
  await box.fill('افتح المتصفح');
  await expect(page.getByText(/The ERZA browser is off/)).toBeVisible();
  await fake(page, { list: { sessions: [], max: 3, enabled: true, problem: null }, posts: [], stream: [] });
  await page.reload();
  await page.getByRole('textbox', { name: 'Message' }).fill('open example.com in the browser');
  await expect(page.getByRole('button', { name: /^Browser/ })).toBeVisible();
  await expect(page.getByText(/The ERZA browser is off/)).toHaveCount(0);
});

test('the panel draws frames, shows a question the agent waits on, and says why the browser closed', async ({ page }) => {
  const projectId = await conversation(page);
  await page.goto('/');
  const pic = await jpeg(page);
  const waiting = view(projectId, { pending: { approvalId: 'a1', summary: 'Click the button the page labels [Pay now] on shop.example — a payment.', host: 'shop.example' } });
  await fake(page, { list: { sessions: [view(projectId)], max: 3, enabled: true, problem: null }, posts: [], stream: [
    { type: 'state', session: view(projectId) },
    { type: 'frame', tabId: 't1', seq: 1, at: 1, width: 1280, height: 800, jpeg: pic },
    { type: 'frame', tabId: 't1', seq: 2, at: 2, width: 1280, height: 800, jpeg: pic },
    { type: 'state', session: waiting },
  ] });
  const dialog = await openPanel(page, projectId);
  await expect(dialog.getByRole('list', { name: 'Browsers in this project' })).toContainText('This conversation');
  await expect(dialog.getByTestId('browser-controller')).toHaveText('The agent is using the browser.');
  await expect(dialog.getByText('No picture of the page yet.')).toHaveCount(0);
  const card = dialog.getByRole('group', { name: 'The agent is waiting for your answer' });
  await expect(card).toContainText('[Pay now]');
  await expect(card.getByRole('link', { name: 'Answer in the conversation' })).toHaveAttribute('href', `#/sessions/${projectId}/live`);
  await dialog.getByText('What happened in this browser').click();
  await expect(dialog.getByText('shop.example').last()).toBeVisible();
  const drawn = await dialog.locator('canvas').evaluate((c: HTMLCanvasElement) => c.width);
  expect(drawn).toBe(64);

  await page.unroute(/\/api\/browser\/sessions\/[^/]+\/stream$/);
  await page.route(/\/api\/browser\/sessions\/[^/]+\/stream$/, (route) => route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse([{ type: 'state', session: view(projectId) }, { type: 'closed', reason: 'idle' }]) }));
  await dialog.getByRole('button', { name: 'Close the browser view' }).click();
  await page.getByRole('button', { name: /^Browser/ }).click();
  await expect(page.getByRole('dialog', { name: 'Agent browser' }).getByText('This browser is closed.')).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Agent browser' })).toContainText('Nobody used or watched it for a while.');
});

test('a refused local address says how to allow it; an address ERZA never opens offers no way round', async ({ page }) => {
  const projectId = await conversation(page);
  await page.goto('/');
  const refused = view(projectId, { refusals: [
    { host: 'localhost', why: 'localhost is this computer; the browser reaches it only on a port the project lists, such as localhost:3000.', listable: true },
    { host: '169.254.169.254', why: '169.254.169.254 resolves to 169.254.169.254, an address a call never reaches (metadata, link-local, unspecified or multicast).', listable: false },
  ] });
  await fake(page, { list: { sessions: [refused], max: 3, enabled: true, problem: null }, posts: [], stream: [{ type: 'state', session: refused }] });
  const dialog = await openPanel(page, projectId);
  const notice = dialog.getByRole('status').filter({ hasText: 'The browser was stopped from opening localhost' });
  await expect(notice).toContainText('only on a port the project lists');
  await expect(notice.getByRole('link', { name: "this project's settings" })).toHaveAttribute('href', `#/project-settings/${projectId}`);
  const never = dialog.getByRole('status').filter({ hasText: 'The browser was stopped from opening 169.254.169.254' });
  await expect(never).toContainText('never reaches');
  await expect(never.getByRole('link')).toHaveCount(0);
});

test('a browser that closes while the person has it shows no controls any more', async ({ page }) => {
  const projectId = await conversation(page);
  const person = view(projectId, { controller: 'person', epoch: 2 });
  await fake(page, { list: { sessions: [person], max: 3, enabled: true, problem: null }, posts: [], stream: [{ type: 'state', session: person }, { type: 'closed', reason: 'lifetime' }, { type: 'state', session: person }] });
  const dialog = await openPanel(page, projectId);
  await expect(dialog.getByText('This browser is closed.')).toBeVisible();
  await expect(dialog.getByTestId('browser-controller')).toHaveText('This browser is closed.');
  await expect(dialog.getByRole('button', { name: 'Give back to the agent' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Take over' })).toHaveCount(0);
});

test('take over sends input with the new epoch in page pixels, and give back offers a choice per site', async ({ page }) => {
  const projectId = await conversation(page);
  const posts: Fake['posts'] = [];
  await fake(page, { list: { sessions: [view(projectId)], max: 3, enabled: true, problem: null }, posts, stream: [{ type: 'state', session: view(projectId) }], answer: (req) => {
    const body = req.postDataJSON();
    if (req.url().endsWith('/control')) return { status: 200, json: view(projectId, body.action === 'take' ? { controller: 'person', epoch: 2 } : { controller: 'agent', epoch: 3, authorityDomains: body.allowDomains ?? [] }) };
    if (req.url().endsWith('/tabs')) return { status: 422, json: { error: 'That address is on this computer or its network, which the agent browser never opens.' } };
    return null;
  } });
  const dialog = await openPanel(page, projectId);
  await dialog.getByRole('button', { name: 'Take over' }).click();
  await expect(dialog.getByTestId('browser-controller')).toHaveText('You have the browser. The agent waits until you give it back.');
  await expect(dialog.getByText(/You have the browser/)).toHaveCount(1);
  expect(posts[0]).toEqual({ url: '/api/browser/sessions/b1/control', body: { action: 'take', epoch: 1 } });

  const canvas = dialog.locator('canvas');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  await expect.poll(() => posts.filter((p) => p.url.endsWith('/input')).flatMap((p) => p.body.events).some((e: any) => e.t === 'down')).toBe(true);
  const input = posts.find((p) => p.url.endsWith('/input') && p.body.events.some((e: any) => e.t === 'down'))!;
  expect(input.body.epoch).toBe(2);
  expect(input.body.tabId).toBe('t1');
  const down = input.body.events.find((e: any) => e.t === 'down');
  expect(Math.abs(down.x - 640)).toBeLessThanOrEqual(2);
  expect(Math.abs(down.y - 400)).toBeLessThanOrEqual(2);

  await expect(dialog.getByLabel('Typing into the page')).toBeFocused();
  await page.keyboard.type('مرحبا');
  await page.keyboard.press('Enter');
  await expect.poll(() => posts.flatMap((p) => p.body.events ?? []).filter((e: any) => e.t === 'text').map((e: any) => e.text).join('')).toBe('مرحبا');
  await expect.poll(() => posts.flatMap((p) => p.body.events ?? []).some((e: any) => e.t === 'key' && e.key === 'Enter' && e.phase === 'down')).toBe(true);
  await page.keyboard.press('Shift+Escape');
  await expect(dialog.getByRole('button', { name: 'Type into the page' })).toBeFocused();
  await expect(dialog).toBeVisible();

  await dialog.getByLabel('Page address').fill('http://127.0.0.1:4517/');
  await dialog.getByRole('button', { name: 'Go' }).click();
  await expect(dialog.getByText('which the agent browser never opens')).toBeVisible();

  await dialog.getByRole('button', { name: 'Give back to the agent' }).click();
  const back = page.getByRole('dialog', { name: 'Give the browser back' });
  await expect(back.getByRole('group', { name: 'shop.example' }).getByLabel('Ask each time')).toBeChecked();
  await back.getByRole('group', { name: 'shop.example' }).getByLabel('Allow for this browser session').check();
  await back.getByRole('button', { name: 'Give back', exact: true }).click();
  await expect(dialog.getByTestId('browser-controller')).toHaveText('The agent is using the browser.');
  expect(posts.at(-1)).toEqual({ url: '/api/browser/sessions/b1/control', body: { action: 'return', epoch: 2, allowDomains: ['shop.example'] } });
});

test('give back sends every site left on "Ask each time", so the server protects it too', async ({ page }) => {
  const projectId = await conversation(page);
  const posts: Fake['posts'] = [];
  const tabs = [{ tabId: 't1', url: 'https://shop.example/cart', title: 'Cart', active: true }, { tabId: 't2', url: 'https://www.mail.example/inbox', title: 'Mail', active: false }];
  const person = view(projectId, { controller: 'person', epoch: 2, tabs, authorityDomains: ['login.microsoftonline.com'] });
  await fake(page, { list: { sessions: [person], max: 3, enabled: true, problem: null }, posts, stream: [{ type: 'state', session: person }], answer: (req) => (req.url().endsWith('/control') ? { status: 200, json: view(projectId, { epoch: 3, tabs }) } : null) });
  const dialog = await openPanel(page, projectId);
  await expect(dialog.getByText('1 site was already signed in when this browser started: the agent asks before it acts there')).toBeVisible();
  await expect(dialog.getByText('login.microsoftonline.com')).toBeHidden();
  await dialog.getByRole('button', { name: 'Give back to the agent' }).click();
  const back = page.getByRole('dialog', { name: 'Give the browser back' });
  await expect(back.getByRole('group').first()).toHaveAccessibleName('shop.example');
  await expect(back.getByRole('group', { name: 'login.microsoftonline.com' })).toBeHidden();
  await expect(back.getByText('Signed in before you took over (1)')).toBeVisible();
  await back.getByRole('group', { name: 'shop.example' }).getByLabel('Allow for this browser session').check();
  await back.getByRole('button', { name: 'Give back', exact: true }).click();
  await expect(dialog.getByTestId('browser-controller')).toHaveText('The agent is using the browser.');
  expect(posts.at(-1)).toEqual({ url: '/api/browser/sessions/b1/control', body: { action: 'return', epoch: 2, allowDomains: ['shop.example'], askDomains: ['www.mail.example', 'mail.example', 'login.microsoftonline.com'] } });
});

test('an old epoch is answered with the current state and a plain note', async ({ page }) => {
  const projectId = await conversation(page);
  const posts: Fake['posts'] = [];
  await fake(page, { list: { sessions: [view(projectId)], max: 3, enabled: true, problem: null }, posts, stream: [{ type: 'state', session: view(projectId) }],
    answer: () => ({ status: 409, json: { error: 'The browser changed hands; reload its state.' } }) });
  await page.route(/\/api\/browser\/sessions\/b1$/, (route) => route.fulfill({ json: view(projectId, { controller: 'paused', epoch: 4 }) }));
  const dialog = await openPanel(page, projectId);
  await dialog.getByRole('button', { name: 'Pause the agent' }).click();
  await expect(dialog.getByText('Someone changed who drives the browser just now.')).toBeVisible();
  await expect(dialog.getByTestId('browser-controller')).toHaveText('The browser is paused. The agent waits until you resume.');
  await expect(dialog.getByRole('button', { name: 'Resume' })).toBeVisible();
});

test('Arabic page titles keep their direction, the panel fits a phone, and axe finds nothing serious', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const projectId = await conversation(page);
  const s = view(projectId, { tabs: [{ tabId: 't1', url: 'https://news.example/ar', title: 'الأخبار العاجلة اليوم', active: true }, { tabId: 't2', url: 'https://docs.example/', title: 'Getting started', active: false }] });
  await fake(page, { list: { sessions: [s], max: 3, enabled: true, problem: null }, posts: [], stream: [{ type: 'state', session: s }] });
  const dialog = await openPanel(page, projectId);
  await expect(dialog.getByRole('list', { name: 'Tabs' }).getByText('الأخبار العاجلة اليوم')).toHaveAttribute('dir', 'rtl');
  await expect(dialog.getByRole('list', { name: 'Tabs' }).getByText('Getting started')).toHaveAttribute('dir', 'ltr');
  const wide = await dialog.evaluate((d) => d.scrollWidth > d.clientWidth + 1);
  expect(wide).toBe(false);
  const take = await dialog.getByRole('button', { name: 'Take over' }).boundingBox();
  expect(take!.height).toBeGreaterThanOrEqual(44);
  const axe = await new AxeBuilder({ page }).include('dialog[open]').withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
});

test('a project at its browser limit, or with no browser to start, says so and offers no start', async ({ page }) => {
  const projectId = await conversation(page);
  await fake(page, { list: { sessions: [], max: 3, enabled: true, problem: 'The browser the agent uses is not installed yet.', problemDetail: 'Run npm run setup in the ERZA folder.' }, posts: [], stream: [] });
  const dialog = await openPanel(page, projectId);
  await expect(dialog.getByText('No browser can start right now.')).toBeVisible();
  await expect(dialog.getByRole('link', { name: 'Guide for this screen' })).toHaveAttribute('href', '#/guide/browser');
  await expect(dialog.getByText('The browser the agent uses is not installed yet.')).toBeVisible();
  await expect(dialog.getByText('Run npm run setup in the ERZA folder.')).toBeHidden();
  await dialog.getByText('Details').click();
  await expect(dialog.getByText('Run npm run setup in the ERZA folder.')).toBeVisible();
  const start = dialog.getByRole('button', { name: 'Open a browser' });
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(/not installed yet/);
});
