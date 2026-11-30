import { expect, test } from '@playwright/test';

// The bridge here has no Chat model, so ERZA's answers are given in flight; what is checked is the conversation the page keeps.
test('a conversation with ERZA keeps its turns, sends them with a follow-up, and an answer leads to where it came from', async ({ page }) => {
  const asked: { text: string; history: { asked: string; answered: string }[] }[] = [];
  await page.route('**/api/assistant/route', async (route) => {
    const body = route.request().postDataJSON() as (typeof asked)[number];
    asked.push(body);
    const text = asked.length === 1 ? 'You prefer short answers.' : 'And you review anything that touches production.';
    await route.fulfill({ json: { decision: { route: 'answer', confidence: 0.9, reason: 'a question' }, answer: { text, sources: ['memory'] } } });
  });

  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  await box.fill('What do you know about how I work?');
  await box.press('Enter');
  const talk = page.getByRole('list', { name: 'Your conversation with ERZA' });
  await expect(talk).toContainText('You prefer short answers.');
  await expect(box).toHaveValue('');

  await box.fill('Anything else?');
  await box.press('Enter');
  await expect(talk.locator(':scope > li')).toHaveCount(2);
  await expect(talk).toContainText('And you review anything that touches production.');
  expect(asked[0].history).toEqual([]);
  expect(asked[1].history).toEqual([{ asked: 'What do you know about how I work?', answered: 'You prefer short answers.' }]);

  await talk.locator(':scope > li').last().getByRole('button', { name: 'Memory' }).click();
  await expect(page.getByRole('heading', { name: 'Memory', level: 1 })).toBeVisible();

  await page.goto('/#/home');
  await expect(page.getByRole('list', { name: 'Your conversation with ERZA' })).toHaveCount(0);
});

test('with no Chat model the error offers Models, and asking again does not stack errors', async ({ page }) => {
  // No agent either: with one, the question goes to a new chat instead (ask-first.spec.ts).
  await page.route('**/api/agents/profiles', async (route) => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...(await r.json()), profiles: [] } }); });
  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  for (const q of ['First question', 'Second question']) { await box.fill(q); await box.press('Enter'); }
  const alerts = page.getByRole('alert').filter({ hasText: 'needs a Chat model' });
  await expect(alerts).toHaveCount(1);
  await alerts.getByRole('button', { name: 'Open Models' }).click();
  await expect(page.getByRole('heading', { name: 'Models', level: 1 })).toBeVisible();
});

test('a proposal says which model decided, and why the Chat model did when the Decisions model could not', async ({ page }) => {
  const proposal = { id: 'p1', route: 'open', target: 'models', label: 'Open Models', projectId: null, expiresAt: new Date(Date.now() + 600_000).toISOString(), risk: [], startsAt: null };
  const replies = [
    { decision: { route: 'open', target: 'models', confidence: 0.9, reason: 'The Decisions model read this as open.', decidedBy: 'decisions' }, proposalId: 'p1', proposal },
    { decision: { route: 'open', target: 'models', confidence: 0.9, reason: 'open', decidedBy: 'chat', typedSkipped: 'low-confidence' }, proposalId: 'p1', proposal },
  ];
  await page.route('**/api/assistant/route', (route) => route.fulfill({ json: replies.shift() }));
  await page.goto('/#/home');
  const box = page.getByLabel('Ask ERZA');
  await box.fill('open models');
  await box.press('Enter');
  const card = page.getByRole('group', { name: 'Proposal' });
  await expect(card).toContainText('decided by the Decisions model');
  await box.fill('open models again');
  await box.press('Enter');
  await expect(card).toContainText("decided by the Chat model, because the Decisions model's answer was not used: it was not sure");
});
