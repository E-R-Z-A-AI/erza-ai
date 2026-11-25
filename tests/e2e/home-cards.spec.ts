import { expect, test, type Page } from '@playwright/test';

const now = new Date().toISOString();
const call = (label: string, done: string, path = '/api/e2e-cards/settle') => ({ label, done, method: 'POST', path });
const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'session', projectId: 'p1', projectName: 'Orders', title: `Title ${id}`, detail: `Detail ${id}`, since: now, tone: 'neutral',
  open: { label: 'Look at it', view: 'sessions', projectId: 'p1' }, action: call('Accept', `Accepted ${id}`), dismiss: call('Reject', `Rejected ${id}`), ...over,
});
const memory = (id: string) => item(id, { kind: 'memory', projectId: null, projectName: null, title: `Remember ${id}`, action: call('Remember', 'Remembered'), dismiss: null });

// The bridge here has no inbox of its own to speak of; the list is given in flight, and the settle calls are counted.
async function serve(page: Page, items: unknown[]) {
  const sent: string[] = [];
  await page.route('**/api/inbox', (route) => route.fulfill({ json: { items: sent.length ? [] : items, counts: {}, total: sent.length ? 0 : items.length, unavailable: [] } }));
  // Projects registered by earlier specs add note cards; these tests count only the given items.
  await page.route('**/api/home', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), attention: [] } }));
  await page.route('**/api/e2e-cards/settle', (route) => { sent.push(route.request().url()); return route.fulfill({ json: {} }); });
  await page.addInitScript(() => { try { localStorage.setItem('acc-first-run-skipped', '1'); } catch { /* none */ } });
  return sent;
}

const cards = (page: Page) => page.locator('article.dq');

test('keys A to E and L work on a focused card, a settled card becomes a bubble and Undo brings it back', async ({ page }) => {
  const sent = await serve(page, [item('a'), item('b'), item('c')]);
  await page.goto('/#/home');
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByText('0 of 3 decided')).toBeVisible();

  await cards(page).first().focus();
  await page.keyboard.press('a');
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByText('Accept · Title a')).toBeVisible();
  await expect(page.getByText('1 of 3 decided')).toBeVisible();
  const toast = page.getByRole('status').filter({ hasText: 'Accepted a' });
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByText('Accept · Title a')).toHaveCount(0);
  expect(sent).toEqual([]);

  await cards(page).nth(1).focus();
  await page.keyboard.press('b');
  await expect(page.getByText('Reject · Title b')).toBeVisible();
  await page.getByRole('status').filter({ hasText: 'Rejected b' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(() => sent.length).toBe(1);
});

test('the keys never fire while typing in the composer', async ({ page }) => {
  await serve(page, [item('a')]);
  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  await box.click();
  await page.keyboard.type('a b l');
  await expect(box).toHaveValue('a b l');
  await expect(cards(page)).toHaveCount(1);
  await expect(page.getByText('Set aside for later')).toHaveCount(0);
});

test('Later sets a card aside to the end of the list, and only for this visit', async ({ page }) => {
  await serve(page, [item('a'), item('b')]);
  await page.goto('/#/home');
  await cards(page).first().focus();
  await page.keyboard.press('l');
  await expect(page.getByText('Set aside for later').first()).toBeVisible();
  await expect(page.getByText('0 of 2 decided · 1 for later')).toBeVisible();
  await expect(cards(page).first()).toContainText('Title b');
  await page.reload();
  await expect(cards(page).first()).toContainText('Title a');
});

test('only three cards show, the rest wait behind Show more, and one crimson primary leads', async ({ page }) => {
  await serve(page, ['a', 'b', 'c', 'd', 'e'].map((id) => item(id)));
  await page.goto('/#/home');
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator('article.dq.lead')).toHaveCount(1);
  await expect(page.locator('article.dq.lead .dq-pri')).not.toHaveClass(/grant/);
  await page.getByRole('button', { name: 'Show 2 more' }).click();
  await expect(cards(page)).toHaveCount(5);
});

test('an answer that allows is green even on the leading card', async ({ page }) => {
  await serve(page, [item('al', { kind: 'approval', action: { ...call('Allow', 'Allowed'), body: { decision: 'allow' } } })]);
  await page.goto('/#/home');
  await expect(page.locator('article.dq.lead .dq-pri')).toHaveText(/^Allow/);
  await expect(page.locator('article.dq.lead .dq-pri')).toHaveClass(/grant/);
});

test('several memories fold into one card that splits one by one, and a card the tier rules keep out of the Inbox opens its session', async ({ page }) => {
  await serve(page, [memory('m1'), memory('m2'), item('ap', { kind: 'approval', action: null, dismiss: null, title: 'Run a shell command' })]);
  await page.goto('/#/home');
  await expect(cards(page)).toHaveCount(2);
  const folded = cards(page).filter({ hasText: '2 things to remember' });
  await expect(folded).toContainText('Remember all 2');
  await folded.focus();
  await page.keyboard.press('b');
  await expect(cards(page)).toHaveCount(3);
  await expect(page.getByText('Split into 2 cards')).toBeVisible();

  const approval = cards(page).filter({ hasText: 'Run a shell command' });
  await expect(approval.getByRole('button', { name: /^Look at it/ })).toBeVisible();
  await approval.focus();
  await expect(approval).toContainText('Open the chat to decide.');
});

test('with nothing left it says so in one sentence', async ({ page }) => {
  const sent = await serve(page, [item('a')]);
  await page.goto('/#/home');
  await cards(page).first().focus();
  await page.keyboard.press('a');
  await page.getByRole('status').filter({ hasText: 'Accepted a' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(page.getByText('All caught up. I will tell you when something needs you.').first()).toBeVisible();
});

test('a quiet inbox gives one plain greeting', async ({ page }) => {
  await serve(page, []);
  await page.goto('/#/home');
  await expect(page.getByText('Nothing needs you.', { exact: false }).first()).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
});
