import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Policy } from '../../server/src/features/access/index.ts';
import { modelStep } from '../../server/src/features/workflows/engine/model-step.ts';
import type { GateRequest, ModelStepRequest } from '../../server/src/features/workflows/engine/port.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import type { ResolvedProfile } from '../../server/src/features/sessions/index.ts';

const OPEN: Policy = { egressHosts: { allow: null, deny: [] }, monthlyUsdCap: null, allowedModels: null, deniedTiers: [], approvalRequired: [], dataGuard: { on: false, mode: 'warn' }, locked: [] };
const scope = { kind: 'personal' as const, id: 'owner' };
const gateRequest = (over: Partial<GateRequest> = {}): GateRequest => ({ kind: 'model', runId: 'r', nodeId: 'n', scope, projectId: null, profileId: 'api', ...over });

describe('the policy gate of a step', () => {
  const gate = (policy: Partial<Policy> | Error, spent = 0) => policyGate({
    policies: { effective: async () => { if (policy instanceof Error) throw policy; return { ...OPEN, ...policy }; } },
    runs: { monthSpend: async () => spent },
    modelOf: (id) => (id === 'api' ? 'gpt-ok' : null),
  });

  it('lets a step through where nothing is set', async () => { expect(await gate({})(gateRequest())).toBeNull(); });
  it('refuses a model outside the allowed list, and any model when the list is empty', async () => {
    expect(await gate({ allowedModels: ['gpt-ok'] })(gateRequest())).toBeNull();
    expect(await gate({ allowedModels: ['other'] })(gateRequest())).toContain('Policy allows only other');
    expect(await gate({ allowedModels: [] })(gateRequest())).toContain('allows only no model');
    expect(await gate({ allowedModels: ['gpt-ok'] })(gateRequest({ profileId: 'unknown' }))).toContain('is not among them');
  });
  it('refuses a model step when the network or external tier is denied', async () => {
    expect(await gate({ deniedTiers: ['network'] })(gateRequest())).toContain('network');
    expect(await gate({ deniedTiers: ['write'] })(gateRequest())).toBeNull();
  });
  it('refuses every step once the month has spent its cap', async () => {
    expect(await gate({ monthlyUsdCap: 5 }, 4.99)(gateRequest({ kind: 'runtime' }))).toBeNull();
    expect(await gate({ monthlyUsdCap: 5 }, 5)(gateRequest({ kind: 'runtime' }))).toContain('reached the cap');
  });
  it('fails closed when the policy cannot be resolved', async () => {
    expect(await gate(new Error('store down'))(gateRequest())).toContain('could not be resolved (store down)');
  });
});

describe('a model step', () => {
  let server: http.Server | null = null;
  afterEach(async () => { await new Promise((r) => (server ? server.close(r) : r(null))); server = null; });

  async function fakeProvider(reply: string) {
    const seen: { url: string; auth: string | undefined; body: { model?: string; max_tokens?: number } }[] = [];
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        seen.push({ url: req.url ?? '', auth: req.headers.authorization, body: JSON.parse(raw || '{}') });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id: 'c1', object: 'chat.completion', created: 1, model: 'fake-model', choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return { seen, base: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/v1` };
  }
  const request = (over: Partial<ModelStepRequest> = {}): ModelStepRequest & { emitted: unknown[] } => {
    const emitted: unknown[] = [];
    return { runId: 'r', nodeId: 'ask', attempt: 1, scope, runAs: 'owner', projectId: null, signal: new AbortController().signal, emit: (e) => emitted.push(e), profileId: 'api', prompt: 'say hi', emitted, ...over };
  };

  it('calls the endpoint and model of its profile with the key named by the profile, and reports the answer', async () => {
    const { seen, base } = await fakeProvider('hello from the fake');
    const profile: ResolvedProfile = { id: 'api', runtime: 'codex', model: 'fake-model', launch: { baseUrl: base, keyEnv: 'FAKE_PROVIDER_KEY' } };
    const step = modelStep({ profiles: { resolve: (id) => (id === 'api' ? profile : null) }, env: { FAKE_PROVIDER_KEY: 'sk-test' }, providerKey: async () => undefined, maxTokens: 64 });
    const req = request();
    expect(await step(req)).toEqual({ text: 'hello from the fake', costUsd: 0, tokens: { inputTokens: 1, outputTokens: 1 } });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ url: '/v1/chat/completions', auth: 'Bearer sk-test', body: { model: 'fake-model', max_tokens: 64 } });
    expect(req.emitted).toEqual([{ kind: 'token', nodeId: 'ask', text: 'hello from the fake' }]);
  });

  it('refuses without a call when the profile is unknown, names no endpoint, or its key is not set', async () => {
    const { seen, base } = await fakeProvider('never');
    const keyed: ResolvedProfile = { id: 'api', runtime: 'codex', model: 'm', launch: { baseUrl: base, keyEnv: 'MISSING_KEY' } };
    const bare: ResolvedProfile = { id: 'bare', runtime: 'claude', model: null };
    const step = modelStep({ profiles: { resolve: (id) => (id === 'api' ? keyed : id === 'bare' ? bare : null) }, env: {}, providerKey: async () => undefined, maxTokens: 64 });
    await expect(step(request({ profileId: 'nope' }))).rejects.toThrow('no agent profile');
    await expect(step(request({ profileId: 'bare' }))).rejects.toThrow('names no API endpoint');
    await expect(step(request())).rejects.toThrow('MISSING_KEY');
    expect(seen).toHaveLength(0);
  });
});
