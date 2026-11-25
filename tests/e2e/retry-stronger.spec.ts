import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

const headers = () => (signedIn());
const plain = () => (JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { plain: string }).plain;
type Json = Record<string, any>;

const decision = () => ({
  decision: {
    id: 'dec-1', tierLabel: 'strong', effort: 'standard', reason: 'The last try did not pass.', needsPerson: null,
    chosen: { profileId: 'claude:opus', runtime: 'claude', model: 'claude-opus-5-5', tier: 'strong', effortProfile: 'standard', personaId: null },
    estimate: { usd: 0.4, lowUsd: 0.2, highUsd: 0.6, legacyUsd: null, basis: 'policy-table' },
  },
});

async function mockEscalation(page: Page) {
  const escalations: Json[] = [];
  const handoffs: { url: string; body: Json }[] = [];
  await page.route('**/api/routing/escalate', (route) => { escalations.push(route.request().postDataJSON()); return route.fulfill({ json: decision() }); });
  await page.route('**/api/sessions/*/handoff', (route) => { handoffs.push({ url: route.request().url(), body: route.request().postDataJSON() }); return route.fulfill({ json: { session: { id: 'handed-off' } } }); });
  return { escalations, handoffs };
}

test('a failed turn offers one Retry button on the next tier, with its cost, and starts a handoff that keeps the conversation', async ({ page }) => {
  const projectId = ((await (await page.request.post('/api/projects', { headers: headers(), data: { path: plain() } })).json()) as Json).project.id as string;
  const sid = ((await (await page.request.post('/api/sessions', { headers: headers(), data: { projectId, provider: 'claude', prompt: 'Retry check' } })).json()) as Json).session.id as string;
  await expect.poll(async () => ((await (await page.request.get(`/api/sessions/${sid}`, { headers: headers() })).json()) as Json).session.status, { timeout: 30_000 }).toBe('failed');
  await page.route(new RegExp(`/api/sessions/${sid}$`), async (route) => {
    const real = (await (await route.fetch()).json()) as Json;
    await route.fulfill({ json: { ...real, session: { ...real.session, routing: { decisionId: 'dec-0' } } } });
  });
  const seen = await mockEscalation(page);

  await page.goto(`/#/sessions/${projectId}/${sid}`);
  const retry = page.getByRole('button', { name: 'Retry on strong' });
  await expect(retry).toBeVisible();
  await expect(retry).toContainText('(about $0.40)');
  expect(seen.escalations[0]).toMatchObject({ sessionId: sid, preview: true });
  const opened = page.waitForRequest(/\/api\/sessions\/handed-off$/);
  await retry.click();
  await expect.poll(() => seen.handoffs.length).toBe(1);
  expect(seen.handoffs[0].url).toContain(`/api/sessions/${sid}/handoff`);
  expect(seen.handoffs[0].body).toMatchObject({ profileId: 'claude:opus', decisionId: 'dec-1', profile: 'standard' });
  await opened;
});

test('the card gate panel offers the same button when the gate blocks, naming the gate as the reason', async ({ page }) => {
  const projectId = ((await (await page.request.post('/api/projects', { headers: headers(), data: { path: plain() } })).json()) as Json).project.id as string;
  const cardId = ((await (await page.request.post(`/api/projects/${projectId}/board/cards`, { headers: headers(), data: { title: 'Gate retry card' } })).json()) as Json).card.id as string;
  await page.request.post(`/api/projects/${projectId}/board/cards/${cardId}/move`, { headers: headers(), data: { status: 'in_review' } });
  const withSession = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(withSession);
    if (!v || typeof v !== 'object') return v;
    const copy = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withSession(x)]));
    return (v as Json).id === cardId ? { ...copy, sessionIds: ['gate-session'] } : copy;
  };
  await page.route(/\/board\/cards(\/[^/?]+)?(\?.*)?$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({ json: withSession(await (await route.fetch()).json()) });
  });
  await page.route(/\/board\/cards\/[^/]+\/gate$/, (route) => route.fulfill({ json: { gate: { cardId, sessionId: 'gate-session', state: 'blocked', notice: null, reasons: [{ criterionId: 'c', text: 'The checks did not pass.', overridable: false }], checker: null, builtAt: new Date().toISOString() } } }));
  const seen = await mockEscalation(page);

  await page.goto(`/#/work/${projectId}`);
  await page.locator(`[data-card-open="${cardId}"]`).click();
  const panel = page.getByRole('complementary', { name: 'Card detail' });
  const retry = panel.getByRole('button', { name: 'Retry on strong' });
  await expect(retry).toBeVisible();
  expect(seen.escalations[0]).toMatchObject({ sessionId: 'gate-session', preview: true, signal: 'gate-blocked' });
  await retry.click();
  await expect.poll(() => seen.handoffs.length).toBe(1);
  expect(seen.escalations.at(-1)).toMatchObject({ sessionId: 'gate-session', signal: 'gate-blocked' });
  expect(seen.handoffs[0].url).toContain('/api/sessions/gate-session/handoff');
  expect(seen.handoffs[0].body).toMatchObject({ decisionId: 'dec-1' });
});
