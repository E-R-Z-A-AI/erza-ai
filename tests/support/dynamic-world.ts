import type { WorkflowDefinition, WorkflowSummary, WorkflowVersion } from '../../contracts/workflows.ts';
import { localOwner, PERSONAL_SCOPE, type Scope } from '../../server/src/features/access/index.ts';
import type { AppEvent } from '../../server/src/features/events/index.ts';
import type { KnowledgeSource } from '../../server/src/features/knowledge/index.ts';
import { dynamicBindings } from '../../server/src/features/workflows/engine/dynamic-wiring.ts';
import { flowBindings } from '../../server/src/features/workflows/engine/flow-wiring.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { EngineLimits, ModelStepRequest, RunItemFacts, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { handoffPrompt } from '../../server/src/features/workflows/engine/handoff-prompt.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { WorkflowTriggers } from '../../server/src/features/workflows/triggers/index.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from './fixture.ts';

export const LANG = celLanguage(2_000);
export const RAG_LIMITS = { ragTopK: 4, ragMinScore: 0, ragSnippetChars: 60, ragQueryChars: 200, ragContextTurns: 4, ragNotFound: 'Not found in your knowledge.', ragPrompt: 'Answer only from the sources; reply NOT_FOUND when they do not hold the answer.' };
export const CHAT_LIMITS = { chatReplyTimeoutMs: 0, chatHistoryMax: 20 };
export const str = { type: 'string' };
export const obj = { type: 'object' };
const last = (schema: Record<string, unknown> = str) => ({ schema, reducer: 'last' as const });
export const state = (...keys: string[]) => Object.fromEntries(keys.map((k) => [k, last()]));

export const flowDef = (nodes: WorkflowDefinition['nodes'], edges: WorkflowDefinition['edges'], st: WorkflowDefinition['state'] = {}, trigger = { type: 'trigger.manual', config: {} as unknown }): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: st, entry: 'start',
  nodes: [{ id: 'start', ...trigger }, ...nodes, { id: 'end', type: 'flow.end', config: {} }], edges,
});
export const edge = (from: string, to: string, fromPort = 'next', toPort = 'in') => ({ from, fromPort, to, toPort });
export const cel = (src: string) => ({ lang: 'cel' as const, src });
export const set = (id: string, key: string, src: string, more: Record<string, unknown> = {}) => ({ id, type: 'data.set', config: { key, value: cel(src) }, ...more });
export const model = (id: string, output: string, prompt = 'go', more: Record<string, unknown> = {}) => ({ id, type: 'model.call', config: { profileId: 'p', prompt, output }, ...more });

export interface Listener { (event: AppEvent): void }
export type ModelScript = (req: ModelStepRequest, call: number) => Promise<string> | string;
export type RuntimeScript = (req: { personaId: string; nodeId: string; prompt: string; approvalWaitMs?: number }, call: number) => string | Promise<string>;

// Two runs of the engine over one set of rows: boot() again to model a process kill.
export async function dynamicWorld(script: ModelScript = () => 'ok', opts: { inboxMs?: number; fileDebounceMs?: number; fileBatchMs?: number; fileBatchMax?: number; runtime?: RuntimeScript; sources?: KnowledgeSource[]; http?: RuntimeBindings['http']; notify?: (note: { title: string; message: string }) => Promise<void>; engine?: Partial<EngineLimits>; foreachMax?: number; mapMax?: number; mapConcurrency?: number; mapConcurrencyMax?: number; maxDepth?: number; dataDir?: string; stateMaxBytes?: number; retention?: { days: number; batch: number } } = {}) {
  const dataDir = opts.dataDir ?? tempDir('dynamic');
  const toClose: DatabaseProviders[] = [];
  const calls = { model: [] as { nodeId: string; prompt: string; system?: string; runId: string }[], runtime: [] as { personaId: string; nodeId: string; prompt: string; attended?: boolean; item?: RunItemFacts; runId: string }[] };
  const listeners: Listener[] = [];
  const published = new Map<string, { version: WorkflowVersion; scope: Scope; name: string }>();
  const everPublished = new Map<string, WorkflowVersion>();
  let model_: ModelScript = script;
  const warnings: string[] = [];
  const bindings: RuntimeBindings = {
    guard: { limits: { regexChars: 200, textChars: 10_000 }, threshold: 0.7, checkPrompt: 'Judge.', retryPrompt: 'Retry.' },
    lang: LANG,
    runtime: async (req) => { const r = { personaId: String(req.personaId), nodeId: req.nodeId, prompt: handoffPrompt(req, 120), ...(req.approvalWaitMs ? { approvalWaitMs: req.approvalWaitMs } : {}) }; calls.runtime.push({ ...r, attended: req.attended, ...(req.item ? { item: req.item } : {}), runId: req.runId }); return { text: (await opts.runtime?.(r, calls.runtime.length)) ?? 'runtime', costUsd: null }; },
    model: async (req) => { calls.model.push({ nodeId: req.nodeId, prompt: req.prompt, system: req.system, runId: req.runId }); return { text: await model_(req, calls.model.length), costUsd: 0.01 }; },
    card: async () => {},
    gate: async () => null,
    ...(opts.http ? { http: opts.http } : {}),
  };
  const boot = () => {
    const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 4 });
    toClose.push(databases);
    const emit = (e: AppEvent) => { for (const l of listeners) l(e); };
    const runs = new RunStore({ databases, ...(opts.stateMaxBytes ? { stateMaxBytes: opts.stateMaxBytes } : {}), notify: (e) => { if (e.name === 'workflow-run-finished') void service.childEnded(e.runId).catch(() => {}); emit(e); } });
    const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 600, stepLimit: 300, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500, templateChars: 500, ...opts.engine } });
    const service: RunService = new RunService({
      runs, engine, bindings, eventPage: 1_000, ...(opts.retention ? { retention: opts.retention } : {}), mayRunAs: (actor, runAs) => runAs === actor.id,
      versions: {
        workflow: async (id) => { const held = published.get(id); if (!held) throw new Error(`No workflow ${id}`); return { scope: held.scope, publishedVersionId: held.version.id }; },
        version: async (_w, versionId) => everPublished.get(versionId)!,
      },
    });
    const flow = flowBindings({ limits: { foreachMax: opts.foreachMax ?? 3, searchLimit: 2, ...RAG_LIMITS }, maxDepth: opts.maxDepth ?? 3, runs, service: () => service, sources: () => opts.sources ?? [], memory: { search: () => [] }, offer: () => 'proposed', ...(opts.notify ? { notify: opts.notify } : {}) });
    bindings.flow = flow;
    bindings.dynamic = dynamicBindings({ limits: { mapMax: opts.mapMax ?? 6, mapConcurrency: opts.mapConcurrency ?? 2, mapConcurrencyMax: opts.mapConcurrencyMax ?? 3, routerContextChars: 2_000, itemLabelChars: 80, ...CHAT_LIMITS }, runs, service: () => service, flow });
    const summaries = (): WorkflowSummary[] => [...published.entries()].map(([id, h]) => ({ id, name: h.name, scope: h.scope, ownerId: 'owner', visibility: 'private', active: true, publishedVersionId: h.version.id, updatedAt: '' }));
    const store = {
      list: async () => summaries(),
      get: async (id: string) => ({ workflow: summaries().find((s) => s.id === id)!, draft: null as never }),
      version: async (_w: string, versionId: string) => everPublished.get(versionId)!,
    };
    const files: { root: string | null; projectId: string; refused: string | null } = { root: null, projectId: 'proj', refused: null };
    const triggers = new WorkflowTriggers({
      scope: PERSONAL_SCOPE, runs, service: () => service, workflows: store, on: (l) => { listeners.push(l); return () => { listeners.splice(listeners.indexOf(l), 1); }; }, warn: (line) => warnings.push(line),
      settings: { chainDepth: 3, inputChars: 5_000, inboxMs: opts.inboxMs ?? 60_000, fileDebounceMs: opts.fileDebounceMs ?? 80, fileBatchMs: opts.fileBatchMs ?? 150, fileBatchMax: opts.fileBatchMax ?? 200, fileIgnore: ['node_modules', '.git'], chatWaitMs: 15_000, chatPollMs: 20 },
      projectPath: (id) => (id === files.projectId ? files.root : null), gitIgnored: async (_root, relative) => relative.endsWith('.ignored'), changesRefused: () => files.refused,
    });
    return { databases, runs, engine, service, triggers, files, emit, store };
  };
  let current = boot();
  const w = {
    calls, warnings,
    get runs() { return current.runs; },
    get service() { return current.service; },
    get engine() { return current.engine; },
    get triggers() { return current.triggers; },
    get files() { return current.files; },
    get store() { return current.store; },
    get databases() { return current.databases; },
    bindings,
    emit: (e: AppEvent) => current.emit(e),
    setModel(m: ModelScript) { model_ = m; },
    publish(def: WorkflowDefinition, name = 'wf', scope: Scope = PERSONAL_SCOPE, id = `w-${Math.random().toString(36).slice(2)}`, versionId = `v-${Math.random().toString(36).slice(2)}`) {
      const version: WorkflowVersion = { id: versionId, workflowId: id, number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
      published.set(id, { version, scope, name });
      everPublished.set(versionId, version);
      return id;
    },
    run: (workflowId: string, input: unknown = {}, more: { idempotencyKey?: string } = {}) => current.service.start({ workflowId, input, scope: PERSONAL_SCOPE, actor: localOwner(), ...more }),
    state: (id: string) => current.service.state(id, PERSONAL_SCOPE),
    events: (id: string) => current.service.events(id, PERSONAL_SCOPE, 0),
    runsOf: async (workflowId: string) => (await current.runs.list(PERSONAL_SCOPE, 200)).filter((r) => r.workflowId === workflowId),
    async kill() { await current.databases.close(); listeners.length = 0; current = boot(); },
    async until(id: string, status: string, ms = 30_000) {
      const end = Date.now() + ms;
      for (;;) {
        const s = await current.service.state(id, PERSONAL_SCOPE);
        if (s.status === status) return s;
        if (Date.now() > end) throw new Error(`The run stayed ${s.status}, not ${status}. ${s.failure ?? ''}`);
        await new Promise((r) => setTimeout(r, 15));
      }
    },
    async waitFor<T>(read: () => Promise<T | null | undefined | false>, ms = 15_000): Promise<T> {
      const end = Date.now() + ms;
      for (;;) {
        const v = await read();
        if (v) return v;
        if (Date.now() > end) throw new Error('waited for something that did not happen');
        await new Promise((r) => setTimeout(r, 20));
      }
    },
    async close() { current.triggers.stop(); await Promise.all(toClose.splice(0).map((d) => d.close().catch(() => {}))); },
  };
  return w;
}
export type DynamicWorld = Awaited<ReturnType<typeof dynamicWorld>>;
