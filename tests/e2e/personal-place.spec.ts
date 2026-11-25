import { expect, test } from '@playwright/test';
import type { AssistantRouteResponse } from '../../contracts/api.ts';

// Personal shows what is going on first; asking lives on Home alone, so Personal carries no second box.
test('Personal shows what is going on before anything is asked, and Home answers the quick question', async ({ page }) => {
  await page.goto('/#/personal');
  const status = page.getByRole('region', { name: 'What is going on' });
  await expect(status).toBeVisible();
  await expect(status).toContainText(/Waiting for you|Nothing is waiting for you/);
  await expect(page.getByRole('region', { name: 'Quick answer' })).toHaveCount(0);

  await page.goto('/#/home');
  const answered = page.waitForResponse((r) => r.url().endsWith('/api/assistant/route') && r.request().method() === 'POST');
  await page.getByLabel('Ask ERZA').first().fill('What is waiting for me?');
  await page.getByRole('button', { name: 'Ask', exact: true }).first().click();
  const fromHome = (await (await answered).json()) as AssistantRouteResponse;
  expect(fromHome.answer?.personal).toMatchObject({ route: 'status', routedBy: 'rule', modelFree: true, warning: null });
});
