import { randomUUID } from 'node:crypto';
import type { SessionEvent, SessionRecord } from '../../contracts/api.ts';
import type { WorkflowDefinition } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, resolvePolicy } from '../../server/src/features/access/index.ts';
import { BackgroundService, BackgroundStore } from '../../server/src/features/background/index.ts';
import { EventBus } from '../../server/src/features/events/index.ts';
import { improvementDataOf, ImprovementService, ImprovementStore } from '../../server/src/features/improvement/index.ts';
import { celLanguage, WorkflowStore } from '../../server/src/features/workflows/index.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import { policyGate } from '../../server/src/features/workflows/engine/policy-gate.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { backgroundConfig } from '../../server/src/shared/config/background.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { isolatedEnv } from './app.ts';
import { tempDir } from './fixture.ts';

const LANG = celLanguage(2_000);
export const cel = (src: string) => ({ lang: 'cel' as const, src });
export const flow = (nodes: WorkflowDefinition['nodes'], state: WorkflowDefinition['state']): WorkflowDefinition => {
  const all = [{ id: 'start', type: 'trigger.manual', config: {} }, ...nodes, { id: 'end', type: 'flow.end', config: {} }];
  return { schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state, entry: 'start', nodes: all, edges: all.slice(1).map((n, i) => ({ from: all[i]!.id, fromPort: 'next', to: n.id, toPort: 'in' })) };
};
export const anything = { schema: {}, reducer: 'last' as const };

export type Account = { connectionId: string; name: string; service: string; actions: { id: string; title: string; risky: boolean; unavailable: boolean }[] };

// The real stores (workflows, runs, background, proposals) over a fresh database; only the model's reply is scripted.
export async function dataWorld(env: Record<string, string> = {}) {
  const dataDir = tempDir('improve-data2b');
  const config = loadConfig({ ...isolatedEnv(dataDir), ...env });
  const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  const bus = new EventBus();
  const policies = { effective: async () => resolvePolicy([{ level: 'organisation', policy: {} }]) };
  const workflows = new WorkflowStore({ databases, lang: LANG, nameChars: 120, published: () => {} });
  const runs = new RunStore({ databases, notify: (e) => bus.emit(e) });
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 200, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 } });
  const prompts: string[] = [];
  const reply = { text: '' };
  const profile = (id: string) => (id === 'cheap' ? { id, model: 'cheap-model' } : null);
  const gate = policyGate({ policies, runs, modelOf: (id) => profile(id)?.model ?? null });
  const service = new RunService({
    runs, engine, eventPage: 500, mayRunAs: (actor, runAs) => runAs === actor.id,
    versions: { workflow: async (id) => (await workflows.get(id)).workflow, version: (w, v) => workflows.version(w, v) },
    bindings: { lang: LANG, gate, runtime: async () => { throw new Error('no session'); }, model: async (req) => { prompts.push(req.prompt); return { text: reply.text, costUsd: null }; }, card: async () => {} },
  });
  const projectId = `proj-${randomUUID()}`;
  const background = new BackgroundService({
    config: backgroundConfig({}), store: new BackgroundStore(databases), workflows, runs: service, gate, policies,
    graph: { digest: async () => null, putModelSummary: async () => {}, idle: async () => {} },
    projectName: (id) => (id === projectId ? 'Shop' : undefined), profile, on: (l) => bus.on(l), emit: (e) => bus.emit(e), warn: () => {},
  });
  await background.saveSetting({ choice: { kind: 'ask' }, monthlyCapUsd: null, paused: false });
  await background.answer(projectId, 'allow', { kind: 'ask' });
  const store = new ImprovementStore(databases);
  await store.openCount(PERSONAL_SCOPE);
  const db = await databases.store('structured');
  await db.run('DELETE FROM improvement_proposal');
  await db.run('DELETE FROM run WHERE reserve_usd IS NOT NULL');

  const records: SessionRecord[] = [];
  const accounts: Account[] = [];
  const audit: { action: string; detail: string; outcome: string }[] = [];
  const data = improvementDataOf({
    config, workflows, background, scope: PERSONAL_SCOPE, runs: () => runs.database(), sessions: () => records, accounts: () => accounts,
    audit: (n) => audit.push({ action: n.action, detail: n.detail ?? '', outcome: n.outcome ?? '' }), improvement: () => improvement, on: (l) => bus.on(l), warn: () => {},
  });
  const improvement: ImprovementService = new ImprovementService({
    config, store, background, session: () => undefined, mark: () => null, data,
    targets: { read: () => null, apply: () => {}, refusal: () => null },
    on: (l) => bus.on(l), emit: (e) => bus.emit(e), audit: (n) => audit.push({ action: n.action, detail: n.detail ?? '', outcome: n.outcome ?? '' }), warn: () => {},
  });

  const draft = async (definition: WorkflowDefinition) => (await workflows.createFrom(`wf-${randomUUID().slice(0, 8)}`, PERSONAL_SCOPE, PERSONAL_SCOPE.id, definition)).workflow.id;
  const failRuns = async (workflowId: string, nodeId: string, n: number, error: string) => {
    for (let i = 0; i < n; i++) {
      const { id } = await runs.create({ workflowId, versionId: 'v-test', adapter: 'own', input: {}, opts: { scope: PERSONAL_SCOPE, runAs: 'owner', trigger: null, projectId } });
      await runs.commit(id, { steps: [{ visit: 1, attempt: 1, nodeId, state: 'failed', error }], finish: { status: 'failed', failure: error } });
    }
  };
  let seq = 0;
  const session = (tools: string[], over: Partial<SessionRecord> = {}) => {
    const event = (e: Record<string, unknown>) => ({ seq: ++seq, at: '2026-11-25T10:00:00Z', turn: 1, ...e }) as SessionEvent;
    const r: SessionRecord = {
      id: `s-${randomUUID()}`, provider: 'claude', projectId, projectName: 'Shop', root: '/r', title: 'tidy the release notes', status: 'completed',
      createdAt: '2026-11-25T10:00:00Z', updatedAt: `2026-11-25T10:${String(seq % 60).padStart(2, '0')}:00Z`, providerSessionId: 'x', model: null, mode: 'default', turn: 1, droppedEvents: 0,
      events: [event({ kind: 'prompt', text: 'go' }), ...tools.map((name, i) => event({ kind: 'tool', phase: 'call', toolId: `t${i}`, name, summary: name }))], ...over,
    };
    records.push(r);
    return r;
  };
  const allow = () => background.saveSetting({ choice: { kind: 'profile', profileId: 'cheap' }, monthlyCapUsd: null, paused: false });
  const open = async () => (await improvement.list()).filter((p) => p.state === 'open');
  return { bus, config, databases, workflows, runs, improvement, data, audit, records, accounts, prompts, reply, projectId, draft, failRuns, session, allow, open };
}

export type DataWorld = Awaited<ReturnType<typeof dataWorld>>;
