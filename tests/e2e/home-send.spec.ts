import { expect, test } from '@playwright/test';

// The live instance's router alone took 3.5 to 5.2 s per request; the reply here is held as long.
const ROUTE_MS = 5_200;

test('a message shows at once with a thinking bubble while the reply is on its way, and Enter cannot send it twice', async ({ page }) => {
  let calls = 0;
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route('**/api/assistant/route', async (route) => {
    calls++;
    await Promise.race([held, new Promise((r) => setTimeout(r, ROUTE_MS))]);
    await route.fulfill({ json: { decision: { route: 'answer', confidence: 0.9, reason: 'a greeting' }, answer: { text: 'Hello.', sources: [] } } });
  });
  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  await box.fill('hi');
  const talk = page.getByRole('list', { name: 'Your conversation with ERZA' });
  const started = Date.now();
  await box.press('Enter');
  await expect(talk).toContainText('hi', { timeout: 1_000 });
  const shown = Date.now() - started;
  await expect(talk.getByRole('status')).toHaveText('Thinking…');
  await expect(box).toHaveValue('');
  await box.fill('still typing');
  await box.press('Enter');
  await expect(box).toHaveValue('still typing');
  test.info().annotations.push({ type: 'enter-to-message-ms', description: String(shown) });
  expect(shown).toBeLessThan(1_000);
  release();
  await expect(talk).toContainText('Hello.');
  await expect(talk.getByText('Thinking…')).toHaveCount(0);
  expect(calls).toBe(1);
});

test('a request that needs tools becomes a chat proposal under the message, which keeps showing', async ({ page }) => {
  const proposal = { id: 'p-browser', route: 'session', target: 'personal', label: 'Start a session in Personal: open browser', projectId: null, expiresAt: new Date(Date.now() + 600_000).toISOString(), risk: [], startsAt: null };
  await page.route('**/api/assistant/route', (route) => route.fulfill({ json: { decision: { route: 'session', target: 'personal', confidence: 0.9, reason: 'needs a browser', decidedBy: 'chat' }, proposalId: proposal.id, proposal } }));
  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  await box.fill('open browser');
  await box.press('Enter');
  await expect(page.getByRole('list', { name: 'Your conversation with ERZA' })).toContainText('open browser');
  const card = page.getByRole('group', { name: 'Proposal' });
  await expect(card).toContainText('Start a session in Personal: open browser');
  await expect(card.getByRole('button', { name: 'Confirm' })).toBeEnabled();
  await expect(page.getByText('Thinking…')).toHaveCount(0);
});

test('when sending fails the message stays shown with the reason, and the words go back into the box', async ({ page }) => {
  await page.route('**/api/assistant/route', (route) => route.fulfill({ status: 502, json: { error: 'The Chat model did not answer.' } }));
  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  await box.fill('hi');
  await box.press('Enter');
  await expect(page.getByRole('alert').filter({ hasText: 'did not answer' })).toContainText('did not answer');
  await expect(box).toHaveValue('hi');
  const talk = page.getByRole('list', { name: 'Your conversation with ERZA' });
  await expect(talk).toContainText('hi');
  await expect(talk.getByText('Thinking…')).toHaveCount(0);
});

test('with no Chat model set up, the real server refuses the send and Home says so in plain words beside the message', async ({ page }) => {
  // No agent either: with one, the question goes to a new chat instead (ask-first.spec.ts).
  await page.route('**/api/agents/profiles', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...(await r.json()), profiles: [] } }); });
  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  await box.fill('what is on my board today');
  const answered = page.waitForResponse('**/api/assistant/route');
  await box.press('Enter');
  expect((await answered).status()).toBe(409);
  await expect(page.getByRole('list', { name: 'Your conversation with ERZA' })).toContainText('what is on my board today');
  await expect(page.getByRole('alert').filter({ hasText: 'needs a Chat model' })).toContainText('needs a Chat model');
  await expect(page.getByRole('button', { name: 'Open Models' })).toBeVisible();
  await expect(box).toHaveValue('what is on my board today');
});
