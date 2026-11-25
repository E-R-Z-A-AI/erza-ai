import { describe, expect, it } from 'vitest';
import { step } from '../../server/src/features/workflows/nodes/model/call/step.ts';
import { readStructured } from '../../server/src/features/workflows/nodes/model/call/answer.ts';
import { isProviderFailure, statusMatcher } from '../../server/src/features/workflows/agent/fallback.ts';
import type { GateRequest, ModelStepRequest, StepEmitted } from '../../server/src/features/workflows/engine/port.ts';

const POLICY = { repairPrompt: 'Fix it: {reason}', fallbackMax: 5, fallbackStatus: '408,429,500-599', reasonChars: 200 };
const failure = (status: number, message = `HTTP ${status}`) => Object.assign(new Error(message), { status });

function run(config: Record<string, unknown>, model: (r: ModelStepRequest, n: number) => Promise<{ text: string; costUsd: number | null }>, o: { gate?: (r: GateRequest) => Promise<string | null>; policy?: typeof POLICY | null } = {}) {
  const events: StepEmitted[] = [];
  const asked: ModelStepRequest[] = [];
  const gated: string[] = [];
  const ctx = {
    node: { id: 'ask', type: 'model.call', config: { prompt: 'Go', output: 'out', profileId: 'claude', ...config } },
    run: { input: {} }, vars: { values: {} },
    request: { runId: 'r1', nodeId: 'ask', attempt: 1, scope: { kind: 'personal', id: 'me' }, runAs: 'me', projectId: null, signal: new AbortController().signal, emit: (e: StepEmitted) => events.push(e) },
    bindings: {
      model: (r: ModelStepRequest) => { asked.push(r); return model(r, asked.length); },
      gate: async (r: GateRequest) => { gated.push(r.profileId ?? ''); return o.gate ? o.gate(r) : null; },
      ...(o.policy === null ? {} : { modelPolicy: o.policy ?? POLICY }),
    },
  };
  return { out: Promise.resolve(step.run(ctx as never)), events, asked, gated };
}

describe('model.call fallback', () => {
  it('falls back on a 429 and keeps the answer, with an attempt event for each profile', async () => {
    const r = run({ fallbackProfileIds: ['gpt'] }, async (req) => { if (req.profileId === 'claude') throw failure(429); return { text: 'hello', costUsd: 0.01 }; });
    expect(await r.out).toMatchObject({ port: 'next', writes: { out: 'hello' }, costUsd: 0.01 });
    expect(r.events).toEqual([
      { kind: 'model-attempt', nodeId: 'ask', profileId: 'claude', ok: false, reason: 'HTTP 429' },
      { kind: 'model-attempt', nodeId: 'ask', profileId: 'gpt', ok: true, reason: '' },
    ]);
    expect(r.gated).toEqual(['gpt']);
  });

  it('ends the step on a 401 with no second try', async () => {
    const r = run({ fallbackProfileIds: ['gpt'] }, async () => { throw failure(401, 'bad key'); });
    await expect(r.out).rejects.toThrow('bad key');
    expect(r.asked.map((a) => a.profileId)).toEqual(['claude']);
  });

  it('never falls back past the policy gate: a refused profile is skipped and recorded', async () => {
    const r = run({ fallbackProfileIds: ['cloud', 'local2'] }, async (req) => { if (req.profileId === 'claude') throw failure(503); return { text: `from ${req.profileId}`, costUsd: null }; }, { gate: async (g) => (g.profileId === 'cloud' ? 'This run is local-only.' : null) });
    expect(await r.out).toMatchObject({ writes: { out: 'from local2' } });
    expect(r.asked.map((a) => a.profileId)).toEqual(['claude', 'local2']);
    expect(r.events[1]).toEqual({ kind: 'model-attempt', nodeId: 'ask', profileId: 'cloud', ok: false, skipped: 'policy', reason: 'This run is local-only.' });
  });

  it('fails closed when the gate throws, and ends with the last reason when every profile fails', async () => {
    const thrown = run({ fallbackProfileIds: ['gpt'] }, async () => { throw failure(500); }, { gate: async () => { throw new Error('policy store down'); } });
    await expect(thrown.out).rejects.toThrow(/policy check failed: policy store down/);
    expect(thrown.asked).toHaveLength(1);
    const all = run({ fallbackProfileIds: ['gpt', 'mistral'] }, async (req) => { throw failure(502, `down ${req.profileId}`); });
    await expect(all.out).rejects.toThrow('Every model profile failed (3 tried); the last: down mistral');
  });

  it('scrubs a key a provider echoes into its error out of the attempt event', async () => {
    const r = run({ fallbackProfileIds: ['gpt'] }, async (req) => { if (req.profileId === 'claude') throw failure(429, 'rate limited for key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'); return { text: 'ok', costUsd: null }; });
    await r.out;
    expect(JSON.stringify(r.events)).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(JSON.stringify(r.events)).not.toContain('Go');
  });

  it('tries at most ACC_WORKFLOW_MODEL_FALLBACK_MAX profiles, and only the first without model settings', async () => {
    const capped = run({ fallbackProfileIds: ['b', 'c', 'd'] }, async () => { throw failure(503); }, { policy: { ...POLICY, fallbackMax: 2 } });
    await expect(capped.out).rejects.toThrow(/2 tried/);
    const bare = run({ fallbackProfileIds: ['b'] }, async () => { throw failure(503, 'down'); }, { policy: null });
    await expect(bare.out).rejects.toThrow('down');
    expect(bare.asked).toHaveLength(1);
  });

  it('counts listed statuses, network errors and timeouts as provider failures, never a cancelled run', () => {
    const statuses = statusMatcher('408,429,500-599');
    const live = new AbortController().signal;
    expect([408, 429, 500, 599].every((s) => isProviderFailure(failure(s), live, statuses))).toBe(true);
    expect([400, 401, 403, 404, 600].some((s) => isProviderFailure(failure(s), live, statuses))).toBe(false);
    expect(isProviderFailure(new TypeError('fetch failed'), live, statuses)).toBe(true);
    expect(isProviderFailure(Object.assign(new Error('t'), { name: 'TimeoutError' }), live, statuses)).toBe(true);
    expect(isProviderFailure(Object.assign(new Error('x'), { statusCode: 503 }), live, statuses)).toBe(true);
    expect(isProviderFailure(new Error('The policy refused this step.'), live, statuses)).toBe(false);
    const cancelled = new AbortController();
    cancelled.abort();
    expect(isProviderFailure(new TypeError('fetch failed'), cancelled.signal, statuses)).toBe(false);
  });
});

describe('model.call structured answer', () => {
  const schema = { type: 'object', properties: { label: { type: 'string', enum: ['bug', 'idea'] }, score: { type: 'integer' } }, required: ['label'] };

  it('writes the parsed object, asks for JSON mode, and reads a wrapped answer', async () => {
    const r = run({ format: { kind: 'structured', schema } }, async () => ({ text: 'Sure! {"label":"bug","score":3} hope that helps', costUsd: 0.002 }));
    expect(await r.out).toMatchObject({ writes: { out: { label: 'bug', score: 3 } }, costUsd: 0.002 });
    expect(r.asked[0].json).toBe(true);
    expect(r.asked[0].prompt).toContain('JSON Schema');
  });

  it('repairs a wrong answer once, adding the repair cost, and fails with the detail on a second miss', async () => {
    const fixed = run({ format: { kind: 'structured', schema } }, async (_r, n) => ({ text: n === 1 ? '{"label":"other"}' : '{"label":"idea"}', costUsd: 0.001 }));
    expect(await fixed.out).toMatchObject({ writes: { out: { label: 'idea' } }, costUsd: 0.002 });
    expect(fixed.asked[1].prompt).toContain('Fix it: The JSON does not match the schema');
    const broken = run({ format: { kind: 'structured', schema } }, async () => ({ text: '{"score":"x"}', costUsd: null }));
    await expect(broken.out).rejects.toThrow(/even after one more try.*missing "label"/);
    expect(broken.asked).toHaveLength(2);
  });

  it('text format keeps the plain answer as before', async () => {
    const r = run({ format: { kind: 'text' } }, async () => ({ text: 'plain', costUsd: null }));
    expect(await r.out).toMatchObject({ writes: { out: 'plain' } });
    expect(r.asked[0].json).toBeUndefined();
  });

  it('the answer check reads fenced JSON and checks nested types', () => {
    expect(readStructured(schema, '```json\n{"label":"bug"}\n```')).toEqual({ ok: true, value: { label: 'bug' } });
    expect(readStructured(schema, '{"label":"bug","score":1.5}')).toEqual({ ok: false, detail: expect.stringContaining('score') });
    expect(readStructured(schema, 'no json here')).toEqual({ ok: false, detail: 'The answer is not JSON.' });
  });
});
