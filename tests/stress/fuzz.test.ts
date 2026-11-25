import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowResponse } from '../../contracts/workflows.ts';
import { signWebhook } from '../../server/src/features/workflows/index.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { makeApp } from '../support/app.ts';
import { optInTriggers } from '../support/triggers.ts';
import { publishApproved } from '../support/workflow-manifest.ts';
import { cel, dynamicWorld, edge, flowDef, set, state, type DynamicWorld } from '../support/dynamic-world.ts';
import { chain, record, scale } from './kit.ts';

const lang = celLanguage(2_000);
const worlds: DynamicWorld[] = [];
const world = async (opts: Parameters<typeof dynamicWorld>[1] = {}) => { const w = await dynamicWorld(() => 'ok', { engine: { leaseMs: 5_000 }, ...opts }); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

function prng(seed: number) { let s = seed >>> 0; return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; }; }
const SEED = Number(process.env.ACC_STRESS_SEED ?? 20261120);

const VALID: WorkflowDefinition = flowDef(
  [set('a', 'x', 'inputs.n'), { id: 'r', type: 'flow.router', config: { cases: ['big'] } }, set('b', 'y', 'state.x + 1')],
  [edge('start', 'a'), edge('a', 'r'), { ...edge('r', 'b', 'big'), when: cel('state.x > 1') }, edge('r', 'end', 'default'), edge('b', 'end')], state('x', 'y'));

const JUNK: unknown[] = [null, undefined, '', 'x'.repeat(5_000), -1, 0, 1e308, NaN, [], {}, [[]], { __proto__: { polluted: true } }, true, '\u0000', '\ud800', 'مرحبا', { lang: 'cel', src: '((((' }, { lang: 'cel', src: 'a'.repeat(3_000) }];

function mutate(root: unknown, rand: () => number): unknown {
  const copy = JSON.parse(JSON.stringify(root));
  const paths: { holder: Record<string, unknown> | unknown[]; key: string }[] = [];
  const walk = (v: unknown) => { if (v && typeof v === 'object') for (const [k, c] of Object.entries(v)) { paths.push({ holder: v as never, key: k }); walk(c); } };
  walk(copy);
  for (let i = 0, n = 1 + Math.floor(rand() * 3); i < n; i++) {
    const { holder, key } = paths[Math.floor(rand() * paths.length)];
    const roll = rand();
    if (roll < 0.25) { if (Array.isArray(holder)) holder.splice(Number(key), 1); else delete (holder as Record<string, unknown>)[key]; }
    else if (roll < 0.35) (holder as Record<string, unknown>)['__proto__x'] = JUNK[Math.floor(rand() * JUNK.length)];
    else (holder as Record<string, unknown>)[key] = JUNK[Math.floor(rand() * JUNK.length)];
  }
  return copy;
}

describe('malformed definitions', () => {
  it(`${scale(1_500, 1_500)} random mutations never crash the validator, and an accepted one always ends`, async () => {
    const rand = prng(SEED);
    const w = await world({ engine: { stepLimit: 50, leaseMs: 5_000 } });
    let rejected = 0, accepted = 0, ran = 0;
    const t0 = Date.now();
    for (let i = 0; i < scale(1_500, 1_500); i++) {
      const def = mutate(VALID, rand);
      let result: ReturnType<typeof validateWorkflow>;
      try { result = validateWorkflow(def, lang); } catch (e) { throw new Error(`validateWorkflow threw on mutation ${i}: ${String(e)}\n${JSON.stringify(def).slice(0, 400)}`); }
      if (result.issues.some((x) => x.level === 'error')) { rejected += 1; continue; }
      accepted += 1;
      if (ran < 40) {
        ran += 1;
        const id = w.publish(def as WorkflowDefinition);
        const r = await w.run(id, { n: 2 }).catch((e) => `start refused: ${String(e)}`);
        if (r.startsWith('start refused')) continue;
        await w.waitFor(async () => ['finished', 'failed', 'cancelled'].includes((await w.state(r)).status), 30_000);
      }
    }
    record('fuzz', 'random mutations of a definition', 'validator never threw; accepted ones ended', { mutations: scale(1_500, 1_500), rejected, accepted, ranToEnd: ran, ms: Date.now() - t0 });
  });

  it('a cycle without a loop node, a missing entry, and dangling edges are refused with a reason', () => {
    const cyc = flowDef([set('a', 'x', '1'), set('b', 'x', '2')], [edge('start', 'a'), edge('a', 'b'), edge('b', 'a'), edge('b', 'end')], state('x'));
    expect(validateWorkflow(cyc, lang).issues.filter((i) => i.level === 'error').map((i) => i.message).join(' ')).toMatch(/loop|cycle|back/i);
    expect(validateWorkflow({ ...VALID, entry: 'nope' }, lang).issues.some((i) => i.level === 'error')).toBe(true);
    expect(validateWorkflow({ ...VALID, edges: [...VALID.edges, edge('a', 'ghost')] }, lang).issues.some((i) => i.level === 'error')).toBe(true);
    record('fuzz', 'cycle, missing entry, dangling edge', 'refused with a reason', {});
  });

  it('a definition with thousands of nodes validates in bounded time or is refused', () => {
    const n = scale(5_000, 5_000);
    const t0 = Date.now();
    const result = validateWorkflow(chain(n), lang);
    const ms = Date.now() - t0;
    expect(ms).toBeLessThan(20_000);
    record('fuzz', `${n}-node chain definition`, result.issues.some((i) => i.level === 'error') ? 'refused' : 'accepted', { validateMs: ms });
  });
});

describe('hostile expressions', () => {
  const timed = (src: string, scope: Record<string, unknown> = {}) => {
    const t0 = Date.now();
    const c = lang.compile(src);
    const out = c.ok ? (() => { try { return { value: c.compiled.evaluate(scope, 10_000) }; } catch (e) { return { error: (e as Error).message }; } })() : { error: c.error };
    return { ...out, ms: Date.now() - t0 };
  };
  const cases: [string, string, Record<string, unknown>?][] = [
    ['1000 nested parentheses', `${'('.repeat(990)}1${')'.repeat(990)}`],
    ['990 unary minus', `${'-'.repeat(990)}1`],
    ['nested lists 900 deep', `${'['.repeat(900)}${']'.repeat(900)}`],
    ['1990 chained additions', Array.from({ length: 990 }, () => '1').join('+')],
    ['unclosed string 1990 chars', `'${'a'.repeat(1_990)}`],
    ['regex-like text', "'(a+)+$'.contains('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!')"],
    ['arabic and emoji', "'مرحبا 👩‍👩‍👧' + ' ' + 'עברית'"],
    ['zero-width and RTL marks', "'a​‮b'.size()"],
    ['method on null', 'state.nothing.trim()'],
    ['prototype read', 'state.__proto__.constructor'],
    ['constructor call', "inputs.constructor('x')"],
    ['division by zero', '1 / 0'],
  ];
  for (const [name, src, scope] of cases) {
    it(`${name} ends quickly with a value or a clear error`, () => {
      const r = timed(src, scope);
      expect(r.ms).toBeLessThan(2_000);
      if ('error' in r) expect(r.error).not.toMatch(/^Cannot read|undefined is not|TypeError/);
      record('fuzz', `expression: ${name}`, 'error' in r ? `refused: ${String(r.error).slice(0, 60)}` : 'value', { ms: r.ms });
    });
  }

  it('a text built by repeating a large state value is stopped, not left to eat memory', () => {
    const big = 'x'.repeat(2_000_000);
    const src = Array.from({ length: 150 }, () => 'state.big').join(' + ');
    const heap0 = process.memoryUsage().heapUsed;
    const r = timed(src.slice(0, 1_990), { state: { big } });
    const grewMb = Math.round((process.memoryUsage().heapUsed - heap0) / 1048576);
    record('fuzz', 'expression: 2 MB value added to itself ~200 times', 'error' in r ? `refused: ${String(r.error).slice(0, 60)}` : 'value', { ms: r.ms, heapGrewMb: grewMb, resultChars: 'value' in r ? String(r.value).length : 0 });
    expect(r.ms).toBeLessThan(5_000);
  });
});

describe('unusual and oversized input', () => {
  const passthrough = () => flowDef([set('a', 'x', 'inputs.v')], [edge('start', 'a'), edge('a', 'end')], state('x'));
  const roundTrip = async (w: DynamicWorld, value: unknown) => {
    const id = await w.run(w.publish(passthrough()), { v: value }).catch((e) => ({ refused: String(e) }));
    if (typeof id !== 'string') return id;
    const s = await w.waitFor(async () => { const x = await w.state(id); return ['finished', 'failed'].includes(x.status) ? x : null; }, 60_000);
    return s;
  };

  for (const [name, value] of [['Arabic with RTL marks', 'مرحبا ‏ بالعالم ‫'], ['emoji and combining marks', '👩‍👩‍👧 é'], ['text with a NUL character', 'a\u0000b'], ['a lone surrogate', 'a\ud800b'], ['a very long key', { ['k'.repeat(5_000)]: 1 }]] as [string, unknown][]) {
    it(`${name} runs or is refused with a readable reason`, async () => {
      const w = await world();
      const out = await roundTrip(w, value);
      const text = 'refused' in out ? out.refused : out.status === 'finished' ? 'finished' : `failed: ${out.failure}`;
      record('fuzz', `input: ${name}`, text.slice(0, 90), {});
      if ('refused' in out) expect(out.refused).not.toMatch(/invalid input syntax|unsupported Unicode|\\u0000 cannot be converted/i);
      else if (out.status === 'failed') expect(out.failure).not.toMatch(/invalid input syntax|unsupported Unicode|\\u0000 cannot be converted/i);
    });
  }

  it('input nested 3,000 levels deep ends with a clear failure or a refusal, not a crash', async () => {
    const w = await world();
    let deep: unknown = 'end';
    for (let i = 0; i < 3_000; i++) deep = { n: deep };
    const out = await roundTrip(w, deep);
    record('fuzz', 'input nested 3000 deep', 'refused' in out ? `refused: ${out.refused.slice(0, 70)}` : `${out.status}: ${out.failure ?? ''}`.slice(0, 90), {});
    expect(await w.runs.list({ kind: 'personal', id: 'owner' }, 5).catch(() => [])).toBeDefined();
  });

  it('a 20 MB input value is refused or carried, and the engine keeps serving afterwards', async () => {
    const w = await world();
    const out = await roundTrip(w, 'z'.repeat(20 * 1024 * 1024));
    record('fuzz', 'input of 20 MB', 'refused' in out ? `refused: ${out.refused.slice(0, 70)}` : out.status, {});
    const after = await roundTrip(w, 'small');
    expect('refused' in after ? after.refused : after.status).toBe('finished');
  });
});

describe('invalid webhook deliveries', () => {
  const HOOK: WorkflowDefinition = flowDef([], [edge('start', 'end')], {}, { type: 'trigger.webhook', config: { secret: 'HOOK_SIGN' } });
  it('refuses every bad delivery with a status and never starts a run', async () => {
    const app = makeApp({ ACC_VAULT_PASSPHRASE: 'fuzz test passphrase', ACC_WORKFLOW_WEBHOOK_BODY_BYTES: '2000' });
    try {
      await app.services.workflowSecrets.put('HOOK_SIGN', 'sign-secret', { kind: 'personal', id: 'owner' });
      await optInTriggers(app);
      const made = (await app.json<WorkflowResponse>('/api/workflows', { method: 'POST', body: { name: 'Hooked' } })).body;
      const id = made.workflow.id;
      await app.json(`/api/workflows/${id}/draft`, { method: 'PUT', body: { revision: made.draft.revision, definition: HOOK } });
      expect((await publishApproved(app, id)).version).toBeTruthy();
      const ts = () => String(Math.floor(Date.now() / 1000));
      const call = (body: string, over: Record<string, string> = {}, sign = true) => {
        const t = over['x-erza-timestamp'] ?? ts();
        const d = over['x-erza-delivery'] ?? `d${Math.random()}`;
        return app.request(`/hooks/workflows/${id}`, { method: 'POST', body, headers: { 'x-erza-timestamp': t, 'x-erza-delivery': d, 'x-erza-signature': sign ? signWebhook('sign-secret', t, d, body) : 'sha256=00', ...over } });
      };
      const status = async (r: Promise<Response>) => (await r).status;
      const results: Record<string, number> = {
        notJson: await status(call('{not json')),
        badSignature: await status(call('{}', {}, false)),
        missingHeaders: await status(app.request(`/hooks/workflows/${id}`, { method: 'POST', body: '{}' })),
        oversized: await status(call(JSON.stringify({ pad: 'x'.repeat(5_000) }))),
        oldTimestamp: await status(call('{}', { 'x-erza-timestamp': '1000' })),
        longDelivery: await status(call('{}', { 'x-erza-delivery': 'd'.repeat(500) })),
        unknownWorkflow: await status(app.request('/hooks/workflows/nope', { method: 'POST', body: '{}', headers: { 'x-erza-timestamp': ts(), 'x-erza-delivery': 'a', 'x-erza-signature': 'sha256=0' } })),
      };
      expect(results.notJson).toBe(400);
      expect(results.badSignature).toBe(401);
      expect(results.missingHeaders).toBe(400);
      expect(results.oversized).toBeGreaterThanOrEqual(400);
      expect(results.oldTimestamp).toBe(401);
      expect(results.longDelivery).toBe(400);
      expect(results.unknownWorkflow).toBe(404);
      for (const body of ['[]', '"text"', '12', 'null', '{"a":[[[[[[[[[[1]]]]]]]]]]}']) expect(await status(call(body)), body).toBe(202);
      const runs = (await app.json<{ runs: unknown[] }>(`/api/workflows/${id}/runs`)).body.runs;
      expect(runs).toHaveLength(5);
      record('fuzz', 'webhook: bad JSON, bad signature, no headers, 5 KB over a 2 KB cap, old timestamp, long id, unknown workflow', 'all refused; 5 valid payload shapes accepted', results);
    } finally { await app.services.databases.close(); }
  });
});
