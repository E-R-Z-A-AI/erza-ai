import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

const headers = () => (signedIn());
const DAY = 86_400_000;
const ROUNDS = ['جولة الإيصالات', 'جولة ٢', 'جولة ٣', 'Round 4'];

const reports = () => ({
  by: 'round',
  periods: ROUNDS.map((label, i) => ({ id: `r${i}`, label, from: new Date(Date.now() - (4 - i) * 7 * DAY).toISOString(), to: new Date(Date.now() - (3 - i) * 7 * DAY).toISOString(), running: i === 3, planned: 6, inRound: 6, approved: [2, 4, 5, 3][i], usd: [1.5, 12, 30, 8][i], unknownRuns: 0, limitUsd: null })),
  queue: { from: new Date(Date.now() - 4 * DAY).toISOString(), to: new Date().toISOString(), limit: 0, points: [0, 1, 2, 3, 4].map((n) => ({ at: new Date(Date.now() - (4 - n) * DAY).toISOString(), waiting: [1, 3, 2, 5, 4][n] })) },
  estimates: { rows: [], medianRatio: null, noEstimate: 0 },
  time: { agentMinutes: 30, reviewWaitMinutes: 10, blockedMinutes: 0, cards: 3 },
  velocity: { from: new Date(Date.now() - 28 * DAY).toISOString(), to: new Date().toISOString(), cardsApproved: 14, usdApproved: 51.5, unknownRuns: 0, reviewsDone: 14, medianCycleMinutes: 30, medianReviewWaitMinutes: 10, medianAccuracy: null },
});

async function projectId(page: Page): Promise<string> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'erza-rtl-'));
  const made = await page.request.post('/api/projects', { headers: headers(), data: { path: folder } });
  return ((await made.json()) as { project: { id: string } }).project.id;
}

const boxes = (stops: Locator) => stops.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((b) => ({ left: b.left, right: b.right })));

async function checkChart(figure: Locator, page: Page) {
  const svg = figure.locator('svg[role=group]').first();
  const stops = svg.locator('rect[tabindex]');
  const n = await stops.count();
  expect(n).toBeGreaterThan(2);
  const b = await boxes(stops);
  for (let i = 1; i < n; i++) expect(b[i].left, `stop ${i} sits left of stop ${i - 1}`).toBeLessThan(b[i - 1].left);

  const frame = (await svg.boundingBox())!;
  const texts = await svg.locator('text').evaluateAll((els) => els.map((e) => ({ text: e.textContent ?? '', ...(({ left, right, top }) => ({ left, right, row: Math.round(top / 6) }))(e.getBoundingClientRect()) })));
  const plotRight = Math.max(...b.map((x) => (x.left + x.right) / 2));
  const ticks = texts.filter((t) => t.left >= plotRight - 1);
  expect(ticks.length, 'numeric axis labels stand on the right').toBeGreaterThan(1);
  for (const t of ticks) expect(t.text).toMatch(/[\d٠-٩]/);
  for (const t of texts) {
    expect(t.left, `"${t.text}" stays inside the chart`).toBeGreaterThanOrEqual(frame.x - 1);
    expect(t.right, `"${t.text}" stays inside the chart`).toBeLessThanOrEqual(frame.x + frame.width + 1);
  }
  for (const row of new Set(texts.map((t) => t.row))) {
    const labels = texts.filter((t) => t.row === row && t.text && t.left < plotRight - 1).sort((a, c) => a.left - c.left);
    for (let i = 1; i < labels.length; i++) expect(labels[i].left, `"${labels[i].text}" does not overlap "${labels[i - 1].text}"`).toBeGreaterThanOrEqual(labels[i - 1].right - 1);
  }

  await stops.first().focus();
  await page.keyboard.press('ArrowLeft');
  await expect(stops.nth(1)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(stops.first()).toBeFocused();
}

test('in right-to-left the Reports charts read from the right, keep numbers and Arabic names whole, and move with the arrows the other way', async ({ page }) => {
  const id = await projectId(page);
  await page.route('**/work/reports**', (route) => route.fulfill({ json: reports() }));
  await page.goto(`/#/work/${id}/reports`);
  const approved = page.getByRole('figure').filter({ has: page.getByRole('heading', { name: 'Approved, round by round' }) });
  await expect(approved).toBeVisible();
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; });
  await page.waitForTimeout(200);

  await expect(approved.locator('svg[role=group] text', { hasText: ROUNDS[0] })).toBeVisible();
  await checkChart(approved, page);
  await checkChart(page.getByRole('figure').filter({ has: page.getByRole('heading', { name: 'Cost, round by round' }) }), page);
  await checkChart(page.getByRole('figure').filter({ has: page.getByRole('heading', { name: 'Waiting for you' }) }), page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await page.evaluate(() => { document.documentElement.dir = 'ltr'; document.documentElement.lang = 'en'; });
  await page.waitForTimeout(200);
  const b = await boxes(approved.locator('svg[role=group] rect[tabindex]'));
  expect(b[1].left).toBeGreaterThan(b[0].left);
});

test('at phone width in right-to-left the charts still fit', async ({ page }) => {
  const id = await projectId(page);
  await page.route('**/work/reports**', (route) => route.fulfill({ json: reports() }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/work/${id}/reports`);
  await expect(page.getByRole('heading', { name: 'Approved, round by round' })).toBeVisible();
  await page.evaluate(() => { document.documentElement.dir = 'rtl'; document.documentElement.lang = 'ar'; });
  await page.waitForTimeout(200);
  const approved = page.getByRole('figure').filter({ has: page.getByRole('heading', { name: 'Approved, round by round' }) });
  const b = await boxes(approved.locator('svg[role=group] rect[tabindex]'));
  for (let i = 1; i < b.length; i++) expect(b[i].left).toBeLessThan(b[i - 1].left);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
