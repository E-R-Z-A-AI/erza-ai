import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { contract, git, handoff, harnessRepo } from '../support/fixture.ts';
import { signedIn } from './token.ts';

test.use({ viewport: { width: 1280, height: 900 } });

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
const BLOCKING = new Set(['serious', 'critical']);
const headers = signedIn;
const api = (id: string, p: string) => `/api/projects/${id}${p}`;
const send = async (request: APIRequestContext, method: 'post' | 'put' | 'patch', url: string, data: unknown) =>
  (await (await request[method](url, { headers: headers(), data })).json()) as Record<string, any>;

const ids: Record<string, string> = {};

test.beforeAll(async ({ request }) => {
  const made = await send(request, 'post', '/api/projects', { name: `Axe ${Date.now()}` });
  const id = (ids.project = made.project.id as string);
  const card = async (title: string, extra: Record<string, unknown> = {}) => (await send(request, 'post', api(id, '/board/cards'), { title, ...extra })).card.id as string;
  const epic = (ids.epic = await card('Faster checkout', { kind: 'epic' }));
  const a = await card('Round line totals', { parentId: epic });
  const b = await card('Round the receipt', { parentId: epic });
  await card('Document it');
  await send(request, 'put', api(id, `/work/cards/${a}/estimate`), { usd: 4, reviewRounds: 2 });
  await send(request, 'put', api(id, `/work/cards/${b}/estimate`), { usd: 3, reviewRounds: 1 });
  await send(request, 'patch', api(id, ''), { agile: { iterations: true } });
  const it = (await send(request, 'post', api(id, '/work/iterations'), { name: 'Checkout polish', goal: 'Receipts round correctly', startsAt: '2030-03-04T09:00:00.000Z', endsAt: '2030-03-10T17:00:00.000Z' })).iteration;
  ids.round = it.id as string;
  await send(request, 'patch', api(id, `/work/iterations/${it.id}`), { version: it.version, cardIds: [a, b], capacity: { reviews: 5, usd: 8 } });
  ids.workflow = (await send(request, 'post', '/api/workflows', { name: 'Release helper' })).workflow.id as string;

  const root = harnessRepo('e2e-axe', 'ledger-service');
  contract(root, 'S-001-checkout/T-001-cart', { id: 'T-001', scope: 'S-001', title: 'Cart', state: 'todo' });
  handoff(root, 'checkout', { status: 'open', owner: 'sara', paths: '[src/app/**]', next: 'finish S-001/T-001', updated: '2026-01-01' });
  git(root, 'add', '-A');
  git(root, 'commit', '--no-verify', '-qm', 'streams');
  ids.harness = (await send(request, 'post', '/api/projects', { path: root })).project.id as string;
});

test.afterAll(async ({ request }) => {
  for (const id of [ids.project, ids.harness]) if (id) await request.delete(`/api/projects/${id}`, { headers: headers() });
});

type Screen = [name: string, url: () => string, ready?: (page: Page) => Promise<void>];
const SCREENS: Screen[] = [
  ['Home', () => '/#/home'],
  ['Chat', () => `/#/sessions/${ids.project}`],
  ['Board', () => `/#/work/${ids.project}`],
  ['Today', () => `/#/work/${ids.project}/today`],
  ['Plan', () => `/#/work/${ids.project}/plan`],
  ['Rounds', () => `/#/work/${ids.project}/rounds`],
  ['Round', () => `/#/work/${ids.project}/rounds/${ids.round}`],
  ['Big jobs', () => `/#/work/${ids.project}/jobs`],
  ['Big job', () => `/#/work/${ids.project}/jobs/${ids.epic}`],
  ['Reports', () => `/#/work/${ids.project}/reports`],
  ['Project settings', () => `/#/project-settings/${ids.project}`],
  ['Models', () => '/#/models'],
  ['Memory', () => '/#/memory'],
  ['Permissions', () => `/#/permissions/${ids.project}`],
  ['Workflows', () => '/#/workflows'],
  ['Workflow builder', () => `/#/workflows//${ids.workflow}`],
  ['Inbox', () => '/#/inbox'],
  ['Settings', () => '/#/settings'],
  ['Personas', () => '/#/personas'],
  ['Harness', () => `/#/harness/${ids.harness}`],
  ['Handoffs', () => `/#/harness/${ids.harness}/handoffs`],
];

for (const theme of ['light', 'dark'] as const) {
  for (const [name, url] of SCREENS) {
    test(`${name} in the ${theme} theme has no serious or critical WCAG 2.2 AA violations`, async ({ page }) => {
      await page.goto(url());
      await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
      await page.locator('main h1').first().waitFor();
      await page.waitForLoadState('networkidle');
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(500);
      const { violations } = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      const line = (v: (typeof violations)[number]) => `${v.impact} ${v.id} x${v.nodes.length}: ${v.nodes.slice(0, 3).map((n) => `${n.target.join(" ")} [${(n.any[0]?.message ?? n.failureSummary ?? "").slice(0, 110)}]`).join(" | ")}`;
      for (const v of violations.filter((x) => !BLOCKING.has(x.impact ?? ''))) console.log(`axe ${name}/${theme} ${line(v)}`);
      expect(violations.filter((v) => BLOCKING.has(v.impact ?? '')).map(line)).toEqual([]);
    });
  }
}
