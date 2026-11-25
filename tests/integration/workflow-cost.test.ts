import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { loadCatalog, priceOf } from '../../server/src/features/models/index.ts';
import type { ResolvedProfile } from '../../server/src/features/sessions/index.ts';
import { agentStep } from '../../server/src/features/workflows/engine/agent-step.ts';
import { modelStep } from '../../server/src/features/workflows/engine/model-step.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { AgentStepRequest, ModelStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';

import { startFakeLlm, type FakeLlm } from '../support/fake-llm.ts';
import { tempDir } from '../support/fixture.ts';

const catalogPrice = (userFile?: string) => {
  const config = loadConfig({ ...isolatedEnv(tempDir('cost-config')), ...(userFile ? { ACC_MODEL_CATALOG_USER_FILE: userFile } : {}) });
  return (model: string | null | undefined) => priceOf(loadCatalog(config).entries, model);
};
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const LANG = celLanguage(2_000);
const CLOUD = 'https://api.cloud-provider.test/v1';
const real = globalThis.fetch;

// A cloud address that is really the fake: the step sees a non-local endpoint, the bytes go to the loopback server.
function reachFake(to: string): void {
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    return real(`${to}${url.pathname}${url.search}`, init);
  }) as typeof fetch;
}

describe('what a model call costs', () => {
  let server: http.Server | null = null;
  let llm: FakeLlm | null = null;
  const toClose: DatabaseProviders[] = [];
  afterEach(async () => {
    globalThis.fetch = real;
    await new Promise((r) => (server ? server.close(r) : r(null)));
    server = null;
    await llm?.close();
    llm = null;
    await Promise.all(toClose.splice(0).map((d) => d.close()));
  });

  async function fakeProvider() {
    server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id: 'c1', object: 'chat.completion', created: 1, model: 'm', choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }], usage: { prompt_tokens: 2_000, completion_tokens: 1_000, total_tokens: 3_000 } }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }
  const profiles = (model: string, base: string) => ({ resolve: (id: string) => ({ id, runtime: 'codex', model, launch: { baseUrl: base } }) as ResolvedProfile });
  const modelRequest = (): ModelStepRequest => ({ runId: 'r', nodeId: 'ask', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: null, signal: new AbortController().signal, emit: () => {}, profileId: 'p', prompt: 'hi' });

  it('prices a dated snapshot from the shipped catalog, counts a local model as free and leaves an unknown one unpriced', async () => {
    reachFake(await fakeProvider());
    const price = catalogPrice();
    const cost = (model: string, base: string) => modelStep({ profiles: profiles(model, base), env: {}, providerKey: async () => undefined, maxTokens: 64, price })(modelRequest()).then((o) => o.costUsd);
    expect(await cost('claude-haiku-4-5-20251001', CLOUD)).toBeCloseTo(0.007, 10);
    expect(await cost('claude-opus-5-5', CLOUD)).toBeCloseTo((2_000 * 4 + 1_000 * 20) / 1e6, 10);
    expect(await cost('some-unlisted-model', CLOUD)).toBeNull();
    expect(await cost('claude-haiku-4-5', 'http://127.0.0.1:11434/v1')).toBe(0);
    expect(await cost('qwen3:8b', 'http://localhost:11434/v1')).toBe(0);
  });

  it('prices an Anthropic profile on a stored key from the catalog, not as local', async () => {
    reachFake(await fakeProvider());
    const stored = { resolve: (id: string) => ({ id, runtime: 'claude', model: 'claude-haiku-4-5-20251001', launch: { baseUrl: 'https://api.anthropic.com', keyProvider: 'anthropic' } }) as ResolvedProfile };
    const step = modelStep({ profiles: stored, env: {}, providerKey: async (id) => (id === 'anthropic' ? 'sk-test-stored-key' : undefined), maxTokens: 64, price: catalogPrice() });
    expect((await step(modelRequest())).costUsd).toBeCloseTo(0.007, 10);
  });

  it('matches by exact id first, then by the longest dated snapshot, and never by a loose prefix', () => {
    const price = catalogPrice();
    expect(price('claude-opus-5-5')).toEqual({ inPerM: 4, outPerM: 20 });
    expect(price('claude-opus-5-5-20261101')).toEqual({ inPerM: 4, outPerM: 20 });
    expect(price('claude-opus-5-9')).toBeNull();
    expect(price('claude-haiku-4-5-latest')).toBeNull();
    expect(price(null)).toBeNull();
  });

  it('lets an override file replace one price and leave the rest', async () => {
    reachFake(await fakeProvider());
    const file = path.join(tempDir('prices'), 'catalog.json');
    fs.writeFileSync(file, JSON.stringify([
      { id: 'claude-haiku-4-5', provider: 'anthropic', price: { inPerM: 10, outPerM: 20 } },
      { id: 'example-model-not-shipped', provider: 'example', price: { inPerM: 3, outPerM: 15 } },
      { id: 'broken', provider: 'anthropic', price: { inPerM: 'x' } },
    ]));
    const price = catalogPrice(file);
    const cost = (model: string) => modelStep({ profiles: profiles(model, CLOUD), env: {}, providerKey: async () => undefined, maxTokens: 64, price })(modelRequest()).then((o) => o.costUsd);
    expect(await cost('claude-haiku-4-5-20251001')).toBeCloseTo((2_000 * 10 + 1_000 * 20) / 1e6, 10);
    expect(await cost('example-model-not-shipped')).toBeCloseTo((2_000 * 3 + 1_000 * 15) / 1e6, 10);
    expect(price('broken')).toBeNull();
    expect(await modelStep({ profiles: profiles('example-model-not-shipped', CLOUD), env: {}, providerKey: async () => undefined, maxTokens: 64, price: catalogPrice() })(modelRequest()).then((o) => o.costUsd)).toBeNull();
  });

  it('counts every model call of an agent loop, and stays unpriced when the model has no price', async () => {
    llm = await startFakeLlm(() => ({ text: 'done' }));
    reachFake(llm.url.replace(/\/v1$/, ''));
    const price = catalogPrice();
    const run = (model: string) => agentStep({
      profiles: profiles(model, CLOUD), env: {}, providerKey: async () => undefined, price, mcp: { openTools: async () => ({ tools: [], close: async () => {} }) }, gate: async () => null,
      screen: () => ({ allow: true, reason: '' }), stop: async () => null, maxTokens: 100, maxTurns: 3, lastTurnPrompt: 'Answer now.', argChars: 100,
    })({ runId: 'r', nodeId: 'ag', attempt: 1, scope: PERSONAL_SCOPE, runAs: 'owner', projectId: null, signal: new AbortController().signal, emit: () => {}, workflowId: 'w', profileId: 'p', prompt: 'go', tools: [] } satisfies AgentStepRequest);
    expect((await run('claude-sonnet-5-5')).costUsd).toBeCloseTo((100 * 2 + 20 * 10) / 1e6, 10);
    expect((await run('unlisted')).costUsd).toBeNull();
  }, 60_000);

  it('puts the cost on the run: its step, its total and the month ledger', async () => {
    reachFake(await fakeProvider());
    const def: WorkflowDefinition = {
      schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: {}, reducer: 'last' } }, entry: 'start',
      nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, { id: 'ask', type: 'model.call', config: { profileId: 'p', prompt: 'hi', output: 'out' } }, { id: 'end', type: 'flow.end', config: {} }],
      edges: [{ from: 'start', fromPort: 'next', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'next', to: 'end', toPort: 'in' }],
    };
    const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
    const databases = new DatabaseProviders({ dataDir: tempDir('cost'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    toClose.push(databases);
    const runs = new RunStore({ databases, notify: () => {} });
    const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 300, stepLimit: 100, stepTimeoutMs: 60_000, expressionSteps: 10_000, eventPage: 500 } });
    const price = catalogPrice();
    const service = new RunService({
      runs, engine, eventPage: 500, mayRunAs: () => true,
      versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version },
      bindings: { lang: LANG, runtime: async () => ({ text: '', costUsd: null }), model: modelStep({ profiles: profiles('claude-haiku-4-5-20251001', CLOUD), env: {}, providerKey: async () => undefined, maxTokens: 64, price }), card: async () => {}, gate: async () => null },
    });
    const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
    for (let i = 0; i < 1_500 && (await service.state(id, PERSONAL_SCOPE)).status !== 'finished'; i++) await new Promise((r) => setTimeout(r, 20));
    const state = await service.state(id, PERSONAL_SCOPE);
    expect(state.status).toBe('finished');
    expect(state.steps.find((s) => s.nodeId === 'ask')!.costUsd).toBeCloseTo(0.007, 10);
    expect(state.costUsd).toBeCloseTo(0.007, 10);
    expect(await runs.monthSpend(PERSONAL_SCOPE, '2000-01-01T00:00:00.000Z')).toBeGreaterThanOrEqual(0.007 - 1e-9);
  }, 60_000);
});
