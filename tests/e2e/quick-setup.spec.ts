import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { startFakeHosts, type FakeHosts } from '../support/fake-model-hosts.ts';
import { removeTree } from '../support/fixture.ts';
import { launchServer, type ServerProcess } from '../support/server-process.ts';
import { pairPage } from './token.ts';

const MB = 1_000_000;
const scratch = path.join(import.meta.dirname, '..', '..', '.acc-test', `e2e-quick-setup-${process.env.ACC_E2E_RUN}`);
let hosts: FakeHosts;
let server: ServerProcess;

test.beforeAll(async () => {
  removeTree(scratch);
  fs.mkdirSync(scratch, { recursive: true });
  hosts = await startFakeHosts({ models: [
    { name: 'qwen3-embedding:0.6b', size: 640 * MB, capabilities: ['embedding'] },
    { name: 'qwen2.5:3b', size: 1_900 * MB, capabilities: ['completion', 'tools'] },
    { name: 'qwen3-vl:4b', size: 3_300 * MB, capabilities: ['completion', 'vision'] },
  ] });
  const preset = (id: string, label: string, protocol: string, baseUrl: string) => ({ id, label, protocol, baseUrl, docs: '', keyEnv: '' });
  const presets = path.join(scratch, 'presets.json');
  fs.writeFileSync(presets, JSON.stringify([preset('ollama-local', 'Ollama on this computer', 'ollama', hosts.ollamaUrl), preset('whisper-cpp-local', 'whisper.cpp server on this computer', 'whisper-cpp', hosts.whisperUrl)]));
  server = await launchServer(path.join(scratch, 'data'), { ACC_PROVIDER_PRESETS_FILE: presets, ACC_MODEL_EMBEDDINGS_DIMENSIONS: '' });
  await server.ready();
});
test.afterAll(async () => { await server?.stop(); await hosts?.close(); });

test('Quick setup reads this computer, shows before and after, applies on one confirm and tests each service', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const url = `http://127.0.0.1:${server.port}`;
  await pairPage(page, url);
  await page.goto(`${url}/#/models//services`);

  const quick = page.getByRole('region', { name: 'Quick setup' });
  await expect(quick).toBeVisible();
  await expect(page.getByRole('region', { name: 'Embeddings' }).getByText('Not set up').first()).toBeVisible();
  await expect(quick.getByRole('button', { name: 'Close' })).toBeVisible();

  await expect(quick.getByText(/This computer: .* GB memory/)).toBeVisible();
  await expect(quick.getByText(/Found: .*Ollama on this computer \(3 models\).*whisper\.cpp server on this computer/)).toBeVisible();
  const row = (name: string) => quick.getByRole('listitem').filter({ has: page.getByRole('heading', { name }) });
  await expect(row('Search by meaning')).toContainText('qwen3-embedding:0.6b');
  await expect(row('Quick assistant')).toContainText('qwen2.5:3b');
  await expect(row('Text from scans')).toContainText('qwen3-vl:4b');
  await expect(row('Recordings to text')).toContainText('whisper');
  await expect(row('Typed decisions')).toContainText('Optional');
  await expect(row('Quick assistant')).toContainText('Not set up');
  expect(hosts.calls.filter((c) => c.includes('/api/chat') || c.includes('/api/embed'))).toHaveLength(0);

  await quick.getByRole('radio', { name: 'English only' }).click();
  await expect(quick.getByRole('radio', { name: 'English only' })).toHaveAttribute('aria-checked', 'true');
  await quick.getByRole('radio', { name: 'Arabic and English' }).click();
  await expect(row('Search by meaning')).toContainText('qwen3-embedding:0.6b');

  await quick.getByRole('button', { name: 'Apply 4 changes' }).click();
  const results = quick.getByRole('list', { name: 'Results' });
  await expect(results.getByRole('listitem')).toHaveCount(4);
  await expect(results).not.toContainText('did not answer');
  await expect(results).toContainText('Embedded one word into 1024 numbers');

  const models = await server.api<{ categories: { category: string; ready: boolean; settings: { providerId: string; model: string }; health: { state: string } }[] }>('/api/models');
  const by = Object.fromEntries(models.body.categories.map((c) => [c.category, c]));
  expect(by.embeddings).toMatchObject({ ready: true, settings: { model: 'qwen3-embedding:0.6b' }, health: { state: 'ok' } });
  expect(by.chat).toMatchObject({ ready: true, settings: { model: 'qwen2.5:3b' }, health: { state: 'ok' } });
  expect(by.ocr).toMatchObject({ ready: true, settings: { model: 'qwen3-vl:4b' }, health: { state: 'ok' } });
  expect(by.transcription).toMatchObject({ ready: true, health: { state: 'ok' } });
  const providers = await server.api<{ providers: { protocol: string }[] }>('/api/providers');
  expect(providers.body.providers.filter((p) => p.protocol === 'ollama')).toHaveLength(1);

  await expect(quick.getByRole('button', { name: 'Nothing to change' })).toBeDisabled();
  await context.close();
});
