import { expect, test } from '@playwright/test';

test('between phone and wide screens a service opens as a drawer over the page, in view, and Escape closes it', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 760 });
  await page.goto('/#/apps');
  await page.getByLabel('Find a service').fill('slack');
  await page.getByRole('group', { name: /^Service Slack/ }).first().click();
  const detail = page.getByRole('complementary', { name: /^Service Slack/ }).first();
  await expect(detail).toBeInViewport();
  await expect(detail).toHaveCSS('position', 'fixed');
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(detail).toHaveCount(0);
});
