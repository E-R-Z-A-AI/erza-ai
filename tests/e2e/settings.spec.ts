import { expect, test } from '@playwright/test';

const section = (page: import('@playwright/test').Page) => page.getByRole('region', { name: /^(General|Voice|Advanced|Search results)$/ });

test('settings: one section at a time, kept in the address, and found by search', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/#/settings');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  const nav = page.getByRole('navigation', { name: 'Settings sections' });
  await expect(nav.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'New chats' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Voice', exact: true })).toHaveCount(0);

  await nav.getByRole('link', { name: 'Voice' }).click();
  await expect(page).toHaveURL(/#\/settings\/[^/]*\/voice$/);
  await expect(page.getByRole('heading', { name: 'Voice', exact: true })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'New chats' })).toBeVisible();

  await page.goto('/#/settings//computer');
  await expect(page.getByText("New separate copies are kept outside ERZA's own folder", { exact: false })).toBeVisible();
  const health = page.locator('section', { has: page.getByRole('heading', { name: /^Health check/ }) });
  await expect(health).toContainText('What ERZA needs on this computer');
  await expect(health.getByText(/^(Passed|Look at|Failing|Skipped)$/).first()).toBeVisible();
  await health.getByRole('button', { name: 'Check again' }).click();
  await expect(health.getByRole('button', { name: 'Check again' })).toBeEnabled();

  await page.goto('/#/settings//advanced');
  await expect(page.locator('summary', { hasText: /^Voice\s*\d+$/ })).toBeVisible();

  await page.getByLabel('Search settings').fill('silence');
  await expect(section(page)).toContainText('ACC_VOICE_SILENCE_MS');
  await section(page).getByRole('link', { name: 'Open Voice' }).first().click();
  await expect(page.getByRole('heading', { name: 'Voice', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('settings: the Voice section keeps a basic change, locks paths to .env, and fits a phone', async ({ page }) => {
  await page.goto('/#/settings//voice');
  const voice = page.getByRole('region', { name: 'Voice' });
  await expect(voice.getByLabel('Dictation language', { exact: true })).toBeVisible();
  await voice.getByLabel('Dictation language', { exact: true }).selectOption('ar');
  await expect(voice.getByLabel('Dictation language', { exact: true })).toHaveValue('ar');
  await expect(page.getByText('Piper:')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('region', { name: 'Voice' }).getByLabel('Dictation language', { exact: true })).toHaveValue('ar');

  const reply = page.getByLabel('Read answers aloud');
  await reply.check();
  await page.reload();
  await expect(page.getByLabel('Read answers aloud')).toBeChecked();

  await voice.locator('summary', { hasText: 'Advanced' }).click();
  await expect(page.getByText('ACC_VOICE_TTS_BIN=')).toBeVisible();
  await expect(page.getByLabel('Vocabulary prompt')).toBeVisible();
  await expect(page.getByText('Set only in .env on this computer.').first()).toBeVisible();

  await page.setViewportSize({ width: 390, height: 900 });
  await expect(page.getByRole('combobox', { name: /^Section/ })).toHaveValue('voice');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.getByRole('combobox', { name: /^Section/ }).selectOption('general');
  await expect(page.getByRole('heading', { name: 'New chats' })).toBeVisible();
});

test('settings: developer settings stay out of the lists until shown, unless changed, and search still finds them', async ({ page }) => {
  const key = 'ACC_CLI_POLL_MS';
  const listedKey = page.getByText(key, { exact: true });
  await page.goto('/#/settings//advanced');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
  await expect(page.getByText(/^\d+ hidden$/)).toBeVisible();
  await expect(listedKey).toHaveCount(0);
  await page.getByLabel('Show developer settings').check();
  await expect(listedKey).toHaveCount(1);
  await page.getByLabel('Show developer settings').uncheck();
  await expect(listedKey).toHaveCount(0);

  const send = (method: 'PUT' | 'DELETE') => page.evaluate(async ({ key, method }) => (await fetch(`/api/settings/${key}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(method === 'PUT' ? { value: '750' } : {}) })).status, { key, method });
  expect(await send('PUT')).toBe(200);
  try {
    await page.reload();
    await expect(listedKey).toHaveCount(1);
  } finally {
    expect(await send('DELETE')).toBe(200);
  }

  await page.reload();
  await page.getByLabel('Search settings').fill(key);
  const results = section(page);
  await expect(results).toContainText('Developer setting: listed in');
  await results.getByRole('button', { name: 'Show developer settings' }).click();
  await expect(results.getByRole('link', { name: /^Open / })).toBeVisible();
});

test('settings: a risky choice asks first, Escape keeps the setting, and only the confirmed choice is sent as confirmed', async ({ page }) => {
  const puts: { value: string; confirmDangerous: boolean }[] = [];
  page.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/api/settings/ACC_DEFAULT_MODE')) puts.push(r.postDataJSON()); });
  await page.goto('/#/settings//general');
  const mode = page.locator('#setting-ACC_DEFAULT_MODE');
  const before = await mode.inputValue();
  const dialog = page.getByRole('dialog', { name: 'Start new chats with permissions bypassed?' });

  await mode.selectOption({ label: 'Bypass permissions (no approvals)' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Keep asking me' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(mode).toHaveValue(before);
  expect(puts).toEqual([]);

  await mode.selectOption({ label: 'Bypass permissions (no approvals)' });
  await dialog.getByRole('button', { name: 'Keep asking me' }).click();
  await expect(dialog).toHaveCount(0);
  expect(puts).toEqual([]);

  await mode.selectOption({ label: 'Bypass permissions (no approvals)' });
  await dialog.getByRole('button', { name: 'Bypass for new chats' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => puts.length).toBe(1);
  expect(puts[0].confirmDangerous).toBe(true);
  await expect(mode).toHaveValue(puts[0].value);

  const { signedIn } = await import('./token.ts');
  await page.request.delete('/api/settings/ACC_DEFAULT_MODE', { headers: signedIn(), data: { confirmDangerous: false } });
});
