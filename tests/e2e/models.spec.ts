import { expect, test } from '@playwright/test';

const entry = (n: number) => ({ id: `model-${n}`, provider: 'acme', runtimes: ['claude', 'api'], contextTokens: 8000, toolCalling: true, vision: false, caching: null, effort: null, price: null, local: false, minVramGb: null, source: 'https://example.test', checkedAt: null });

test('the model catalog shows its first rows and a Show all button that lists the rest', async ({ page }) => {
  await page.route('**/api/models/catalog', (route) => route.fulfill({ json: { entries: Array.from({ length: 14 }, (_, i) => entry(i + 1)), problem: null } }));
  await page.goto('/#/models//catalog');
  const catalog = page.getByRole('region', { name: 'Model catalog' });
  await expect(catalog.getByRole('listitem')).toHaveCount(10);
  await expect(catalog.getByRole('listitem').first()).toContainText('Runs in Claude Code, a model service.');
  await catalog.getByRole('button', { name: 'Show all 14 models' }).click();
  await expect(catalog.getByRole('listitem')).toHaveCount(14);
  await expect(catalog.getByRole('button', { name: /Show all/ })).toHaveCount(0);
});

test('Models opens on Agents, and each tab keeps its place in the address', async ({ page }) => {
  await page.goto('/#/models');
  const tabs = page.getByRole('tablist', { name: 'Models sections' });
  await expect(tabs.getByRole('tab', { name: 'Agents' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Add agent', exact: true })).toBeVisible();
  await tabs.getByRole('tab', { name: 'Agents' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Model services' })).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/#\/models\/[^/]*\/services$/);
  await tabs.getByRole('tab', { name: 'Routing' }).click();
  await expect(page.getByRole('region', { name: 'Routing', exact: true })).toBeVisible();
  await page.reload();
  await expect(tabs.getByRole('tab', { name: 'Routing' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Add agent', exact: true })).toHaveCount(0);
});

test('a state badge on a phone wraps only between words, never inside one', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/models//services');
  const label = page.getByText('Optional', { exact: true }).first();
  await expect(label).toBeVisible();
  const lines = await label.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)));
  expect(lines).toBe(1);
});

test('Model services offers one main button, the rest stay secondary', async ({ page }) => {
  await page.goto('/#/models//services');
  await expect(page.getByRole('button', { name: 'Set it up' }).first()).toBeVisible();
  expect(await page.locator('main button.bg-accent:visible').count()).toBeLessThanOrEqual(1);
});
