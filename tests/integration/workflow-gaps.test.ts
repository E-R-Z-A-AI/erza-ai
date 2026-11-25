import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import type { FlowBindings, KnowledgeHit } from '../../server/src/features/workflows/engine/flow-port.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { EngineLimits, HttpStepRequest, ModelStepRequest, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';
import { RAG_LIMITS } from '../support/dynamic-world.ts';

const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const LANG = celLanguage(2_000);
const LIMITS: EngineLimits = { leaseMs: 300, stepLimit: 100, stepTimeoutMs: 60_000, expressionSteps: 10_000, eventPage: 500 };
const cel = (src: string) => ({ lang: 'cel' as const, src });
const edge = (from: string, to: string) => ({ from, fromPort: 'next', to, toPort: 'in' });
const hit = (ref: string, score: number): KnowledgeHit => ({ sourceId: 'knowledge-index', ref, projectId: 'p1', title: ref, snippet: '', score });

function flow(nodes: WorkflowDefinition['nodes'], extra: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  const ids = ['start', ...nodes.map((n) => n.id), 'end'];
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: {}, reducer: 'last' } }, entry: 'start',
    nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }],
    edges: ids.slice(1).map((id, i) => edge(ids[i]!, id)), ...extra,
  };
}

describe('workflow gaps', () => {
  const toClose: DatabaseProviders[] = [];
  afterEach(async () => { await Promise.all(toClose.splice(0).map((d) => d.close())); });

  async function world(def: WorkflowDefinition, bindings: Partial<RuntimeBindings>, limits: Partial<EngineLimits> = {}) {
    const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
    const databases = new DatabaseProviders({ dataDir: tempDir('gaps'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    toClose.push(databases);
    const runs = new RunStore({ databases, notify: () => {} });
    const engine = new OwnRunner({ runs, lang: LANG, limits: { ...LIMITS, ...limits } });
    const service = new RunService({
      runs, engine, eventPage: 500, mayRunAs: () => true,
      versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version },
      bindings: { lang: LANG, runtime: async () => ({ text: '', costUsd: null }), model: async () => ({ text: 'm', costUsd: null }), card: async () => {}, gate: async () => null, ...bindings },
    });
    const run = async (input: unknown = {}, projectId?: string) => {
      const id = await service.start({ workflowId: 'w1', input, scope: PERSONAL_SCOPE, actor: OWNER, ...(projectId ? { projectId } : {}) });
      for (let i = 0; i < 1_500 && !['finished', 'failed'].includes((await service.state(id, PERSONAL_SCOPE)).status); i++) await new Promise((r) => setTimeout(r, 20));
      return { state: await service.state(id, PERSONAL_SCOPE), events: await service.events(id, PERSONAL_SCOPE, 0) };
    };
    return { run };
  }

  describe('the project of a run', () => {
    const seen: (string | null)[] = [];
    const model = async (r: ModelStepRequest) => { seen.push(r.projectId); return { text: 'ok', costUsd: 0 }; };
    const ask = { id: 'ask', type: 'model.call', config: { profileId: 'p', prompt: 'hi', output: 'out' } };

    it('comes from the workflow setting when the trigger gives none, and the trigger wins when it does', async () => {
      seen.length = 0;
      const w = await world(flow([ask], { settings: { projectId: 'from-setting' } }), { model });
      expect((await w.run()).state.status).toBe('finished');
      await w.run({}, 'from-trigger');
      expect(seen).toEqual(['from-setting', 'from-trigger']);
    }, 60_000);

    it('stays none without a setting', async () => {
      seen.length = 0;
      const w = await world(flow([ask]), { model });
      await w.run();
      expect(seen).toEqual([null]);
    }, 60_000);
  });

  describe('the knowledge search step', () => {
    const calls: { only: string[] | undefined; projects: string[] | undefined }[] = [];
    const flowBinding: FlowBindings = {
      limits: { foreachMax: 10, searchLimit: 5, ...RAG_LIMITS },
      knowledge: async (_q, _limit, only, projects) => { calls.push({ only, projects }); return [hit(`${only?.[0] ?? 'all'}-${projects?.[0] ?? 'any'}`, 1)]; },
      read: async () => [], memorySearch: async () => [], memoryOffer: async () => 'proposed', startChild: async () => 'x',
    };
    const search = (config: Record<string, unknown>) => flow([{ id: 'find', type: 'knowledge.search', config: { query: 'plans', output: 'out', ...config } }]);

    it('searches the run project by default, and no project data when the run has none (D17)', async () => {
      calls.length = 0;
      const w = await world(search({}), { flow: flowBinding });
      expect((await w.run({}, 'p1')).state.values.out).toEqual([hit('knowledge-index-p1', 1)]);
      await w.run();
      expect(calls).toEqual([{ only: ['knowledge-index'], projects: ['p1'] }, { only: undefined, projects: [] }]);
    }, 60_000);

    it('takes sources like an agent knowledge slot, and the project slot without an id means the run project', async () => {
      calls.length = 0;
      const w = await world(search({ sources: [{ kind: 'project', projectId: 'other' }, { kind: 'project' }] }), { flow: flowBinding });
      expect((await w.run({}, 'p1')).state.status).toBe('finished');
      expect(calls.map((c) => c.projects)).toEqual([['other'], ['p1']]);
    }, 60_000);

    it('keeps an old config of source ids working, inside the run project', async () => {
      calls.length = 0;
      const w = await world(search({ sources: ['documents'] }), { flow: flowBinding });
      await w.run({}, 'p1');
      await w.run();
      expect(calls).toEqual([{ only: ['documents'], projects: ['p1'] }, { only: ['documents'], projects: [] }]);
    }, 60_000);
  });

  describe('the notify step', () => {
    it('takes plain text, a template and an expression', async () => {
      const sent: string[] = [];
      const flowBinding: FlowBindings = { limits: { foreachMax: 1, searchLimit: 1, ...RAG_LIMITS }, knowledge: async () => [], read: async () => [], memorySearch: async () => [], memoryOffer: async () => 'proposed', startChild: async () => 'x', notify: async (n) => { sent.push(n.message); } };
      const tell = (id: string, message: unknown) => ({ id, type: 'notify', config: { message } });
      const w = await world(flow([tell('a', 'all green'), tell('b', 'hello {{inputs.who}}'), tell('c', cel('"from " + inputs.who'))]), { flow: flowBinding });
      expect((await w.run({ who: 'Sam' })).state.status).toBe('finished');
      expect(sent).toEqual(['all green', 'hello Sam', 'from Sam']);
    }, 60_000);
  });

  describe('a JSON body of an http step', () => {
    const bodies: unknown[] = [];
    const http = async (r: HttpStepRequest) => { bodies.push((r.body as { literal?: string; value?: unknown }).literal ?? (r.body as { value: unknown }).value); return { status: 200, ok: true, headers: {}, body: null }; };
    const post = (body: string) => flow([{ id: 'send', type: 'http.request', config: { method: 'POST', url: 'https://hooks.example/x', body, output: 'out' } }]);

    it('stays valid JSON with quotes, new lines, backslashes and Arabic in a template value', async () => {
      bodies.length = 0;
      const reason = 'He said "stop"\nthen C:\\temp \u0645\u0631\u062d\u0628\u0627 \u0627\u0644\u0639\u0627\u0644\u0645';
      const w = await world(post('{"reason": "{{inputs.reason}}", "n": {{inputs.n}}, "obj": {{inputs.obj}}, "mixed": "id-{{inputs.n}}: {{inputs.reason}}"}'), { http });
      expect((await w.run({ reason, n: 5, obj: { a: 'q"' } })).state.status).toBe('finished');
      expect(JSON.parse(bodies[0] as string)).toEqual({ reason, n: 5, obj: { a: 'q"' }, mixed: `id-5: ${reason}` });
    }, 60_000);
  });

  describe('the cost of a run', () => {
    const data = { id: 'put', type: 'data.set', config: { key: 'out', value: cel('1') } };

    it('is 0 when no step called a priced service', async () => {
      const w = await world(flow([data]), {});
      expect((await w.run()).state).toMatchObject({ status: 'finished', costUsd: 0, unpricedSteps: 0 });
    }, 60_000);

    it('adds the priced steps and counts the one with an unknown price', async () => {
      const ask = (id: string) => ({ id, type: 'model.call', config: { profileId: 'p', prompt: 'hi', output: 'out' } });
      const w = await world(flow([data, ask('priced'), ask('unknown')]), { model: async (r) => ({ text: 't', costUsd: r.nodeId === 'priced' ? 0.25 : null }) });
      expect((await w.run()).state).toMatchObject({ costUsd: 0.25, unpricedSteps: 1 });
    }, 60_000);
  });

  describe('streamed text', () => {
    const talk = async (r: ModelStepRequest) => {
      for (let i = 0; i < 300; i++) r.emit({ kind: 'token', nodeId: r.nodeId, text: `w${i} ` });
      r.emit({ kind: 'tool', nodeId: r.nodeId, name: 'x', phase: 'start' });
      for (let i = 0; i < 5; i++) r.emit({ kind: 'token', nodeId: r.nodeId, text: `z${i} ` });
      return { text: 'done', costUsd: 0 };
    };
    const ask = { id: 'ask', type: 'model.call', config: { profileId: 'p', prompt: 'hi', output: 'out' } };
    const joined = (events: { kind: string; text?: string }[]) => events.filter((e) => e.kind === 'token').map((e) => e.text).join('');

    it('is written as a few events with the exact text, in order, around other events', async () => {
      const w = await world(flow([ask]), { model: talk }, { tokenFlushMs: 5_000, tokenFlushChars: 200 });
      const { events } = await w.run();
      const kinds = events.map((e) => e.kind);
      const all = `${Array.from({ length: 300 }, (_, i) => `w${i} `).join('')}${Array.from({ length: 5 }, (_, i) => `z${i} `).join('')}`;
      expect(joined(events as never)).toBe(all);
      expect(kinds.filter((k) => k === 'token').length).toBeLessThan(15);
      const tool = kinds.indexOf('tool');
      expect(joined(events.slice(0, tool) as never)).toBe(all.slice(0, all.length - 'z0 z1 z2 z3 z4 '.length));
      expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1));
      expect(kinds.at(-1)).toBe('run-finished');
    }, 60_000);

    it('is written one event per piece when no flush is set', async () => {
      const w = await world(flow([ask]), { model: talk });
      expect((await w.run()).events.filter((e) => e.kind === 'token')).toHaveLength(305);
    }, 60_000);
  });
});
