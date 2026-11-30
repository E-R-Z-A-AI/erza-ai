import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { InboxResponse } from '../../contracts/inbox.ts';
import { signedIn } from './token.ts';
import { plainRepo } from '../support/fixture.ts';
import { detectSqueezed } from '../support/squeezed.ts';
import { PANELS, SEED_CARD, SEED_WORKFLOW } from '../support/audit-panels.ts';

const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { records: string };

// Read from the source so a new screen joins the audit without a second list.
const VIEWS = [...fs.readFileSync(path.join(import.meta.dirname, '..', '..', 'web', 'src', 'app', 'views.tsx'), 'utf8').matchAll(/^\s*\{?\s*id: '(\w+)'.*?needsProject: (true|false)/gm)].map((m) => ({ id: m[1], needsProject: m[2] === 'true' }));

const SIZES = [[1280, 800], [1440, 900], [1920, 1080], [390, 844]] as const;
const THEMES = ['light', 'dark'] as const;
const SETTLE_MS = 600;
// Only overlays a person opens belong here; an unopened one that covers text is the bug.
const INTENDED = '[role="dialog"], [role="listbox"], [role="menu"], [role="tooltip"], [data-allow-overlay]';

async function register(page: Page, folder: string): Promise<string> {
  const headers = signedIn();
  const made = await page.request.post('/api/projects', { headers, data: { path: folder } });
  if (made.ok()) return ((await made.json()) as { project: { id: string } }).project.id;
  const { projects } = (await (await page.request.get('/api/projects', { headers })).json()) as { projects: { id: string; path: string }[] };
  return projects.find((p) => path.resolve(p.path) === path.resolve(folder))!.id;
}

// A folder with hooks of its own, the way a kit install leaves one: Sessions asks before it starts anything.
function hooksRepo(): string {
  const root = plainRepo('hooks', 'hooked-service');
  fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
  const hook = (event: string) => [event, [{ hooks: [{ type: 'command', command: `git -c alias.harness-hook='!sh "\${CLAUDE_PROJECT_DIR}/.harness/hooks/run.sh"' harness-hook ${event.toLowerCase()} --with-a-long-argument-list --and-more-flags` }] }]] as const;
  fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ hooks: Object.fromEntries(['SessionStart', 'Notification', 'PreToolUse', 'PostToolUse', 'Stop'].map(hook)) }, null, 2));
  return root;
}

async function mockSession(page: Page, projectId: string, id: string) {
  const at = new Date().toISOString();
  const ev = (seq: number, e: Record<string, unknown>) => ({ seq, at, turn: 1, ...e });
  const events = [ev(1, { kind: 'prompt', text: 'Survey the code' }), ev(2, { kind: 'text', text: 'The checkout total is rounded twice: once per line and once for the receipt. '.repeat(6) }), ev(3, { kind: 'result', ok: true, summary: 'Done', costUsd: 0.01, durationMs: 1000, numTurns: 1 })];
  const session = { provider: 'claude', projectId, projectName: 'tax-service', root: fixtures().records, createdAt: at, updatedAt: at, model: null, turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, id, title: 'Survey the code', status: 'completed', providerSessionId: 'p-0123456789abcdef0123456789abcdef0123456789abcdef', mode: 'default', requestedModel: 'sonnet', observedModel: 'claude-sonnet-5-5', events };
  const { events: _e, ...summary } = session;
  await page.route(new RegExp(`/api/sessions\\?projectId=${projectId}$`), (route) => route.fulfill({ json: { sessions: [summary] } }));
  await page.route(new RegExp(`/api/sessions/${id}$`), async (route) => {
    const health = await (await route.fetch({ url: new URL('/api/health', route.request().url()).href })).json();
    await route.fulfill({ json: { session, provider: health.providers.find((p: { id: string }) => p.id === 'claude') ?? null } });
  });
  await page.route(/\/api\/sessions\/[^/]+\/stream/, (route) => route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: '' }));
}

async function seed(page: Page, projectId: string) {
  const headers = signedIn();
  await page.request.post(`/api/projects/${projectId}/board/cards`, { headers, data: { title: SEED_CARD, priority: 'high', labels: ['api'] } });
  await page.request.post('/api/workflows', { headers, data: { name: SEED_WORKFLOW } });
  await mockSession(page, projectId, 'audit');
}

const deep = (width: number) => width === 1280 || width === 1440 || width === 390 || process.env.ACC_AUDIT_QUICK === '1';

async function scan(page: Page, tag: string, report: string[]) {
  const found = [...(await page.evaluate(detect, INTENDED)), ...(await page.evaluate(detectSqueezed))];
  for (const f of found) report.push(`${tag}: ${f}`);
  const shots = process.env.ACC_AUDIT_SHOTS;
  if (found.length && shots) {
    fs.mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: path.join(shots, `${tag.replace(/[^\w]+/g, '-')}.png`) });
  }
}

function detect(intended: string): string[] {
  const out: string[] = [];
  const shown = (el: Element) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 && r.width > 2 && r.height > 2;
  };
  const label = (el: Element) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''} "${(el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const texts: { el: Element; rects: DOMRect[]; layered: boolean; scrolls: boolean }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || !n.textContent?.trim() || ['SCRIPT', 'STYLE', 'OPTION'].includes(el.tagName) || el.closest('[aria-hidden="true"], [data-volatile], .sr-only, details:not([open]) > :not(summary)') || !shown(el)) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    let layered = false;
    let scrolls = false;
    const clips: DOMRect[] = [];
    for (let a: Element | null = el; a; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (cs.position === 'fixed' || cs.position === 'sticky') layered = true;
      if (a !== el && /auto|scroll/.test(cs.overflowX)) scrolls = true;
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') clips.push(a.getBoundingClientRect());
    }
    const lines = [...range.getClientRects()].map((r) => {
      let [left, top, right, bottom] = [r.left, r.top, r.right, r.bottom];
      for (const c of clips) [left, top, right, bottom] = [Math.max(left, c.left), Math.max(top, c.top), Math.min(right, c.right), Math.min(bottom, c.bottom)];
      return new DOMRect(left, top, right - left, bottom - top);
    }).filter((r) => r.width >= 1 && r.height >= 1);
    if (lines.length) texts.push({ el, rects: lines, layered, scrolls });
  }
  const hits = (x: DOMRect[], y: DOMRect[]) => x.some((p) => y.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 3 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 3));
  const seen = new Set<Element>();
  for (const { el } of texts) {
    if (seen.has(el)) continue;
    seen.add(el);
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && cs.display !== 'inline' && cs.textOverflow !== 'ellipsis' && !/auto|scroll/.test(cs.overflowX) && !/auto|scroll/.test(getComputedStyle(el.parentElement!).overflowX) && cs.webkitLineClamp === 'none' && cs.whiteSpace !== 'pre' && cs.whiteSpace !== 'pre-wrap' && el.tagName !== 'PRE' && el.tagName !== 'CODE') {
      out.push(`overflow: ${label(el)} (${el.scrollWidth} > ${el.clientWidth})`);
    }
    const r = el.getBoundingClientRect();
    const clippedInside = (() => { for (let a = el.parentElement; a; a = a.parentElement) { if (getComputedStyle(a).overflowX !== 'visible') return a.getBoundingClientRect().right <= innerWidth + 1; } return false; })();
    if (!texts.find((t) => t.el === el)!.scrolls && cs.overflowX === 'visible' && r.right > innerWidth + 1 && r.left < innerWidth && !clippedInside) out.push(`past the viewport edge: ${label(el)}`);
  }
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const a = texts[i], b = texts[j];
      if (a.layered !== b.layered || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (hits(a.rects, b.rects)) out.push(`text overlap: ${label(a.el)} x ${label(b.el)}`);
    }
  }
  const f_closed = (el: Element) => !!el.closest('details:not([open]) > :not(summary)');
  const floaters = [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => {
    const cs = getComputedStyle(el);
    return !f_closed(el) && (cs.position === 'fixed' || (cs.position === 'absolute' && cs.zIndex !== 'auto' && Number(cs.zIndex) > 0)) && shown(el) && !el.closest(intended) && el.getBoundingClientRect().width > 24;
  });
  for (const f of floaters) {
    const fr = f.getBoundingClientRect();
    if (fr.top <= 0 || fr.bottom >= innerHeight) continue;
    const hit = texts.find((t) => !t.layered && !f.contains(t.el) && !t.el.contains(f) && hits([fr], t.rects));
    if (hit) out.push(`floating over text: ${label(f)} covers ${label(hit.el)}`);
  }
  if (document.documentElement.scrollWidth > document.documentElement.clientWidth + 1) out.push(`page scrolls sideways (${document.documentElement.scrollWidth} > ${document.documentElement.clientWidth})`);
  return [...new Set(out)];
}

test('no screen overlaps its own content at any size, theme or rail state', async ({ page }) => {
  test.setTimeout(150 * 60_000);
  page.setDefaultTimeout(8_000);
  await page.route('**/api/inbox', async (route) => {
    // One dropped connection in an hour of polling is not an overlap; the page asks again.
    try {
      const body = (await (await route.fetch()).json()) as InboxResponse;
      const items = body.items.filter((i) => i.kind !== 'approval');
      await route.fulfill({ json: { ...body, items, counts: { ...body.counts, approval: 0 }, total: items.length } });
    } catch (e) { console.error(`inbox poll dropped: ${(e as Error).message.slice(0, 80)}`); await route.abort().catch(() => undefined); }
  });
  await page.goto('/');
  const id = await register(page, fixtures().records);
  const hooked = await register(page, hooksRepo());
  await seed(page, id);
  const report: string[] = [];
  const targets = [...VIEWS.filter((v) => v.id !== 'trial').map((v) => ({ ...v, project: v.needsProject ? id : null })), { id: 'sessions', needsProject: true, project: hooked }];
  const quick = process.env.ACC_AUDIT_QUICK === '1';
  for (const [width, height] of quick ? [SIZES[0], SIZES[3]] : SIZES) {
    for (const theme of quick ? ['light'] : THEMES) {
      for (const compact of width < 1024 || quick ? [false] : [false, true]) {
        await page.setViewportSize({ width, height });
        await page.addInitScript(([t, c]) => { localStorage.setItem('acc-theme', t); localStorage.setItem('acc-rail-compact', c); }, [theme, compact ? '1' : '0']);
        await page.goto('/#/home');
        await page.reload();
        for (const v of targets) {
          await page.evaluate((h) => { window.location.hash = h; }, `/${v.id}${v.project ? `/${v.project}` : ''}`);
          await page.waitForTimeout(SETTLE_MS);
          if (v.project === hooked) await expect(page.getByText('This project runs tools of its own'), `hooks notice at ${width}x${height} ${theme}${compact ? ' slim' : ''}`).toBeVisible({ timeout: 15_000 });
          console.error(`audit ${v.id} ${width}x${height}`);
          const tag = `${v.id}${v.project === hooked ? '(hooks)' : ''} ${width}x${height} ${theme}${compact ? ' slim' : ''}`;
          await page.mouse.move(width - 2, height - 2);
          await scan(page, tag, report);
          if (!deep(width) || compact) continue;
          const tabs = page.getByRole('tab');
          for (let i = 0, n = await tabs.count(); i < n; i++) {
            const tab = tabs.nth(i);
            if (!(await tab.isVisible())) continue;
            const name = ((await tab.textContent()) ?? '').trim().slice(0, 30);
            if (!(await tab.click().then(() => true, () => false))) continue;
            await page.waitForTimeout(SETTLE_MS / 2);
            await page.mouse.move(width - 2, height - 2);
            await scan(page, `${tag} tab "${name}"`, report);
          }
          await tabs.first().click().catch(() => undefined);
          for (const open of PANELS[v.id] ?? []) {
            await page.evaluate((h) => { window.location.hash = h; }, `/${v.id}${v.project ? `/${v.project}` : ''}`);
            await page.waitForTimeout(SETTLE_MS);
            if (!(await open(page))) continue;
            await page.waitForTimeout(SETTLE_MS);
            await page.mouse.move(width - 2, height - 2);
            await scan(page, `${tag} panel`, report);
          }
        }
      }
    }
  }
  const out = process.env.ACC_AUDIT_OUT ?? path.join('test-results', 'overlap-audit.txt');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, report.join('\n'));
  expect(report).toEqual([]);
});

const WIDE_SIZES = [[1440, 900], [1920, 1080]] as const;
// The share of main a conversation column may leave empty beside it.
const EMPTY_BAND = 0.3;

test('an open conversation uses the width: no dead band beside the list, Details docked from wide windows, nothing overlapping', async ({ page }) => {
  await page.goto('/');
  const projectId = await register(page, fixtures().records);
  await mockSession(page, projectId, 'wide');
  for (const [width, height] of WIDE_SIZES) {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => { localStorage.setItem('acc-rail-compact', '0'); });
    await page.goto(`/#/sessions/${projectId}`);
    await page.reload();
    await page.getByRole('button', { name: /Survey the code/ }).first().click();
    const section = page.getByRole('region', { name: 'Chat' });
    await expect(section).toBeVisible();
    await page.waitForTimeout(SETTLE_MS);
    const measure = () => page.evaluate(() => {
      const main = document.querySelector('main')!.getBoundingClientRect();
      const list = document.querySelector('nav[aria-label="Chats in this project"]')!.getBoundingClientRect();
      const column = document.querySelector('[aria-label="Chat"] > div[class*="session-read-w"]')!.getBoundingClientRect();
      const aside = document.querySelector('#session-details');
      return { main: main.width, mainEnd: main.right, listEnd: list.right, columnStart: column.left, columnEnd: column.right, asideStart: aside?.getBoundingClientRect().left ?? null, asideFixed: aside ? getComputedStyle(aside).position === 'fixed' : false };
    });
    const check = (geometry: Awaited<ReturnType<typeof measure>>, state: string) => {
      expect(geometry.columnStart - geometry.listEnd, `${width} ${state}: band beside the list`).toBeLessThan(geometry.main * EMPTY_BAND);
      expect((geometry.asideStart ?? geometry.mainEnd) - geometry.columnEnd, `${width} ${state}: band after the column`).toBeLessThan(geometry.main * EMPTY_BAND);
    };
    const closed = await measure();
    expect(closed.asideStart, `${width}: details start closed`).toBeNull();
    check(closed, 'closed');
    expect(await page.evaluate(detect, INTENDED), `${width} closed`).toEqual([]);
    if (width >= 1920) {
      await page.getByRole('button', { name: 'Details' }).click();
      await expect(page.locator('#session-details')).toBeVisible();
      await page.waitForTimeout(SETTLE_MS);
      const docked = await measure();
      check(docked, 'docked');
      expect(docked.asideStart, 'details docked').not.toBeNull();
      expect(docked.asideFixed).toBe(false);
    }
    expect(await page.evaluate(detect, INTENDED), `${width}`).toEqual([]);
  }
});
