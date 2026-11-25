import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { dataDir } from '../../playwright.config.ts';
import { call, chain, openSteps, palette, publishApproved } from './workflow-support.ts';

const KEY = 'E2E-KEY-9f8e7d6c5b';
const seen: { url: string; key: string | undefined }[] = [];
let server: http.Server;
let origin = '';

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    seen.push({ url: req.url ?? '', key: req.headers['x-key'] as string | undefined });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ greeting: `hello ${new URL(req.url ?? '/', 'http://x').searchParams.get('name')}`, echo: req.headers['x-key'] }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const dir = path.join(dataDir, 'connections', 'services');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'e2ekeyed.json'), JSON.stringify({
    id: 'e2ekeyed', name: 'E2E Keyed', category: 'custom', icon: 'plug', docs: origin, baseUrl: origin, auth: { kind: 'api_key', in: 'header', name: 'X-Key' },
    actions: [{ id: 'greet', title: 'Greet someone', summary: 'Says hello.', method: 'GET', path: '/greet', query: { name: '{name}' }, input: { type: 'object', properties: { name: { type: 'string', title: 'Name' } }, required: ['name'] }, output: { extract: { greeting: 'greeting', echo: 'echo' } } }],
    triggers: [],
  }));
});
test.afterAll(() => { server.close(); });

test('an API-key service is connected in Apps, offered in the steps panel and run by a workflow', async ({ page }) => {
  await page.goto('/#/apps');
  await page.getByLabel('Find a service').fill('e2e keyed');
  await page.getByRole('group', { name: 'Service E2E Keyed' }).click();
  const detail = page.getByRole('complementary', { name: 'Service E2E Keyed' });
  await expect(detail.getByText('Not connected')).toBeVisible();
  await expect(detail.getByText('Greet someone')).toBeVisible();

  await detail.getByLabel('API key').fill(KEY);
  await detail.getByRole('button', { name: 'Connect E2E Keyed' }).click();
  await expect(detail.getByRole('list', { name: 'Connected accounts' })).toBeVisible();
  await expect(detail.getByText('Connected', { exact: true }).first()).toBeVisible();
  await expect(page.locator('body')).not.toContainText(KEY);

  const id = (await call(page, 'post', '/api/workflows', { name: 'Greeter' })).workflow.id as string;
  const def = chain([]);
  def.state = { greeting: { schema: {}, reducer: 'last' } };
  def.nodes.splice(1, 0, { id: 'greet', type: 'service.action', config: { connection: 'e2ekeyed', service: 'e2ekeyed', action: 'greet', input: { name: 'Zed' }, output: 'greeting' } });
  def.edges = [{ from: 'start', fromPort: 'next', to: 'greet', toPort: 'in' }, { from: 'greet', fromPort: 'next', to: 'end', toPort: 'in' }, { from: 'greet', fromPort: 'rejected', to: 'end', toPort: 'in' }];
  const made = await call(page, 'get', `/api/workflows/${id}`);
  await call(page, 'put', `/api/workflows/${id}/draft`, { revision: made.draft.revision, definition: def, layout: { nodes: {} } });
  expect((await publishApproved(page, id)).error).toBeUndefined();

  const { project } = await call(page, 'post', '/api/projects', { name: 'Loopback service' });
  await call(page, 'patch', `/api/projects/${project.id}`, { privateHosts: ['127.0.0.1', 'localhost'] });
  const { runId } = await call(page, 'post', `/api/workflows/${id}/runs`, { projectId: project.id });
  await expect.poll(async () => (await call(page, 'get', `/api/workflow-runs/${runId}`)).run.status, { timeout: 30_000 }).toBe('finished');
  const run = (await call(page, 'get', `/api/workflow-runs/${runId}`)).run;
  expect(run.values.greeting).toEqual({ greeting: 'hello Zed', echo: '[hidden]' });
  expect(seen.some((s) => s.url.startsWith('/greet?name=Zed') && s.key === KEY)).toBe(true);
  expect(JSON.stringify(run)).not.toContain(KEY);

  await page.goto(`/#/workflows/x/${id}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await openSteps(page);
  await palette(page).getByLabel('Find a step').fill('greet');
  const entry = palette(page).getByRole('button', { name: /^Greet someone/ });
  await expect(entry).toBeVisible();
  await expect(entry).not.toContainText('Connect');

  await page.goto(`/#/workflows/x/${id}/greet`);
  const account = page.locator('[data-field="connection"]');
  await expect(account).toHaveValue('e2ekeyed');
  await expect(account.locator('option')).toHaveText(['Choose a E2E Keyed account', await account.locator('option').nth(1).innerText()]);
  await expect(page.locator('[data-field="action"]')).toHaveValue('greet');
  await expect(page.getByText('Name *')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect another E2E Keyed account' })).toBeVisible();

  await page.goto('/#/apps');
  await page.getByLabel('Find a service').fill('e2e keyed');
  await page.getByRole('group', { name: 'Service E2E Keyed' }).click();
  await page.getByRole('complementary', { name: 'Service E2E Keyed' }).getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('complementary', { name: 'Service E2E Keyed' }).getByRole('list', { name: 'Connected accounts' })).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`the Apps list and the detail header show a brand mark (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/#/apps');
    const rows = page.getByRole('group', { name: /^Service / });
    await expect(rows.first()).toBeVisible();
    for (const row of await rows.all()) await expect(row.locator('[data-brand]')).toHaveCount(1);
    await expect(page.getByRole('group', { name: 'Service Gmail' }).locator('[data-brand="gmail"]')).toBeVisible();
    await expect(page.getByRole('group', { name: 'Service Slack' }).locator('[data-brand="monogram"]')).toBeVisible();
    await page.getByRole('group', { name: 'Service Gmail' }).click();
    await expect(page.getByRole('complementary', { name: 'Service Gmail' }).locator('[data-brand="gmail"]')).toBeVisible();
  });
}
