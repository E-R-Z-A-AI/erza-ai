import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { signedIn } from './token.ts';

// The person's search of past conversations against the real bridge and its real index. The session is real: the
// runtime cannot start here, so its record holds the person's request. Only the list and the conversation's length are
// routed in flight, as the chat specs do, so the list offers its search box and the message lies far above the end.
const fixtures = () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', '..', '.acc-test', 'e2e-fixtures.json'), 'utf8')) as { plain: string };

type Json = Record<string, any>;

async function setup(page: Page) {
  const headers = signedIn();
  const projectId = ((await (await page.request.post('/api/projects', { headers, data: { path: fixtures().plain } })).json()) as Json).project.id as string;
  const started = await page.request.post('/api/sessions', { headers, data: { projectId, provider: 'claude', prompt: 'Decide the rounding rule for invoices: استخدم التقريب المصرفي' } });
  const id = ((await started.json()) as Json).session.id as string;
  await expect.poll(async () => ((await (await page.request.get(`/api/sessions/${id}`, { headers })).json()) as Json).session.status, { timeout: 30_000 }).toBe('failed');

  const at = new Date().toISOString();
  const others = Array.from({ length: 7 }, (_, i) => ({ id: `other-${i}`, provider: 'claude', projectId, projectName: 'notes-site', root: fixtures().plain, title: `Other talk ${i}`, status: 'completed', createdAt: at, updatedAt: at, providerSessionId: null, model: null, mode: 'default', turn: 1, droppedEvents: 0, lastResult: null, pendingApprovals: 0, eventCount: 0, failure: null, stop: null, events: [] }));
  await page.route(/\/api\/sessions\?projectId=/, async (route) => {
    const real = ((await (await route.fetch()).json()) as Json).sessions as Json[];
    await route.fulfill({ json: { sessions: [...others, ...real] } });
  });
  await page.route(/\/api\/sessions\/[^/?]+$/, async (route) => {
    const sid = route.request().url().split('/').pop()!;
    if (sid !== id) { await route.fulfill({ json: { session: others.find((o) => o.id === sid), provider: null } }); return; }
    const body = (await (await route.fetch()).json()) as Json;
    const last = body.session.events.at(-1).seq as number;
    const filler = Array.from({ length: 260 }, (_, i) => ({ kind: 'text', text: `Later paragraph ${i}: ${'filler words '.repeat(20)}`, seq: last + 1 + i, at, turn: 1 }));
    await route.fulfill({ json: { ...body, session: { ...body.session, events: [...body.session.events, ...filler] } } });
  });
  return { projectId, id };
}

test('a past message is found from the Sessions list and from Ctrl+K, and opens at that message', async ({ page }) => {
  const { projectId } = await setup(page);
  await page.goto(`/#/sessions/${projectId}`);
  const list = page.getByRole('navigation', { name: 'Chats in this project' });
  await list.getByRole('textbox', { name: 'Find a chat' }).fill('التقريب');

  const messages = list.getByRole('region', { name: 'Messages' });
  const hit = messages.getByRole('button').filter({ has: page.locator('mark', { hasText: 'التقريب' }) });
  await expect(hit).toHaveCount(1);
  await expect(hit).toContainText('You');
  await expect(hit).toContainText('Decide the rounding rule');
  await hit.click();

  const session = page.getByRole('region', { name: 'Chat', exact: true });
  const landed = session.locator('[data-landed]');
  await expect(landed).toHaveCount(1);
  await expect(landed).toContainText('استخدم التقريب المصرفي');
  await expect(landed).toBeInViewport();
  await expect(session.locator('[data-landed]')).toHaveCount(0, { timeout: 10_000 });

  await messages.getByRole('combobox', { name: 'Said by' }).selectOption('agent');
  await expect(messages.getByText('No message says “التقريب”.')).toBeVisible();

  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight }));
  await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Search ERZA' }).fill('"rounding rule"');
  const option = page.getByRole('option').filter({ has: page.locator('mark') });
  await expect(option).toHaveCount(1);
  await option.click();
  await expect(session.locator('[data-landed]')).toBeInViewport();
});
