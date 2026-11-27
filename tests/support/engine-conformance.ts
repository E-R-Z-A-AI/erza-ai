import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryEntry } from '../../contracts/api.ts';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor, type Scope } from '../../server/src/features/access/index.ts';
import type { KnowledgeSource } from '../../server/src/features/knowledge/index.ts';
import type { MemoryOffer } from '../../server/src/features/workflows/engine/flow-port.ts';
import { decideStep } from '../../server/src/features/workflows/engine/decide-step.ts';
import type { DecisionAnswer, DecisionService } from '../../server/src/features/models/index.ts';
import { dynamicBindings } from '../../server/src/features/workflows/engine/dynamic-wiring.ts';
import { flowBindings } from '../../server/src/features/workflows/engine/flow-wiring.ts';
import type { AgentStepOutput, AgentStepRequest, EngineEvent, EnginePort, GateRequest, HttpStepRequest, HttpStepResult, ModelStepRequest, RuntimeBindings, RuntimeStepRequest, ToolStepRequest, ToolStepResult } from '../../server/src/features/workflows/engine/port.ts';
import { handoffPrompt } from '../../server/src/features/workflows/engine/handoff-prompt.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { transformLang } from './transform-lang.ts';
import { ALL_MODULES } from '../../server/src/features/workflows/nodes/index.ts';
import type { ConformanceSample } from '../../server/src/features/workflows/nodes/module.ts';
import type { ExpressionLanguage } from '../../server/src/features/workflows/expression/port.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from './fixture.ts';
import { CHAT_LIMITS, RAG_LIMITS } from './dynamic-world.ts';
import { SAMPLE } from './workflow-sample.ts';

export const moduleSamples = (): { type: string; sample: ConformanceSample }[] => ALL_MODULES.map((m) => ({ type: m.spec.type, sample: m.sample }));

// An adapter is built over the rows ERZA owns; the suite never reaches into the adapter itself.
export type AdapterFactory = (deps: { runs: RunStore; lang: ExpressionLanguage }) => EnginePort;

const LANG = transformLang();
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const OTHER_SCOPE = { kind: 'organisation' as const, id: 'someone-else' };
const str = { type: 'string' };

interface Script {
  runtime: (req: RuntimeStepRequest, call: number) => Promise<string>;
  model: (req: ModelStepRequest, call: number) => Promise<string>;
  gate: (req: GateRequest) => Promise<string | null>;
  tool: (req: ToolStepRequest, call: number) => Promise<ToolStepResult>;
  http: (req: HttpStepRequest, call: number) => Promise<HttpStepResult>;
  agent: (req: AgentStepRequest, call: number) => Promise<AgentStepOutput>;
  decisions: DecisionService | null;
}

const flow = (nodes: WorkflowDefinition['nodes'], edges: WorkflowDefinition['edges'], state: WorkflowDefinition['state'] = {}): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }], edges,
});
const edge = (from: string, to: string, fromPort = 'next', toPort = 'in') => ({ from, fromPort, to, toPort });
const set = (id: string, key: string, src: string) => ({ id, type: 'data.set', config: { key, value: { lang: 'cel' as const, src } } });

function version(definition: WorkflowDefinition, workflowId = `w-${Math.random().toString(36).slice(2)}`): WorkflowVersion {
  return { id: `v-${Math.random().toString(36).slice(2)}`, workflowId, number: 1, contentHash: 'h', definition, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
}

// Runs an adapter through the contract ERZA relies on; any future engine must pass it too.
export function engineConformance(name: string, factory: AdapterFactory): void {
  describe(`engine conformance: ${name}`, () => {
    const dir = () => tempDir('engine');
    const toClose: DatabaseProviders[] = [];
    afterEach(async () => { await Promise.all(toClose.splice(0).map((d) => d.close())); });

    async function world(opts: Partial<Script> = {}) {
      const dataDir = dir();
      const calls = { runtime: [] as { nodeId: string; personaId: string; prompt: string }[], model: [] as string[], card: [] as string[], tool: [] as { tool: string; args: Record<string, unknown>; approved: boolean }[], http: [] as { method: string; url: unknown; body: unknown }[], agent: [] as AgentStepRequest[], aborted: 0 };
      const script: Script = {
        runtime: async (req) => `${req.personaId}-says-${calls.runtime.length}`,
        model: async () => 'model-says',
        gate: async () => null,
        tool: async () => ({ kind: 'done', result: 'tool-says' }),
        http: async () => ({ status: 200, ok: true, headers: {}, body: { fine: true } }),
        agent: async (req) => (req.resume ? { text: `answered-${req.resume.decision.kind}-${JSON.stringify(req.resume.state)}`, costUsd: null, usage: [] } : { park: { state: { messages: ['kept'], turns: 1, pending: [{ approvalId: 'a1', connection: 'shop', tool: 'refund', args: { n: 1 } }] }, question: 'Run refund on shop?' }, costUsd: null, usage: [] }),
        decisions: { id: 'stub', ask: async () => ({ q: { type: 'noul', noul: 0.95 } }) },
        ...opts,
      };
      const resumed: string[] = [];
      const bindings: RuntimeBindings = {
        lang: LANG,
        replyBytes: 100_000,
        guard: { limits: { regexChars: 200, textChars: 10_000 }, threshold: 0.7, checkPrompt: 'check', retryPrompt: '{reason}' },
        runtime: async (req) => {
          calls.runtime.push({ nodeId: req.nodeId, personaId: req.personaId, prompt: handoffPrompt(req, 120) });
          req.signal.addEventListener('abort', () => { calls.aborted += 1; });
          return { text: await script.runtime(req, calls.runtime.length), costUsd: 0.01 };
        },
        model: async (req) => { calls.model.push(req.nodeId); return { text: await script.model(req, calls.model.length), costUsd: null }; },
        decide: decideStep({ service: () => script.decisions, threshold: 0.7 }),
        project: {
          limits: { filesMax: 10, hashBytes: 100, cardsPerStep: 5, cardsPerRun: 10, commentChars: 200, commentsMax: 100 },
          files: async () => [{ path: '.agents/specs/01-sample.md', size: 10, changedAt: new Date(0).toISOString(), hash: null }],
          kitTasks: async () => [{ ref: 'S-001/T-001', title: 'Parse', state: 'ready', owner: 'agent', writes: [], needs: [], accept: [], goal: 'Parse', reason: null }],
          cards: async () => [{ id: 'card-1', number: 1, label: 'S-1', title: 'Card', status: 'todo', kind: 'card', priority: 'none', labels: [], assignee: null, task: null, spec: null, blockedBy: [], budgetUsd: null }],
          createCards: async (r) => r.cards.map((c, i) => ({ id: `card-${i}`, number: i + 1, key: c.key, created: true })),
          changeCard: async (r) => { calls.card.push(r.status ?? 'comment'); },
          ready: async () => [{ cardId: 'card-1', label: 'S-1', title: 'Card', writes: ['src/a.ts'] }],
          integrate: async () => ({ outcome: 'clean', files: [] }),
          hostCheck: async () => ({ outcome: 'none' }),
        },
        gate: (req) => script.gate(req),
        code: async () => ({ outputs: { total: 3 }, logs: '', exitReason: 'ok', usage: { ms: 1, peakMemoryMb: null }, level: 1, codeHash: 'h' }),
        browser: async () => ({ url: 'https://example.com/', title: 'Example', status: 200, content: 'Example page' }),
        service: async () => ({ kind: 'done', result: 'service-says' }),
        tool: async (req) => {
          const args = Object.fromEntries(Object.entries(req.arguments).map(([k, f]) => [k, 'literal' in f ? f.literal : f.value]));
          calls.tool.push({ tool: req.tool, args, approved: req.approved });
          return script.tool(req, calls.tool.length);
        },
        agent: async (req) => { calls.agent.push(req); return script.agent(req, calls.agent.length); },
        http: async (req) => { calls.http.push({ method: req.method, url: 'literal' in req.url ? req.url.literal : req.url.value, body: req.body && ('literal' in req.body ? req.body.literal : req.body.value) }); return script.http(req, calls.http.length); },
      };
      const bus: string[] = [];
      let version_: WorkflowVersion | null = null;
      const byWorkflow = new Map<string, { version: WorkflowVersion; scope: Scope }>();
      const flowCalls = { knowledge: [] as string[], offers: [] as MemoryOffer[], notes: [] as { title: string; message: string }[] };
      const source: KnowledgeSource = { id: 'fake', search: async (q, _s, limit) => { flowCalls.knowledge.push(q); return [1, 2, 3].map((n) => ({ sourceId: 'fake', ref: `doc-${n}`, projectId: null, title: `Doc ${n}`, snippet: q, score: n })).slice(0, limit); } };
      const entry = { id: 'm1', kind: 'fact', text: 'The release is on Friday', projectId: null } as MemoryEntry;
      const boot = () => {
        const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
        toClose.push(databases);
        const runs = new RunStore({ databases, notify: (e) => { bus.push(e.name === 'workflow-run-finished' ? `${e.name}:${e.outcome}` : e.name); if (e.name === 'workflow-run-finished') void current.service.childEnded(e.runId).catch(() => {}); } });
        const engine = factory({ runs, lang: LANG });
        const resume = engine.resume.bind(engine);
        engine.resume = async (runId, decision) => { resumed.push(decision.interruptId); return resume(runId, decision); };
        const service = new RunService({
          runs, engine, bindings, eventPage: 1_000, mayRunAs: (actor, runAs) => runAs === actor.id,
          versions: {
            workflow: async (id) => { const held = byWorkflow.get(id); return { scope: held?.scope ?? PERSONAL_SCOPE, publishedVersionId: (held?.version ?? version_!).id }; },
            version: async (_w, versionId) => [...byWorkflow.values()].find((h) => h.version.id === versionId)?.version ?? version_!,
          },
        });
        bindings.flow = flowBindings({
          limits: { foreachMax: 3, searchLimit: 2, ...RAG_LIMITS }, maxDepth: 2, runs, service: () => service, sources: () => [source], memory: { search: () => [entry] },
          offer: (o) => { flowCalls.offers.push(o); return 'proposed'; }, notify: async (n) => { flowCalls.notes.push(n); },
        });
        bindings.dynamic = dynamicBindings({ limits: { mapMax: 6, mapConcurrency: 2, mapConcurrencyMax: 3, routerContextChars: 2_000, itemLabelChars: 80, ...CHAT_LIMITS }, runs, service: () => service, flow: bindings.flow });
        return { databases, runs, engine, service };
      };
      let current = boot();
      return {
        calls, resumed, bus, flowCalls,
        get runs() { return current.runs; },
        get engine() { return current.engine; },
        get service() { return current.service; },
        get databases() { return current.databases; },
        publish(def: WorkflowDefinition, scope: Scope = PERSONAL_SCOPE, workflowId?: string) {
          version_ = version(def, workflowId);
          byWorkflow.set(version_.workflowId, { version: version_, scope });
          return version_;
        },
        run: (input: unknown = {}, more: { runAs?: string; idempotencyKey?: string } = {}) => current.service.start({ workflowId: version_!.workflowId, input, scope: PERSONAL_SCOPE, actor: OWNER, ...more }),
        state: (id: string) => current.service.state(id, PERSONAL_SCOPE),
        events: (id: string, from = 0) => current.service.events(id, PERSONAL_SCOPE, from),
        // A process kill: the database goes away mid-air and a fresh instance starts over the same rows.
        async kill() { await current.databases.close(); current = boot(); },
        async until(id: string, status: string, ms = 20_000) {
          const end = Date.now() + ms;
          for (;;) {
            const s = await current.service.state(id, PERSONAL_SCOPE);
            if (s.status === status) return s;
            if (Date.now() > end) throw new Error(`The run stayed ${s.status}, not ${status}. ${s.failure ?? ''}`);
            await new Promise((r) => setTimeout(r, 15));
          }
        },
      };
    }
    type World = Awaited<ReturnType<typeof world>>;
    const kinds = (events: EngineEvent[]) => events.map((e) => e.kind);
    const approve = async (w: World, id: string, kind: 'approve' | 'reject' = 'approve') => {
      const open = (await w.state(id)).openInterrupts[0];
      await w.service.answer(id, PERSONAL_SCOPE, open.id, kind, undefined, OWNER);
    };

    for (const { type, sample } of moduleSamples()) {
      it(`the ${type} sample ends as its module declares`, async () => {
        const w = await world();
        w.publish(sample.definition, PERSONAL_SCOPE, 'sample');
        const done = await w.until(await w.run(sample.input), sample.expect.status === 'parked' ? 'waiting' : sample.expect.status);
        if (sample.expect.state) expect(done.values).toMatchObject(sample.expect.state);
      }, 60_000);
    }

    describe('a typed question to the decisions model', () => {
      const asked = (config: Record<string, unknown>, exits: string[]) => flow(
        [{ id: 'ask', type: 'model.ask_typed', config: { state: { lang: 'cel', src: 'inputs.text' }, question: 'Is it polite?', output: 'verdict', ...config } }, ...exits.map((x) => set(`to_${x}`, 'route', `"${x}"`))],
        [edge('start', 'ask'), ...exits.flatMap((x) => [edge('ask', `to_${x}`, x), edge(`to_${x}`, 'end')])],
        { route: { schema: str, reducer: 'last' }, verdict: { schema: {}, reducer: 'last' } },
      );
      const service = (answer: DecisionAnswer, seen: unknown[] = []): DecisionService => ({ id: 'stub', ask: async (state, questions) => { seen.push({ state, questions }); return { q: answer }; } });
      const routeOf = async (def: WorkflowDefinition, decisions: DecisionService | null) => {
        const w = await world({ decisions });
        w.publish(def);
        const done = await w.until(await w.run({ text: 'thanks a lot' }), 'finished');
        return done.values;
      };
      const YES_NO = ['yes', 'no', 'unsure'];

      it('sends the state with one noul question and goes down yes, no or unsure by the probability', async () => {
        const seen: unknown[] = [];
        expect(await routeOf(asked({ kind: 'yes_no' }, YES_NO), service({ type: 'noul', noul: 0.9 }, seen))).toMatchObject({ route: 'yes', verdict: { answer: 'yes', probability: 0.9 } });
        expect(seen).toEqual([{ state: 'thanks a lot', questions: { q: { type: 'noul', instructions: 'Is it polite?' } } }]);
        expect(await routeOf(asked({ kind: 'yes_no' }, YES_NO), service({ type: 'noul', noul: 0.1 }))).toMatchObject({ route: 'no', verdict: { answer: 'no' } });
        expect(await routeOf(asked({ kind: 'yes_no' }, YES_NO), service({ type: 'noul', noul: 0.5 }))).toMatchObject({ route: 'unsure', verdict: { answer: 'unsure', probability: 0.5 } });
      });

      it('a step threshold moves the bands', async () => {
        expect((await routeOf(asked({ kind: 'yes_no', threshold: 0.95 }, YES_NO), service({ type: 'noul', noul: 0.9 }))).route).toBe('unsure');
      });

      it('a choice goes down its own exit, and unsure when the top one is weak', async () => {
        const def = asked({ kind: 'choice', choices: ['billing', 'bug'] }, ['billing', 'bug', 'unsure']);
        expect(await routeOf(def, service({ type: 'choice', choice: 'bug', probabilities: { bug: 0.8, billing: 0.2 } }))).toMatchObject({ route: 'bug', verdict: { answer: 'bug', probability: 0.8 } });
        expect((await routeOf(def, service({ type: 'choice', choice: 'bug', probabilities: { bug: 0.5, billing: 0.5 } }))).route).toBe('unsure');
        expect((await routeOf(def, service({ type: 'choice', choice: 'other', probabilities: { other: 0.99 } }))).route).toBe('unsure');
      });

      it('a score goes on and keeps the level', async () => {
        const def = asked({ kind: 'score', levels: ['calm', 'upset', 'furious'] }, ['next']);
        expect(await routeOf(def, service({ type: 'score', score: 2, probabilities: { '1': 0.1, '2': 0.7, '3': 0.2 } }))).toMatchObject({ route: 'next', verdict: { answer: 2, probability: 0.7 } });
      });

      it('fails with a clear reason when no decisions model is ready', async () => {
        const w = await world({ decisions: null });
        w.publish(asked({ kind: 'yes_no' }, YES_NO));
        const id = await w.run({ text: 'hi' });
        await w.until(id, 'failed');
        expect((await w.state(id)).failure).toContain('decisions model');
      });
    });

    it('runs the sample end to end: a runtime step, an approval in the Inbox, a second runtime step', async () => {
      const w = await world();
      w.publish(SAMPLE);
      const id = await w.run({ topic: 'release' });
      const waiting = await w.until(id, 'waiting');
      expect(waiting.openInterrupts).toEqual([expect.objectContaining({ nodeId: 'approve', question: 'Approve the draft?', allowed: ['approve', 'reject'] })]);
      expect(waiting.values.draft).toBe('writer-says-1');
      expect(w.bus).toContain('inbox-changed');
      await approve(w, id);
      const done = await w.until(id, 'finished');
      expect(done.values).toEqual({ draft: 'writer-says-1', review: 'reviewer-says-2' });
      expect(w.calls.runtime.map((c) => c.personaId)).toEqual(['writer', 'reviewer']);
      expect(w.calls.runtime[0].prompt).toContain('{"topic":"release"}');
      expect(w.bus).toContain('workflow-run-finished:finished');
      const events = await w.events(id);
      expect(kinds(events)[0]).toBe('run-started');
      expect(kinds(events).at(-1)).toBe('run-finished');
      expect(kinds(events)).toContain('interrupt');
      expect(done.versionId).toBe((await w.state(id)).versionId);
    }, 60_000);

    it('a rejected approval takes the rejected port and never reaches the reviewer', async () => {
      const w = await world();
      w.publish(SAMPLE);
      const id = await w.run();
      await w.until(id, 'waiting');
      await approve(w, id, 'reject');
      await w.until(id, 'finished');
      expect(w.calls.runtime.map((c) => c.personaId)).toEqual(['writer']);
    }, 60_000);

    it('a router follows the first case whose condition holds, else default', async () => {
      const def = flow(
        [set('read', 'n', 'inputs.n'), { id: 'gate', type: 'flow.router', config: { cases: ['big'] } }, set('big', 'label', '"big"'), set('small', 'label', '"small"')],
        [edge('start', 'read'), edge('read', 'gate'), { ...edge('gate', 'big', 'big'), when: { lang: 'cel' as const, src: 'state.n > 5' } }, edge('gate', 'small', 'default'), edge('big', 'end'), edge('small', 'end')],
        { n: { schema: str, reducer: 'last' }, label: { schema: str, reducer: 'last' } },
      );
      const w = await world();
      w.publish(def);
      const high = await w.run({ n: 9 });
      expect((await w.until(high, 'finished')).values.label).toBe('big');
      const low = await w.run({ n: 2 });
      expect((await w.until(low, 'finished')).values.label).toBe('small');
    }, 60_000);

    it('a loop repeats its body at most max times, then goes on through done', async () => {
      const def = flow(
        [{ id: 'again', type: 'flow.loop', config: { max: 3 } }, set('tick', 'log', '"x"')],
        [edge('start', 'again'), edge('again', 'tick', 'body'), edge('tick', 'again', 'next', 'again'), edge('again', 'end', 'done')],
        { log: { schema: str, reducer: 'append' } },
      );
      const w = await world();
      w.publish(def);
      const id = await w.run();
      expect((await w.until(id, 'finished')).values.log).toEqual(['x', 'x', 'x']);
    }, 60_000);

    for (const wait of ['all', 'any'] as const) {
      it(`a join waits for ${wait} of its branches and continues once`, async () => {
        const def = flow(
          [set('a', 'x', '"a"'), set('b', 'y', '"b"'), { id: 'meet', type: 'flow.join', config: { wait } }, set('after', 'z', '"z"')],
          [edge('start', 'a'), edge('start', 'b'), edge('a', 'meet'), edge('b', 'meet'), edge('meet', 'after'), edge('after', 'end')],
          { x: { schema: str, reducer: 'last' }, y: { schema: str, reducer: 'last' }, z: { schema: str, reducer: 'append' } },
        );
        const w = await world();
        w.publish(def);
        const id = await w.run();
        const done = await w.until(id, 'finished');
        expect(done.values).toEqual({ x: 'a', y: 'b', z: ['z'] });
        expect(done.steps.filter((s) => s.nodeId === 'after' && s.state === 'done')).toHaveLength(1);
      }, 60_000);
    }

    it('survives a kill at the approval: a fresh instance continues from the rows and no finished step runs again', async () => {
      const w = await world();
      w.publish(SAMPLE);
      const id = await w.run();
      await w.until(id, 'waiting');
      expect(w.calls.runtime).toHaveLength(1);
      await w.kill();
      expect((await w.state(id)).status).toBe('waiting');
      await approve(w, id);
      const done = await w.until(id, 'finished');
      expect(w.calls.runtime.map((c) => c.nodeId)).toEqual(['write', 'review']);
      expect(done.values.draft).toBe('writer-says-1');
      const finished = done.steps.filter((s) => s.state === 'done').map((s) => s.nodeId);
      expect(new Set(finished).size).toBe(finished.length);
    }, 90_000);

    it('refuses a second answer to the same approval with a 409, and no adapter resumes for it', async () => {
      const w = await world();
      w.publish(SAMPLE);
      const id = await w.run();
      const open = (await w.until(id, 'waiting')).openInterrupts[0];
      const answers = await Promise.allSettled([
        w.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER),
        w.service.answer(id, PERSONAL_SCOPE, open.id, 'reject', undefined, OWNER),
      ]);
      expect(answers.filter((a) => a.status === 'fulfilled')).toHaveLength(1);
      const refused = answers.find((a) => a.status === 'rejected') as PromiseRejectedResult;
      expect(refused.reason).toMatchObject({ status: 409, code: 'already-answered' });
      await w.until(id, 'finished');
      await expect(w.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER)).rejects.toMatchObject({ status: 409 });
      expect(w.resumed).toEqual([open.id]);
      const approved = answers.findIndex((a) => a.status === 'fulfilled') === 0;
      expect(w.calls.runtime.map((c) => c.personaId)).toEqual(approved ? ['writer', 'reviewer'] : ['writer']);
    }, 60_000);

    it('cancel stops the live step, and no event follows run-cancelled', async () => {
      const w = await world({ runtime: (req) => new Promise((_, reject) => req.signal.addEventListener('abort', () => reject(new Error('stopped')))) });
      w.publish(SAMPLE);
      const id = await w.run();
      for (let i = 0; i < 400 && !w.calls.runtime.length; i++) await new Promise((r) => setTimeout(r, 15));
      expect(w.calls.runtime).toHaveLength(1);
      await w.service.cancel(id, PERSONAL_SCOPE, 'no longer needed');
      const cancelled = await w.state(id);
      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.steps.filter((s) => s.state === 'running')).toEqual([]);
      expect(w.calls.aborted).toBe(1);
      await new Promise((r) => setTimeout(r, 200));
      const events = await w.events(id);
      expect(events.at(-1)).toMatchObject({ kind: 'run-cancelled', reason: 'no longer needed' });
      expect(kinds(events).filter((k) => k === 'run-cancelled')).toHaveLength(1);
      await expect(w.service.cancel(id, PERSONAL_SCOPE, 'again')).rejects.toMatchObject({ status: 409 });
    }, 60_000);

    it('replays the events after a seq, in order and without gaps', async () => {
      const w = await world();
      w.publish(SAMPLE);
      const id = await w.run();
      await w.until(id, 'waiting');
      const seen = await w.events(id);
      await approve(w, id);
      await w.until(id, 'finished');
      const all = await w.events(id);
      expect(all.map((e) => e.seq)).toEqual(all.map((_, i) => i + 1));
      const cut = seen.length;
      expect(await w.events(id, cut)).toEqual(all.slice(cut));
      expect(await w.events(id, all.length)).toEqual([]);
      const iterated: number[] = [];
      for await (const e of w.engine.events(id, 2)) iterated.push(e.seq);
      expect(iterated).toEqual(all.slice(2).map((e) => e.seq));
    }, 60_000);

    it('does not retry a non-idempotent step, and retries an idempotent one as declared', async () => {
      const retry = { max: 2, backoffMs: 0, onlyIdempotent: true };
      const persona = flow([{ id: 'p', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'out' }, retry }], [edge('start', 'p'), edge('p', 'end')], { out: { schema: str, reducer: 'last' } });
      const a = await world({ runtime: async () => { throw new Error('boom'); } });
      a.publish(persona);
      const failed = await a.until(await a.run(), 'failed');
      expect(failed.failure).toContain('boom');
      expect(a.calls.runtime).toHaveLength(1);

      const model = flow([{ id: 'm', type: 'model.call', config: { profileId: 'any', prompt: 'go', output: 'out' }, retry }], [edge('start', 'm'), edge('m', 'end')], { out: { schema: str, reducer: 'last' } });
      const b = await world({ model: async (_, call) => { if (call < 3) throw new Error('flaky'); return 'fine'; } });
      b.publish(model);
      const ok = await b.until(await b.run(), 'finished');
      expect(ok.values.out).toBe('fine');
      expect(b.calls.model).toHaveLength(3);
    }, 60_000);

    it('a node declares onError to route a failure instead of failing the run', async () => {
      const def = flow(
        [{ id: 'p', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'out' }, onError: { route: 'oops' } }, set('fallback', 'out', '"fallback"')],
        [edge('start', 'p'), edge('p', 'end'), edge('p', 'fallback', 'oops'), edge('fallback', 'end')],
        { out: { schema: str, reducer: 'last' } },
      );
      const w = await world({ runtime: async () => { throw new Error('boom'); } });
      w.publish(def);
      expect((await w.until(await w.run(), 'finished')).values.out).toBe('fallback');
    }, 60_000);

    it('a persona step with exits leaves by the exit it names, emits route, and takes default for anything else', async () => {
      const cases = [{ name: 'approved', description: 'good' }, { name: 'changes', description: 'needs work' }];
      const def = flow(
        [{ id: 'p', type: 'agent.persona', config: { personaId: 'reviewer', prompt: 'check', output: 'notes', cases } }, set('yes', 'way', '"approved"'), set('no', 'way', '"changes"'), set('other', 'way', '"default"')],
        [edge('start', 'p'), edge('p', 'yes', 'approved'), edge('p', 'no', 'changes'), edge('p', 'other', 'default'), edge('yes', 'end'), edge('no', 'end'), edge('other', 'end')],
        { notes: { schema: str, reducer: 'last' }, way: { schema: str, reducer: 'last' } },
      );
      for (const [answer, way] of [['Fine.\nEXIT: approved', 'approved'], ['Redo it.\nEXIT: changes', 'changes'], ['EXIT: approved\nwait, no', 'default']] as const) {
        const w = await world({ runtime: async () => answer });
        w.publish(def);
        const id = await w.run();
        const done = await w.until(id, 'finished');
        expect(done.values.way).toBe(way);
        if (way !== 'default') expect(done.values.notes).toBe(answer.split('\n')[0]);
        expect(w.calls.runtime[0].prompt).toContain('EXIT: <name>');
        expect((await w.events(id, 0)).filter((e) => e.kind === 'route')).toEqual([expect.objectContaining({ nodeId: 'p', case: way })]);
      }
    }, 60_000);

    it('a step the policy refuses ends the run with the reason, and the step never runs', async () => {
      const w = await world({ gate: async (req) => (req.kind === 'runtime' ? 'Policy denies the shell tier.' : null) });
      w.publish(SAMPLE);
      const failed = await w.until(await w.run(), 'failed');
      expect(failed.failure).toContain('Policy denies the shell tier.');
      expect(w.calls.runtime).toHaveLength(0);
    }, 60_000);

    it('keeps a run to its scope, answers a repeated idempotency key with the same run, and refuses a runAs the caller may not use', async () => {
      const w = await world();
      w.publish(SAMPLE);
      const id = await w.run({}, { idempotencyKey: 'tick-1' });
      expect(await w.run({}, { idempotencyKey: 'tick-1' })).toBe(id);
      await expect(w.service.state(id, OTHER_SCOPE)).rejects.toMatchObject({ status: 404 });
      await expect(w.service.events(id, OTHER_SCOPE, 0)).rejects.toMatchObject({ status: 404 });
      await expect(w.service.cancel(id, OTHER_SCOPE, 'x')).rejects.toMatchObject({ status: 404 });
      await expect(w.run({}, { runAs: 'someone-else' })).rejects.toMatchObject({ status: 403 });
      await w.until(id, 'waiting');
    }, 60_000);

    const tool = (config: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => ({ id: 't', type: 'tool.mcp', config: { connection: 'c1', tool: 'create_issue', output: 'out', ...config }, ...more });
    const outState = { out: { schema: {}, reducer: 'last' as const } };
    const askFirst: Partial<Script> = { tool: async (req) => (req.approved ? { kind: 'done', result: 'made' } : { kind: 'needs-approval', question: 'Run create_issue?' }) };

    it('a tool step passes computed arguments, keeps the result in state, and is gated as a tool', async () => {
      const gated: string[] = [];
      const w = await world({ gate: async (r) => { gated.push(r.kind); return null; } });
      w.publish(flow([set('s', 'text', 'inputs.title'), tool({ arguments: { title: { lang: 'cel', src: 'state.text' }, label: 'bug', count: 2 }, output: 'res' })], [edge('start', 's'), edge('s', 't'), edge('t', 'end')], { text: { schema: str, reducer: 'last' }, res: { schema: {}, reducer: 'last' } }));
      const done = await w.until(await w.run({ title: 'Broken' }), 'finished');
      expect(w.calls.tool).toEqual([{ tool: 'create_issue', args: { title: 'Broken', label: 'bug', count: 2 }, approved: false }]);
      expect(done.values.res).toBe('tool-says');
      expect(gated).toContain('tool');
    }, 60_000);

    it('a risky tool waits for an approval before it runs, and runs once when approved', async () => {
      const w = await world(askFirst);
      w.publish(flow([tool()], [edge('start', 't'), edge('t', 'end')], outState));
      const id = await w.run();
      const waiting = await w.until(id, 'waiting');
      expect(waiting.openInterrupts).toEqual([expect.objectContaining({ nodeId: 't', question: 'Run create_issue?', allowed: ['approve', 'reject'] })]);
      expect(w.calls.tool.map((c) => c.approved)).toEqual([false]);
      await approve(w, id);
      const done = await w.until(id, 'finished');
      expect(done.values.out).toBe('made');
      expect(w.calls.tool.map((c) => c.approved)).toEqual([false, true]);
    }, 60_000);

    it('a rejected tool call takes the rejected port and the tool never runs', async () => {
      const w = await world(askFirst);
      w.publish(flow([tool(), set('skipped', 'out', '"rejected"')], [edge('start', 't'), edge('t', 'end'), edge('t', 'skipped', 'rejected'), edge('skipped', 'end')], { out: { schema: str, reducer: 'last' } }));
      const id = await w.run();
      await w.until(id, 'waiting');
      await approve(w, id, 'reject');
      expect((await w.until(id, 'finished')).values.out).toBe('rejected');
      expect(w.calls.tool.every((c) => !c.approved)).toBe(true);
    }, 60_000);

    it('survives a kill at a tool approval, and the answer still runs the tool once', async () => {
      const w = await world(askFirst);
      w.publish(flow([tool()], [edge('start', 't'), edge('t', 'end')], outState));
      const id = await w.run();
      await w.until(id, 'waiting');
      await w.kill();
      await w.service.sweep();
      await approve(w, id);
      expect((await w.until(id, 'finished')).values.out).toBe('made');
      expect(w.calls.tool.filter((c) => c.approved)).toHaveLength(1);
    }, 60_000);

    it('a tool step is never retried, because it is not idempotent', async () => {
      const w = await world({ tool: async () => { throw new Error('remote said no'); } });
      w.publish(flow([tool({}, { retry: { max: 2, backoffMs: 0, onlyIdempotent: true } })], [edge('start', 't'), edge('t', 'end')], outState));
      expect((await w.until(await w.run(), 'failed')).failure).toContain('remote said no');
      expect(w.calls.tool).toHaveLength(1);
    }, 60_000);

    const agentNode = (more: Record<string, unknown> = {}) => ({ id: 'ag', type: 'agent.loop', config: { profileId: 'p', prompt: 'go', tools: [{ connectionId: 'c1', tool: 'refund' }], output: 'out' }, ...more });

    it('an agent step parks with its state, keeps it across a kill, and continues from that state once, after the answer', async () => {
      const w = await world();
      w.publish(flow([agentNode()], [edge('start', 'ag'), edge('ag', 'end')], outState));
      const id = await w.run();
      const waiting = await w.until(id, 'waiting');
      expect(waiting.openInterrupts).toEqual([expect.objectContaining({ nodeId: 'ag', question: 'Run refund on shop?', allowed: ['approve', 'reject'] })]);
      await w.kill();
      await w.service.sweep();
      await approve(w, id);
      const done = await w.until(id, 'finished');
      expect(done.values.out).toContain('answered-approve');
      expect(done.values.out).toContain('"messages":["kept"]');
      expect(w.calls.agent.map((c) => Boolean(c.resume))).toEqual([false, true]);
    }, 60_000);

    it('an agent step saved in the old shape reaches the engine as the current one, and its published version is left as it was', async () => {
      const w = await world({ agent: async () => ({ text: 'done', costUsd: null, usage: [] }) });
      const def = flow([agentNode({ config: { profileId: 'p', prompt: 'go', tools: [{ connectionId: 'c1', tool: 'refund' }], maxTurns: 4, output: 'out' } })], [edge('start', 'ag'), edge('ag', 'end')], outState);
      const before = JSON.stringify(def);
      const v = w.publish(def);
      await w.until(await w.run(), 'finished');
      expect(w.calls.agent[0]).toMatchObject({ workflowId: v.workflowId, tools: [{ id: 'mcp1', approval: 'inherit', kind: 'mcp', connectionId: 'c1', tool: 'refund' }], maxTurns: 4, settings: { guards: [], knowledge: [], defaultApproval: 'risky', remember: null } });
      expect(JSON.stringify(v.definition)).toBe(before);
    }, 60_000);

    it('an agent step in the current shape hands its guards, knowledge, memory, limit and authority to the engine', async () => {
      const w = await world({ agent: async () => ({ text: 'done', costUsd: null, usage: [] }) });
      const config = {
        v: 2, profileId: 'p', prompt: 'go', output: 'out', tools: [{ id: 'k', approval: 'always', kind: 'kit', kitId: 'kit1' }], knowledge: [{ kind: 'project' }],
        memory: { conversationWindow: 3, erza: { read: true, write: 'offer' } }, guards: [{ id: 'g', on: 'output', mode: 'rules', rules: [{ kind: 'pii' }], action: 'sanitize' }],
        limits: { maxTurns: 5, maxUsd: 0.5 }, authority: { defaultApproval: 'always', remember: { ttlHours: 2 } },
      };
      w.publish(flow([agentNode({ config })], [edge('start', 'ag'), edge('ag', 'end')], outState));
      await w.until(await w.run(), 'finished');
      expect(w.calls.agent[0]).toMatchObject({ maxTurns: 5, tools: [{ kind: 'kit', kitId: 'kit1', approval: 'always' }], settings: { maxUsd: 0.5, defaultApproval: 'always', remember: { ttlHours: 2 }, memory: { conversationWindow: 3 }, knowledge: [{ kind: 'project' }], guards: [{ id: 'g', action: 'sanitize' }] } });
    }, 60_000);

    it('a guard step routes a value that passes to pass and one that fails to fail, with the reason and a record in the events', async () => {
      const guardNode = { id: 'gd', type: 'flow.guard', config: { value: { lang: 'cel', src: 'inputs.text' }, mode: 'rules', rules: [{ kind: 'pii' }], action: 'check', reason: 'why' } };
      const ok = set('ok', 'out', "'passed'");
      const no = set('no', 'out', "'failed: ' + state.why");
      const def = flow([guardNode, ok, no], [edge('start', 'gd'), edge('gd', 'ok', 'pass'), edge('gd', 'no', 'fail'), edge('ok', 'end'), edge('no', 'end')], { out: { schema: str, reducer: 'last' }, why: { schema: str, reducer: 'last' } });
      const w = await world();
      w.publish(def);
      expect((await w.until(await w.run({ text: 'no personal data here' }), 'finished')).values.out).toBe('passed');
      const bad = await w.run({ text: 'mail me at someone@example.com' });
      const done = await w.until(bad, 'finished');
      expect(done.values.out).toContain('failed: The text holds an email address');
      expect((await w.events(bad)).find((e) => e.kind === 'guard')).toMatchObject({ nodeId: 'gd', outcome: 'failed', on: 'check' });
    }, 60_000);

    it('a rejected agent tool call goes back to the agent, which finishes the run', async () => {
      const w = await world();
      w.publish(flow([agentNode()], [edge('start', 'ag'), edge('ag', 'end')], outState));
      const id = await w.run();
      await w.until(id, 'waiting');
      await approve(w, id, 'reject');
      expect((await w.until(id, 'finished')).values.out).toContain('answered-reject');
    }, 60_000);

    it('an agent step is gated as an agent and never retried', async () => {
      const gated: string[] = [];
      const w = await world({ gate: async (r) => { gated.push(r.kind); return null; }, agent: async () => { throw new Error('model down'); } });
      w.publish(flow([agentNode({ retry: { max: 2, backoffMs: 0, onlyIdempotent: true } })], [edge('start', 'ag'), edge('ag', 'end')], outState));
      expect((await w.until(await w.run(), 'failed')).failure).toContain('model down');
      expect(w.calls.agent).toHaveLength(1);
      expect(gated).toContain('agent');
    }, 60_000);

    const request = (method: string, more: Record<string, unknown> = {}, retry = { max: 2, backoffMs: 0, onlyIdempotent: true }) =>
      ({ id: 'h', type: 'http.request', config: { method, url: 'https://example.test/x', output: 'out', ...more }, retry });

    it('an HTTP step sends its computed body and keeps the response in state', async () => {
      const w = await world({ http: async () => ({ status: 201, ok: true, headers: { etag: 'a' }, body: { id: 7 } }) });
      w.publish(flow([request('POST', { body: { lang: 'cel', src: 'inputs' } })], [edge('start', 'h'), edge('h', 'end')], outState));
      const done = await w.until(await w.run({ title: 'Hi' }), 'finished');
      expect(done.values.out).toEqual({ status: 201, ok: true, headers: { etag: 'a' }, body: { id: 7 } });
      expect(w.calls.http).toEqual([{ method: 'POST', url: 'https://example.test/x', body: { title: 'Hi' } }]);
    }, 60_000);

    it('an HTTP error status fails the step unless the step allows errors', async () => {
      const bad = { http: async () => ({ status: 404, ok: false, headers: {}, body: 'nope' }) };
      const a = await world(bad);
      a.publish(flow([request('GET', {}, { max: 0, backoffMs: 0, onlyIdempotent: true })], [edge('start', 'h'), edge('h', 'end')], outState));
      expect((await a.until(await a.run(), 'failed')).failure).toContain('answered 404');
      const b = await world(bad);
      b.publish(flow([request('GET', { allowErrors: true })], [edge('start', 'h'), edge('h', 'end')], outState));
      expect(((await b.until(await b.run(), 'finished')).values.out as { status: number }).status).toBe(404);
    }, 60_000);

    it('an HTTP step is idempotent only for GET and HEAD: only those are retried', async () => {
      const flaky = { http: async (_: HttpStepRequest, call: number) => { if (call < 3) throw new Error('reset'); return { status: 200, ok: true, headers: {}, body: 'ok' }; } };
      const get = await world(flaky);
      get.publish(flow([request('GET')], [edge('start', 'h'), edge('h', 'end')], outState));
      await get.until(await get.run(), 'finished');
      expect(get.calls.http).toHaveLength(3);
      const post = await world(flaky);
      post.publish(flow([request('POST')], [edge('start', 'h'), edge('h', 'end')], outState));
      await post.until(await post.run(), 'failed');
      expect(post.calls.http).toHaveLength(1);
    }, 60_000);

    it('a step the policy refuses as an HTTP call never sends', async () => {
      const w = await world({ gate: async (r) => (r.kind === 'http' ? 'Policy denies the network tier.' : null) });
      w.publish(flow([request('GET')], [edge('start', 'h'), edge('h', 'end')], outState));
      expect((await w.until(await w.run(), 'failed')).failure).toContain('Policy denies the network tier.');
      expect(w.calls.http).toHaveLength(0);
    }, 60_000);

    it('a webhook trigger starts a run like a manual one, with the call body as its input', async () => {
      const def = flow([set('read', 'out', 'inputs.body.title')], [edge('start', 'read'), edge('read', 'end')], { out: { schema: str, reducer: 'last' } });
      def.nodes[0] = { id: 'start', type: 'trigger.webhook', config: { secret: 'HOOK_KEY' } };
      const w = await world();
      w.publish(def);
      expect((await w.until(await w.run({ body: { title: 'pushed' } }), 'finished')).values.out).toBe('pushed');
    }, 60_000);
    describe('D7 flow steps', () => {
      const text = (src: string) => ({ lang: 'cel' as const, src });
      const arr = { schema: { type: 'array' }, reducer: 'last' as const };
      const obj = { schema: { type: 'object' }, reducer: 'last' as const };
      const acme = { kind: 'client' as const, id: 'acme' };
      const sweepUntil = async (w: World, id: string, status: string, ms = 20_000) => {
        const end = Date.now() + ms;
        for (;;) {
          await w.service.sweep();
          const s = await w.state(id);
          if (s.status === status) return s;
          if (Date.now() > end) throw new Error(`The run stayed ${s.status}, not ${status}. ${s.failure ?? ''}`);
          await new Promise((r) => setTimeout(r, 50));
        }
      };
      const foreachDef = () => flow(
        [{ id: 'each', type: 'flow.foreach', config: { items: text('inputs.xs'), item: 'cur', index: 'i' } }, set('tick', 'log', 'state.cur')],
        [edge('start', 'each'), edge('each', 'tick', 'body'), edge('tick', 'each', 'next', 'again'), edge('each', 'end', 'done')],
        { cur: { schema: str, reducer: 'last' }, i: { schema: str, reducer: 'last' }, log: { schema: str, reducer: 'append' } },
      );

      it('foreach runs its body once per item, each visit its own step row, and an empty list goes straight to done', async () => {
        const w = await world();
        w.publish(foreachDef());
        const done = await w.until(await w.run({ xs: ['a', 'b', 'c'] }), 'finished');
        expect(done.values.log).toEqual(['a', 'b', 'c']);
        expect(done.steps.filter((s) => s.nodeId === 'tick' && s.state === 'done')).toHaveLength(3);
        expect(done.steps.filter((s) => s.nodeId === 'each' && s.state === 'done')).toHaveLength(4);
        const empty = await w.until(await w.run({ xs: [] }), 'finished');
        expect(empty.values.log).toBeNull();
      }, 60_000);

      it('foreach refuses a list longer than the limit, and a value that is not a list', async () => {
        const w = await world();
        w.publish(foreachDef());
        expect((await w.until(await w.run({ xs: [1, 2, 3, 4] }), 'failed')).failure).toContain('at most 3');
        expect((await w.until(await w.run({ xs: 'abc' }), 'failed')).failure).toContain('must evaluate to a list');
      }, 60_000);

      it('wait parks the run with no process, shows no approval, and continues after a restart once it is due', async () => {
        const def = flow([{ id: 'nap', type: 'flow.wait', config: { duration: { amount: 1, unit: 'seconds' } } }, set('after', 'out', '"woke"')], [edge('start', 'nap'), edge('nap', 'after'), edge('after', 'end')], { out: { schema: str, reducer: 'last' } });
        const w = await world();
        w.publish(def);
        const id = await w.run();
        const parked = await w.until(id, 'waiting');
        expect(parked.openInterrupts).toEqual([]);
        expect(kinds(await w.events(id))).not.toContain('interrupt');
        await w.kill();
        await w.service.sweep();
        expect((await w.state(id)).status).toBe('waiting');
        await new Promise((r) => setTimeout(r, 1_100));
        const done = await sweepUntil(w, id, 'finished');
        expect(done.values.out).toBe('woke');
        expect(done.steps.filter((s) => s.nodeId === 'nap' && s.state === 'done')).toHaveLength(1);
      }, 60_000);

      it('wait until a time already past continues at once, and a time that is not a time fails the step', async () => {
        const def = flow([{ id: 'nap', type: 'flow.wait', config: { until: text('inputs.at') } }], [edge('start', 'nap'), edge('nap', 'end')]);
        const w = await world();
        w.publish(def);
        await sweepUntil(w, await w.run({ at: '2020-01-01T00:00:00Z' }), 'finished');
        expect((await w.until(await w.run({ at: 'whenever' }), 'failed')).failure).toContain('must evaluate to a time');
      }, 60_000);

      it('knowledge.search keeps the hits within the limit, and memory.search the memories', async () => {
        const def = flow(
          [{ id: 'k', type: 'knowledge.search', config: { query: text('inputs.q'), output: 'hits' } }, { id: 'm', type: 'memory.search', config: { query: text('inputs.q'), output: 'mem' } }],
          [edge('start', 'k'), edge('k', 'm'), edge('m', 'end')], { hits: arr, mem: arr },
        );
        const w = await world();
        w.publish(def);
        const done = await w.until(await w.run({ q: 'release' }), 'finished');
        expect((done.values.hits as { ref: string }[]).map((h) => h.ref)).toEqual(['doc-2', 'doc-1']);
        expect(w.flowCalls.knowledge).toEqual(['release']);
        expect(done.values.mem).toEqual([expect.objectContaining({ id: 'm1', text: 'The release is on Friday' })]);
      }, 60_000);

      it('memory.write offers a proposal for the person to accept', async () => {
        const def = flow([{ id: 'w', type: 'memory.write', config: { text: text('"Ship on Fridays"'), kind: 'decision', why: text('"fewer weekends lost"') } }], [edge('start', 'w'), edge('w', 'end')]);
        const w = await world();
        w.publish(def);
        await w.until(await w.run(), 'finished');
        expect(w.flowCalls.offers).toEqual([expect.objectContaining({ text: 'Ship on Fridays', kind: 'decision', why: 'fewer weekends lost' })]);
      }, 60_000);

      it('knowledge and memory steps are refused outside the personal scope', async () => {
        const def = flow([{ id: 'k', type: 'knowledge.search', config: { query: text('"x"'), output: 'hits' } }], [edge('start', 'k'), edge('k', 'end')], { hits: arr });
        const w = await world();
        const v = w.publish(def, acme);
        const id = await w.service.start({ workflowId: v.workflowId, input: {}, scope: acme, actor: OWNER });
        const end = Date.now() + 20_000;
        while ((await w.service.state(id, acme)).status !== 'failed' && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
        expect((await w.service.state(id, acme)).failure).toContain('only a personal workflow');
        expect(w.flowCalls.knowledge).toEqual([]);
      }, 60_000);

      it('notify sends the message built from the inputs, and the policy gate sees a notify step', async () => {
        const def = flow([{ id: 'n', type: 'notify', config: { title: 'Review', message: text('"Done: " + inputs.what') } }], [edge('start', 'n'), edge('n', 'end')]);
        const w = await world();
        w.publish(def);
        await w.until(await w.run({ what: 'nightly' }), 'finished');
        expect(w.flowCalls.notes).toMatchObject([{ title: 'Review', message: 'Done: nightly' }]);
        const refused = await world({ gate: async (req) => (req.kind === 'notify' ? 'Policy denies the network tier.' : null) });
        refused.publish(def);
        expect((await refused.until(await refused.run({ what: 'x' }), 'failed')).failure).toContain('Policy denies the network tier.');
        expect(refused.flowCalls.notes).toEqual([]);
      }, 60_000);

      const child = flow([set('echo', 'got', 'inputs.v + "!"')], [edge('start', 'echo'), edge('echo', 'end')], { got: { schema: str, reducer: 'last' } });
      const caller = (workflowId: string) => flow(
        [{ id: 'sub', type: 'flow.subworkflow', config: { workflowId, inputs: { v: text('inputs.v') }, output: 'result' } }],
        [edge('start', 'sub'), edge('sub', 'end')], { result: obj },
      );

      it('subworkflow starts the child linked to its parent, waits for it by event and keeps its state', async () => {
        const w = await world();
        const kid = w.publish(child);
        w.publish(caller(kid.workflowId));
        const id = await w.run({ v: 'hi' });
        const done = await w.until(id, 'finished');
        expect(done.values.result).toEqual({ got: 'hi!' });
        const kids = (await w.runs.list(PERSONAL_SCOPE, 50)).filter((r) => r.parentRunId === id);
        expect(kids).toHaveLength(1);
        expect(kids[0]).toMatchObject({ workflowId: kid.workflowId, status: 'finished' });
      }, 60_000);

      it('a failed child fails the parent step, or takes its onError route', async () => {
        const broken = flow([{ id: 'p', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'o' } }], [edge('start', 'p'), edge('p', 'end')], { o: { schema: str, reducer: 'last' } });
        const w = await world({ runtime: async () => { throw new Error('boom'); } });
        const kid = w.publish(broken);
        w.publish(caller(kid.workflowId));
        expect((await w.until(await w.run({ v: 'x' }), 'failed')).failure).toContain('boom');
        const routed = caller(kid.workflowId);
        routed.nodes = routed.nodes.map((n) => (n.id === 'sub' ? { ...n, onError: { route: 'oops' } } : n));
        routed.edges = [...routed.edges, edge('sub', 'end', 'oops')];
        w.publish(routed);
        await w.until(await w.run({ v: 'x' }), 'finished');
      }, 60_000);

      it('subworkflow recursion stops at the depth limit and fails every run above it', async () => {
        const w = await world();
        w.publish(caller('loop'), PERSONAL_SCOPE, 'loop');
        const failed = await w.until(await w.run({ v: 'x' }), 'failed');
        expect(failed.failure).toContain('at most 2 deep');
        expect((await w.runs.list(PERSONAL_SCOPE, 50)).filter((r) => r.workflowId === 'loop')).toHaveLength(3);
      }, 60_000);

      it('subworkflow is scope-checked: personal cannot call a client workflow, and a client can call its own', async () => {
        const w = await world();
        const kid = w.publish(child, acme);
        w.publish(caller(kid.workflowId));
        expect((await w.until(await w.run({ v: 'x' }), 'failed')).failure).toContain('No such workflow');
        const mine = w.publish(caller(kid.workflowId), acme);
        const id = await w.service.start({ workflowId: mine.workflowId, input: { v: 'ok' }, scope: acme, actor: OWNER });
        const end = Date.now() + 20_000;
        while ((await w.service.state(id, acme)).status !== 'finished' && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
        expect((await w.service.state(id, acme)).values.result).toEqual({ got: 'ok!' });
      }, 60_000);

      it('a parent waiting for a child survives a restart', async () => {
        const slow = flow([{ id: 'nap', type: 'flow.wait', config: { duration: { amount: 1, unit: 'seconds' } } }], [edge('start', 'nap'), edge('nap', 'end')]);
        const w = await world();
        const kid = w.publish(slow);
        w.publish(caller(kid.workflowId));
        const id = await w.run({ v: 'x' });
        await w.until(id, 'waiting');
        await w.kill();
        await new Promise((r) => setTimeout(r, 1_100));
        await sweepUntil(w, id, 'finished');
      }, 60_000);
    });
  });
}
