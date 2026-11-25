import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

test.describe.configure({ mode: 'serial' });

const AGENT = path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs');
const SHOTS = process.env.ACC_SHOTS_DIR ?? '';
const headers = () => (signedIn());
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
const api = (projectId: string, p: string) => `/api/projects/${projectId}${p}`;

async function project(request: APIRequestContext, repo = false): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-pages-'));
  if (repo) {
    git(folder, 'init', '-q'); git(folder, 'config', 'user.email', 'e2e@example.invalid'); git(folder, 'config', 'user.name', 'e2e');
    fs.writeFileSync(path.join(folder, 'README.md'), '# fixture\n'); git(folder, 'add', '-A'); git(folder, 'commit', '-qm', 'fixture');
  }
  return ((await (await request.post('/api/projects', { headers: headers(), data: { path: folder } })).json()) as { project: { id: string } }).project.id;
}
const card = async (request: APIRequestContext, projectId: string, title: string, extra: Record<string, unknown> = {}) =>
  ((await (await request.post(api(projectId, '/board/cards'), { headers: headers(), data: { title, ...extra } })).json()) as { card: { id: string } }).card.id;
const move = (request: APIRequestContext, projectId: string, id: string, status: string) => request.post(api(projectId, `/board/cards/${id}/move`), { headers: headers(), data: { status } });

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
    for (const [label, size] of [['1280', { width: 1280, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
      await page.setViewportSize(size);
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, `${name}-${theme}-${label}.png`), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

const PAGES: [string, string, string][] = [['Board', '', 'Board'], ['Today', '/today', 'Today'], ['Plan', '/plan', 'Plan'], ['Rounds', '/rounds', 'Rounds'], ['Big jobs', '/jobs', 'Big jobs'], ['Reports', '/reports', 'Reports']];

test('the page row reaches all six pages, marks the current one, and Back returns', async ({ page, request }) => {
  const id = await project(request);
  await card(request, id, 'Something to plan');
  await page.goto(`/#/work/${id}`);
  const nav = page.getByRole('navigation', { name: 'Work pages' });
  await expect(nav.getByRole('link', { name: 'Board' })).toHaveAttribute('aria-current', 'page');
  for (const [name, , title] of PAGES.slice(1)) {
    await nav.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await expect(nav.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
  }
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Big jobs' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Rounds' })).toBeVisible();
});

test('Today counts what waits, a line opens its card on the Board, and Back returns to Today', async ({ page, request }) => {
  const id = await project(request);
  const a = await card(request, id, 'Round the receipt totals');
  await card(request, id, 'Still to do');
  await move(request, id, a, 'in_review');
  await page.goto(`/#/work/${id}/today`);
  await expect(page.getByRole('link', { name: 'Today, 1 waiting for you' })).toBeVisible();
  const waiting = page.getByRole('region', { name: 'Waiting for you' });
  await waiting.getByRole('link', { name: /Round the receipt totals/ }).click();
  await expect(page).toHaveURL(new RegExp(`/card/${a}$`));
  await expect(page.getByRole('complementary', { name: 'Card detail' })).toContainText('Round the receipt totals');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  await page.getByRole('button', { name: 'Review 1 card' }).click();
  await expect(page.getByRole('complementary', { name: 'Card detail' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`/work/${id}$`));
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/work/${id}/today$`));
});

test('a deep link to a round, a big job and a card loads that page directly', async ({ page, request }) => {
  const id = await project(request);
  const a = await card(request, id, 'Linked card');
  const epic = await card(request, id, 'Linked job', { kind: 'epic' });
  await request.patch(api(id, ''), { headers: headers(), data: { agile: { iterations: true } } });
  const made = (await (await request.post(api(id, '/work/iterations'), { headers: headers(), data: { name: 'Linked round', goal: 'Deep link' } })).json()) as { iteration: { id: string; version: number } };
  await request.patch(api(id, `/work/iterations/${made.iteration.id}`), { headers: headers(), data: { version: made.iteration.version, cardIds: [a] } });
  await request.post(api(id, `/work/iterations/${made.iteration.id}/commit`), { headers: headers(), data: { confirmOver: true } });

  await page.goto(`/#/work/${id}/rounds/${made.iteration.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Linked round' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Progress' })).toBeVisible();
  await page.goto(`/#/work/${id}/jobs/${epic}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Linked job' })).toBeVisible();
  await page.goto(`/#/work/${id}/card/${a}`);
  await expect(page.getByRole('complementary', { name: 'Card detail' })).toContainText('Linked card');
  await page.goto(`/#/work/${id}/rounds/nope`);
  await expect(page.getByText('No such round')).toBeVisible();
  await page.goto(`/#/work/${id}/nonsense`);
  await expect(page.getByRole('heading', { level: 1, name: 'Board' })).toBeVisible();
});

test('no work page scrolls sideways at phone width', async ({ page, request }) => {
  const id = await project(request);
  const a = await card(request, id, 'A card with a title long enough to want a second line on a phone screen');
  await move(request, id, a, 'in_review');
  await request.patch(api(id, ''), { headers: headers(), data: { agile: { iterations: true } } });
  const made = (await (await request.post(api(id, '/work/iterations'), { headers: headers(), data: { name: 'A round', goal: '' } })).json()) as { iteration: { id: string; version: number } };
  await request.patch(api(id, `/work/iterations/${made.iteration.id}`), { headers: headers(), data: { version: made.iteration.version, cardIds: [a] } });
  await request.post(api(id, `/work/iterations/${made.iteration.id}/commit`), { headers: headers(), data: { confirmOver: true } });
  await page.setViewportSize({ width: 390, height: 844 });
  const routes = ['', '/today', '/plan', '/rounds', `/rounds/${made.iteration.id}`, `/rounds/${made.iteration.id}/finish`, '/jobs', '/reports'];
  for (const r of routes) {
    await page.goto(`/#/work/${id}${r}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(300);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(wide, `sideways scroll on ${r || 'the board'}`).toBeLessThanOrEqual(1);
  }
});

test('Reports draws each chart from real work, and Show as table lists the same numbers', async ({ page, request }) => {
  test.setTimeout(120_000);
  const id = await project(request, true);
  const profileId = ((await (await request.post('/api/agents/profiles', { headers: headers(), data: { label: 'Scripted agent', runtime: 'acp', command: process.execPath, args: [AGENT], description: '', envNames: [] } })).json()) as { definition: { id: string } }).definition.id;
  const work = await card(request, id, 'Round the receipt totals', { assignee: { kind: 'agent', profileId } });
  await request.put(api(id, `/work/cards/${work}/estimate`), { headers: headers(), data: { usd: 2, reviewRounds: 1 } });
  await page.goto(`/#/work/${id}`);
  await page.locator(`[data-card-open="${work}"]`).click();
  await page.getByRole('complementary', { name: 'Card detail' }).getByRole('button', { name: /^Start with/ }).click();
  await expect.poll(async () => ((await (await request.get(api(id, `/board/cards/${work}`), { headers: headers() })).json()) as { card: { status: string } }).card.status, { timeout: 60_000 }).toBe('in_review');
  const done = await request.post(api(id, `/board/cards/${work}/review/approve`), { headers: headers(), data: { anyway: { reason: 'Checked by hand' } } });
  expect(done.ok(), await done.text()).toBe(true);

  await page.goto(`/#/work/${id}/reports`);
  const approved = page.getByRole('figure').filter({ has: page.getByRole('heading', { name: 'Approved, week by week' }) });
  await expect(approved).toBeVisible();
  await expect(approved.getByRole('group', { name: 'Cards approved in each period' })).toBeVisible();
  const cell = (await approved.getByRole('img').last().getAttribute('aria-label')) ?? '';
  expect(cell).toContain('Approved 1');
  await approved.getByRole('button', { name: 'Show as table' }).click();
  await expect(approved.getByRole('table', { name: 'Cards approved in each period' })).toContainText('1');
  for (const title of ['Cost, week by week', 'Waiting for you', 'Estimate against cost', 'Where the time went']) {
    const fig = page.getByRole('figure').filter({ has: page.getByRole('heading', { name: title }) });
    await expect(fig).toBeVisible();
    if (await fig.getByRole('button', { name: 'Show as table' }).count()) {
      await fig.getByRole('button', { name: 'Show as table' }).click();
      await expect(fig.getByRole('table')).toBeVisible();
    }
  }
  await shot(page, 'reports');
});

test('every work page has one h1, ordered headings, unique ids and a name on everything you can press or type in', async ({ page, request }) => {
  const id = await project(request);
  const a = await card(request, id, 'مراجعة الإيصال الكامل');
  const epic = await card(request, id, 'Linked job', { kind: 'epic' });
  await move(request, id, a, 'in_review');
  await request.put(api(id, `/work/cards/${a}/estimate`), { headers: headers(), data: { usd: 2, reviewRounds: 1 } });
  await request.patch(api(id, ''), { headers: headers(), data: { agile: { iterations: true } } });
  const made = (await (await request.post(api(id, '/work/iterations'), { headers: headers(), data: { name: 'جولة الإيصالات', goal: '' } })).json()) as { iteration: { id: string; version: number } };
  await request.patch(api(id, `/work/iterations/${made.iteration.id}`), { headers: headers(), data: { version: made.iteration.version, cardIds: [a] } });
  await request.post(api(id, `/work/iterations/${made.iteration.id}/commit`), { headers: headers(), data: { confirmOver: true } });

  const routes = ['', '/today', '/plan', '/rounds', `/rounds/${made.iteration.id}`, `/rounds/${made.iteration.id}/finish`, '/jobs', `/jobs/${epic}`, '/reports'];
  for (const r of routes) {
    await page.goto(`/#/work/${id}${r}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForTimeout(400);
    const problems = await page.evaluate(() => {
      const main = document.querySelector('main')!;
      const out: string[] = [];
      const h1 = main.querySelectorAll('h1').length;
      if (h1 !== 1) out.push(`${h1} h1 elements`);
      let last = 1;
      for (const h of main.querySelectorAll('h1,h2,h3,h4')) { const n = Number(h.tagName[1]); if (n > last + 1) out.push(`heading jumps from ${last} to ${n}: ${h.textContent}`); last = n; }
      const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
      for (const dup of new Set(ids.filter((v, i) => ids.indexOf(v) !== i))) out.push(`duplicate id ${dup}`);
      const named = (e: Element) => {
        if (e.getAttribute('aria-label')?.trim() || e.getAttribute('title')?.trim()) return true;
        const by = e.getAttribute('aria-labelledby');
        if (by && by.split(' ').some((i) => document.getElementById(i)?.textContent?.trim())) return true;
        if (e.textContent?.trim()) return true;
        if ((e as HTMLInputElement).labels?.length) return true;
        return !!e.closest('label')?.textContent?.trim();
      };
      for (const e of main.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=img], [role=button], [role=progressbar]')) if (!named(e)) out.push(`no name: ${e.outerHTML.slice(0, 90)}`);
      for (const img of main.querySelectorAll('svg[role=group]')) if (!img.getAttribute('aria-label')) out.push('chart group without a name');
      return out;
    });
    expect(problems, `structure of ${r || 'the board'}`).toEqual([]);
  }
});

test('a chart can be reached and read with the keyboard, and its table is the same numbers', async ({ page, request }) => {
  const id = await project(request);
  const a = await card(request, id, 'Round the receipt totals');
  await request.patch(api(id, ''), { headers: headers(), data: { agile: { iterations: true } } });
  const made = (await (await request.post(api(id, '/work/iterations'), { headers: headers(), data: { name: 'Keys', goal: '', startsAt: new Date(Date.now() - 3 * 86_400_000).toISOString() } })).json()) as { iteration: { id: string; version: number } };
  await request.patch(api(id, `/work/iterations/${made.iteration.id}`), { headers: headers(), data: { version: made.iteration.version, cardIds: [a] } });
  await request.post(api(id, `/work/iterations/${made.iteration.id}/commit`), { headers: headers(), data: { confirmOver: true } });
  const day = (n: number) => new Date(Date.now() - (3 - n) * 86_400_000).toISOString().slice(0, 10);
  await page.route(/\/progress$/, (route) => route.fulfill({ json: { iterationId: made.iteration.id, from: new Date(Date.now() - 3 * 86_400_000).toISOString(), to: new Date(Date.now() + 4 * 86_400_000).toISOString(), today: day(3), days: [0, 1, 2, 3].map((n) => ({ day: day(n), scope: [6, 6, 8, 9][n], finished: [1, 3, 5, 7][n], approved: [0, 1, 2, 4][n] })) } }));
  await page.goto(`/#/work/${id}/rounds/${made.iteration.id}`);
  const chart = page.getByRole('group', { name: 'How far this round is' });
  await expect(chart).toBeVisible();
  const stops = chart.getByRole('img');
  await stops.last().focus();
  await expect(stops.last()).toBeFocused();
  const last = (await stops.last().getAttribute('aria-label')) ?? '';
  expect(last).toMatch(/In the round 9, Finished by agents 7, Approved by you 4/);
  await page.keyboard.press('Home');
  await expect(stops.first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(stops.nth(1)).toBeFocused();
  const days = await stops.count();
  await page.getByRole('button', { name: 'Show as table' }).click();
  const table = page.getByRole('table', { name: 'How far this round is, day by day' });
  await expect(table).toContainText('9');
  await expect(table.getByRole('row')).toHaveCount(days + 1);
});
