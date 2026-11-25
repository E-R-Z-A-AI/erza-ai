import { expect, test } from '@playwright/test';
import type { AnswerSummary } from '../../contracts/api.ts';

test('an answer on Home can be marked, and the same question asked again is counted', async ({ page }) => {
  const summary = async () => (await (await page.request.get('/api/personal/answers/summary')).json()) as AnswerSummary;
  const before = await summary();
  const marked = (s: AnswerSummary) => s.routes.reduce((n, r) => n + r.marked.useful, 0);

  await page.goto('/#/home');
  const quick = page.getByRole('main');
  const question = `What is waiting for me? (${Date.now()})`;
  const ask = async () => {
    const answered = page.waitForResponse((r) => r.url().endsWith('/api/assistant/route') && r.request().method() === 'POST');
    await quick.getByLabel('Ask ERZA').first().fill(question);
    await quick.getByRole('button', { name: 'Ask', exact: true }).first().click();
    await answered;
  };

  await ask();
  await ask();
  const marks = quick.getByRole('group', { name: 'Was this answer useful?' }).last();
  await expect(marks.getByRole('button', { name: 'Useful' })).toBeVisible();
  await expect(marks.getByRole('button', { name: 'Partly' })).toBeVisible();
  await expect(marks.getByRole('button', { name: 'Wasted' })).toBeVisible();
  await marks.getByRole('button', { name: 'Useful' }).click();
  await expect(marks.getByRole('button', { name: 'Useful' })).toHaveAttribute('aria-pressed', 'true');

  const after = await summary();
  expect(after.answers - before.answers).toBe(2);
  expect(marked(after) - marked(before)).toBe(1);
  expect(after.askedAgain - before.askedAgain).toBe(1);
});
