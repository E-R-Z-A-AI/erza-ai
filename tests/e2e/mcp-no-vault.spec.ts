import { expect, test } from '@playwright/test';

// Windows always has a vault, so the server's no-vault answer is played once; the choice and the retry are real.
test('a secret header with no vault asks in place, saves the choice, and adds the connection', async ({ page }) => {
  let refused = false;
  await page.route('**/api/mcp/connections', async (route) => {
    if (route.request().method() !== 'POST' || refused) return route.fallback();
    refused = true;
    await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: 'This computer has no vault to encrypt the secret, so nothing was saved.', code: 'mcp-secret-no-vault' }) });
  });
  const call = (method: string, path: string, body?: unknown) => page.evaluate(async ({ method, path, body }) => {
    const r = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => null) };
  }, { method, path, body });

  await page.goto('/#/mcp');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('MCP');
  await page.getByLabel('Name').fill('novault-docs');
  await page.getByLabel('Address').fill('https://mcp.example.test/mcp');
  await page.getByLabel('Header (optional)').fill('Authorization');
  await page.getByLabel('Header value').fill('Bearer test');
  await page.getByRole('button', { name: 'Add connection' }).click();

  const dialog = page.getByRole('dialog', { name: 'This computer cannot encrypt the secret' });
  await expect(dialog).toBeVisible();
  try {
    await dialog.getByRole('button', { name: 'Keep it in a file only I can read' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('novault-docs').first()).toBeVisible();
    const setting = (await call('GET', '/api/settings')).json.settings.find((s: { key: string }) => s.key === 'ACC_MCP_SECRETS_NO_VAULT');
    expect(setting.value).toBe('plain');
  } finally {
    const listed = (await call('GET', '/api/mcp/connections')).json.connections.find((c: { name: string }) => c.name === 'novault-docs');
    if (listed) expect((await call('DELETE', `/api/mcp/connections/${listed.id}`)).status).toBe(200);
    expect((await call('DELETE', '/api/settings/ACC_MCP_SECRETS_NO_VAULT', {})).status).toBe(200);
  }
});

test('a refused connection says so inside the add form, not only at the top of the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/mcp');
  const form = page.locator('form', { has: page.getByRole('heading', { name: 'Add a remote server' }) });
  await form.getByLabel('Name').fill('bad name!');
  await form.getByLabel('Address').fill('https://mcp.example.test/mcp');
  await form.getByRole('button', { name: 'Add connection' }).click();
  await expect(form.getByText('Give the connection a short name')).toBeVisible();
  await expect(page.getByText('That did not work')).toHaveCount(0);
});
