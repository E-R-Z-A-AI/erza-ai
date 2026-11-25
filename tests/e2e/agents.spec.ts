import { signedIn } from './token.ts';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';
import type { AgentProfilesResponse } from '../../contracts/agents.ts';

// "Add an agent", one path each, against the real bridge. The model server on this computer is a scripted one on
// loopback; only the search for running servers is routed, so this machine's own Ollama never shows up.
test.describe.configure({ mode: 'serial' });

let fake: http.Server;
let base = '';
let before = new Set<string>();
const listed = async (request: APIRequestContext) => ((await (await request.get('/api/agents/profiles', { headers: signedIn() })).json()) as AgentProfilesResponse).profiles;
test.beforeAll(async ({ request }) => {
  before = new Set((await listed(request)).map((p) => p.id));
  fake = http.createServer((req, res) => {
    const json = (body: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (req.url === '/api/tags') return json({ models: [{ name: 'tiny-coder:1b', size: 1_300_000_000, capabilities: ['completion', 'tools'] }] });
    if (req.url === '/v1/models') return json({ data: [{ id: 'tiny-coder:1b' }] });
    if (req.url === '/v1/responses') return json({ output: [{ type: 'function_call', name: 'ping', arguments: '{}' }] });
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
});
// Agents left behind change what Auto can pick in every later spec.
test.afterAll(async ({ request }) => {
  fake.closeAllConnections(); fake.close();
  for (const p of (await listed(request)).filter((q) => !q.builtin && !before.has(q.id))) await request.delete(`/api/agents/profiles/${p.id}`, { headers: signedIn() });
});

test('a model on this computer: found, tested, saved and ready to chat with', async ({ page }) => {
  await page.route(/\/api\/providers\/local/, (route) => route.fulfill({ json: { servers: [
    { label: 'Ollama on this computer', protocol: 'ollama', baseUrl: base, providerId: null, preset: null, running: true, problem: null,
      models: [{ id: 'tiny-coder:1b', bytes: 1_300_000_000, tools: true, chat: true }, { id: 'embedder', bytes: 600_000_000, tools: false, chat: false }] },
    { label: 'LM Studio on this computer', protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1', providerId: null, running: false, problem: 'Nothing answers at this address.', models: [],
      preset: { id: 'lm', label: 'LM Studio on this computer', protocol: 'openai-compatible', baseUrl: 'http://127.0.0.1:9/v1', docs: '', keyEnv: '', start: 'lms server start', install: 'https://lmstudio.example/download', library: '', keyPage: '', local: true } },
  ] } }));
  await page.goto('/#/models');
  await page.getByRole('button', { name: 'Add agent', exact: true }).click();
  const add = page.getByRole('region', { name: 'Add an agent' });
  await add.getByRole('button', { name: /A model on this computer/ }).click();
  await expect(add.getByText('lms server start')).toBeVisible();
  await expect(add.getByText(/1 model left out/)).toBeVisible();
  await add.getByRole('radio', { name: /tiny-coder:1b/ }).check();
  await expect(add.getByRole('textbox', { name: /Name it/ })).toHaveValue('tiny-coder:1b on this computer');
  await add.getByRole('button', { name: 'Test it' }).click();
  await expect(add.getByText('Calls tools')).toBeVisible();
  await add.getByRole('button', { name: 'Save agent' }).click();
  await expect(add.getByText('Saved as one of your agents.')).toBeVisible();
  await expect(add.getByText('Ready', { exact: true })).toBeVisible();
  await expect(add.getByRole('button', { name: 'Start a chat with it' })).toBeEnabled();
  await add.getByRole('button', { name: 'Done' }).click();
  const yours = page.locator('section', { has: page.getByRole('heading', { name: 'Added by you' }) });
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
  await expect(yours.getByText('tiny-coder:1b on this computer')).toBeVisible();
  await expect(yours.getByText('stays on this computer')).toBeVisible();
});

test('a model from a service: Hugging Face added by its key variable, and told plainly that the key is not set', async ({ page }) => {
  await page.goto('/#/models');
  await page.getByRole('button', { name: 'Add agent', exact: true }).click();
  const add = page.getByRole('region', { name: 'Add an agent' });
  await add.getByRole('button', { name: /A model from a service/ }).click();
  await add.getByRole('combobox', { name: 'Service' }).selectOption({ label: 'Hugging Face Inference Providers' });
  const key = add.getByRole('textbox', { name: /Environment variable/ });
  await expect(key).toHaveValue('HF_TOKEN');
  await expect(add.getByRole('link', { name: 'Get a key' })).toHaveAttribute('href', /huggingface\.co\/settings\/tokens/);
  await key.fill('E2E_UNSET_API_KEY');
  await add.getByRole('button', { name: 'Add Hugging Face Inference Providers' }).click();
  await expect(add.getByText('E2E_UNSET_API_KEY is not set')).toBeVisible();
  await expect(add.getByRole('button', { name: 'Save agent' })).toHaveCount(0);
});

test('another agent program: a known one fills the command, and an ACP program on this computer is saved ready', async ({ page }) => {
  await page.goto('/#/models');
  await page.getByRole('button', { name: 'Add agent', exact: true }).click();
  const add = page.getByRole('region', { name: 'Add an agent' });
  await add.getByRole('button', { name: /Another agent program/ }).click();
  await add.getByRole('button', { name: 'Gemini CLI', exact: true }).click();
  await expect(add.getByRole('textbox', { name: /Program/ })).toHaveValue('gemini');
  await expect(add.getByRole('textbox', { name: /Arguments/ })).toHaveValue('--acp');
  await expect(add.getByRole('link', { name: 'How it starts in ACP mode' })).toHaveAttribute('href', /geminicli\.com/);
  await add.getByRole('textbox', { name: /Program/ }).fill(process.execPath);
  await add.getByRole('textbox', { name: /Arguments/ }).fill(path.join(import.meta.dirname, '..', 'support', 'fake-acp-agent.mjs'));
  await add.getByRole('textbox', { name: /Name it/ }).fill('وكيل تجريبي');
  await add.getByRole('button', { name: 'Save agent' }).click();
  await expect(add.getByText('Saved as one of your agents.')).toBeVisible();
  await expect(add.getByText('A program on this computer')).toBeVisible();
  await expect(add.getByRole('button', { name: 'Start a chat with it' })).toBeEnabled();
});

test('a persona on an agent with a very long name still fits a phone', async ({ page }) => {
  const call = async (method: string, url: string, data?: unknown) => (await page.request.fetch(url, { method, headers: signedIn(), ...(data ? { data } : {}) })).json().catch(() => ({})) as Promise<Record<string, any>>;
  const profile = (await call('POST', '/api/agents/profiles', { label: `Scripted agent ${'long '.repeat(12)}`, runtime: 'acp', command: process.execPath, args: ['x.mjs'], description: '', envNames: [] })).definition.id as string;
  const persona = (await call('POST', '/api/personas', { name: 'Solo writer', instructions: 'Write.', instructionsFile: null, profileId: profile, denies: [], budgetUsdPerMonth: null, next: null })).persona.id as string;
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#/personas');
    await page.getByRole('button', { name: 'Edit Solo writer' }).click();
    await expect(page.getByRole('button', { name: 'Save persona' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  } finally {
    await call('DELETE', `/api/personas/${persona}`);
    await call('DELETE', `/api/agents/profiles/${profile}`);
  }
});
