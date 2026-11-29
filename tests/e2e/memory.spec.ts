import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

// The Memory page in the browser: a decision with its reason, the profile hints, search, and phone width.
test('memory: remember a decision with its reason, find it, and see what the profile still lacks', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#/memory');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Memory');
  await expect(page.getByText('Nothing remembered yet')).toBeVisible();

  const form = page.getByRole('form', { name: 'Remember something' });
  await form.getByLabel('What to remember').fill('Keep the monthly plan');
  await form.getByRole('radio', { name: 'Decision' }).click();
  await expect(form.getByLabel('What was decided')).toHaveValue('Keep the monthly plan');
  await form.getByLabel('Why').fill('Cash flow matters more this quarter');
  await form.getByRole('button', { name: 'Remember' }).click();
  const decisions = page.getByRole('region', { name: 'Decisions' });
  await expect(decisions).toContainText('Keep the monthly plan');
  await expect(decisions).toContainText('Reason: Cash flow matters more this quarter');

  await page.getByLabel('Search memories').fill('yearly');
  await expect(page.getByText('Nothing matches')).toBeVisible();
  await page.getByRole('button', { name: 'clear the filters' }).click();
  await expect(decisions).toBeVisible();

  const knows = page.getByRole('region', { name: 'What an agent knows about you' });
  await expect(knows).toContainText('0 of 3');
  await page.getByRole('textbox', { name: 'About you' }).fill('I am a designer. Be direct and concise. Never publish without a draft.');
  await expect(knows).toContainText('3 of 3');

  await page.setViewportSize({ width: 390, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test('memory: rejected suggestions held back can be cleared, and the clear undone', async ({ page }) => {
  const dir = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-data-${process.env.ACC_E2E_RUN}`, 'memory');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'rejected.json'), JSON.stringify([{ key: 'a'.repeat(64), session: 's1', at: new Date().toISOString(), seen: [] }]));
  await page.goto('/#/memory');
  const line = page.getByText('1 rejected suggestion is not offered again.');
  await expect(line).toBeVisible();

  await line.getByRole('button', { name: 'Clear' }).click();
  await expect(line).toBeHidden();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(line).toBeVisible();

  await line.getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('region', { name: 'Notifications' }).getByRole('button', { name: 'Dismiss' }).last().click();
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(dir, 'rejected.json'), 'utf8'))).toEqual([]);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Memory');
  await expect(line).toBeHidden();
});

test('memory: every item says why it exists, what it is based on, its project, and whether it was used; filters narrow both lists', async ({ page }) => {
  const dir = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-data-${process.env.ACC_E2E_RUN}`, 'memory');
  fs.mkdirSync(path.join(dir, 'entries'), { recursive: true });
  const at = '2026-11-01T00:00:00.000Z';
  const proposal = (id: string, text: string, source: string, extra: object) => ({ id, kind: 'preference', text, projectId: null, sessionId: `s-${id}`, sessionTitle: `Chat ${id}`, source, confidence: 0.9, createdAt: at, ...extra });
  fs.writeFileSync(path.join(dir, 'proposed.json'), JSON.stringify([
    proposal('rule1', 'Answer in short paragraphs', 'rule', { because: 'Your own sentence said it should always or never be so.', seen: 2 }),
    proposal('model1', 'Deploys go out on Sundays', 'model', { kind: 'fact', because: 'The chat model judged your words worth keeping (90% sure).', quote: 'we always deploy on Sundays', from: 'person' }),
  ]));
  fs.writeFileSync(path.join(dir, 'entries', 'clear-new.md'), `---
kind: fact
created: ${at}
source: session
source_ref: sess-1
basis: model
basis_because: The chat model judged your words worth keeping (80% sure).
basis_quote: the office is in Amman
basis_from: person
basis_title: Planning chat
---
The office is in Amman
`);
  fs.writeFileSync(path.join(dir, 'entries', 'clear-old.md'), `---
kind: fact
created: ${at}
source: file
---
An older note from before sources were kept
`);
  fs.writeFileSync(path.join(dir, 'usage.json'), JSON.stringify({ 'clear-new': { count: 3, last: at } }));
  await page.goto('/#/memory');

  const queue = page.getByRole('region', { name: 'To remember' });
  const rule = queue.getByRole('listitem').filter({ hasText: 'Answer in short paragraphs' });
  await expect(rule).toContainText('Your own sentence said it should always or never be so. Also seen in 2 more chats.');
  await expect(rule).toContainText('All projects');
  await expect(queue.getByRole('listitem').filter({ hasText: 'Deploys go out on Sundays' })).toContainText('You said: “we always deploy on Sundays”');

  const entry = page.getByRole('listitem').filter({ hasText: 'The office is in Amman' });
  await expect(entry).toContainText('The chat model judged your words worth keeping (80% sure).');
  await expect(entry).toContainText('Planning chat');
  await expect(entry).toContainText('Used in 3 chats');
  const old = page.getByRole('listitem').filter({ hasText: 'An older note' });
  await expect(old).toContainText('Not recorded');
  await expect(old).toContainText('Not used yet');

  await page.getByRole('combobox', { name: 'Source' }).selectOption('rule');
  await expect(queue.getByRole('listitem')).toHaveCount(1);
  await expect(entry).toBeHidden();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(entry).toBeVisible();
  await page.getByRole('combobox', { name: 'Project' }).selectOption('all');
  await expect(old).toBeVisible();
});
