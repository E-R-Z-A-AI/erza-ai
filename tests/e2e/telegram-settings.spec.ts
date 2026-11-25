import { expect, test } from '@playwright/test';

const SWITCHES = ['Approve deleting from Telegram', 'Approve sending and sharing from Telegram', 'Approve payments from Telegram', 'Approve running commands from Telegram', 'Talk with ERZA from Telegram'];

test('telegram: the risky switches start off, ask before turning on, keep the value on Escape, and fit a phone', async ({ page }) => {
  const puts: { value: string; confirmDangerous: boolean }[] = [];
  page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/api/settings/ACC_APPROVAL_CHANNEL_ALLOW_DELETE')) puts.push(r.postDataJSON()); });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto('/#/settings//security');
  const group = page.locator('section', { has: page.getByRole('heading', { name: 'Telegram', exact: true }) });
  await expect(group).toBeVisible();
  await expect(group.getByText('Owner chat:')).toBeVisible();
  await expect(group.getByText('Not paired', { exact: true })).toBeVisible();
  await expect(group.getByRole('heading', { name: 'What the owner chat may do' })).toBeVisible();
  for (const name of SWITCHES) await expect(group.getByRole('checkbox', { name: new RegExp(`^${name}`) })).not.toBeChecked();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  const remove = group.getByRole('checkbox', { name: new RegExp(`^${SWITCHES[0]}`) });
  await remove.click();
  const dialog = page.getByRole('dialog', { name: 'Set “Approve deleting from Telegram” to On?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Whoever holds your Telegram account');
  await expect(dialog.getByRole('button', { name: 'Keep it as it is' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(remove).not.toBeChecked();
  expect(puts.every((p) => p.confirmDangerous !== true)).toBe(true);

  await remove.click();
  await dialog.getByRole('button', { name: 'Change it' }).click();
  await expect(remove).toBeChecked();
  expect(puts.at(-1)?.confirmDangerous).toBe(true);
  await remove.click();
  await expect(remove).not.toBeChecked();
});
