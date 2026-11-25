import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { DoneWhenVerdict, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const LANG = celLanguage(2_000);
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const str = { type: 'string' };
const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });

const definition = (more: Record<string, unknown> = {}): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { out: { schema: str, reducer: 'last' }, after: { schema: str, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'p', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'out' }, ...more } as WorkflowDefinition['nodes'][number],
    { id: 'later', type: 'data.set', config: { key: 'after', value: { lang: 'cel', src: '"ran"' } } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [edge('start', 'p'), edge('p', 'later'), edge('later', 'end')],
});

const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });

async function run(def: WorkflowDefinition, runtime: () => Promise<string>, doneWhen?: RuntimeBindings['doneWhen']) {
  const databases = new DatabaseProviders({ dataDir: tempDir('stops-data'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  dbs.push(databases);
  const runs = new RunStore({ databases, notify: () => {} });
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 50, stepTimeoutMs: 10_000, expressionSteps: 10_000, eventPage: 500 } });
  const bindings = { lang: LANG, gate: async () => null, runtime: async () => ({ text: await runtime(), costUsd: null }), ...(doneWhen ? { doneWhen } : {}) } as unknown as RuntimeBindings;
  const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
  const service = new RunService({
    runs, engine, bindings, eventPage: 1_000, mayRunAs: (a, r) => r === a.id,
    versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version },
  });
  const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER, projectId: 'proj' });
  for (let i = 0; i < 1_000; i++) {
    const s = await service.state(id, PERSONAL_SCOPE);
    if (['finished', 'failed'].includes(s.status)) { const events = await service.events(id, PERSONAL_SCOPE, 0); await engine.idle(); await databases.close(); dbs.pop(); return { s, events }; }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('The run did not end.');
}

const verdict = (result: DoneWhenVerdict['result'], reason = 'because'): RuntimeBindings['doneWhen'] => async () => ({ result, reason, costUsd: 0.001 });

describe('a failed step stops the chain', () => {
  it('a step that throws ends the run failed and no later step runs', async () => {
    const { s } = await run(definition(), async () => { throw new Error('the runtime broke'); });
    expect(s.status).toBe('failed');
    expect(s.failure).toBe('p: the runtime broke');
    expect(s.values.after ?? null).toBeNull();
    expect(s.steps.some((x) => x.nodeId === 'later')).toBe(false);
  });

  it('on error continue is still honoured', async () => {
    const { s } = await run(definition({ onError: 'continue' }), async () => { throw new Error('the runtime broke'); });
    expect(s.status).toBe('finished');
    expect(s.values.after).toBe('ran');
  });
});

describe('a session that ends without an answer is a failed step', () => {
  const step = (record: Record<string, unknown>) => sessionStep({
    labelChars: 120,
    spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
    sessions: { create: (() => record) as never, get: () => record as never, cancel: () => true as never },
    projects: { get: () => ({ id: 'proj' }) as never },
    personas: { open: async () => ({ session: { id: 'p1', name: 'P', denies: [] }, text: 't', profileId: 'claude' }) },
    pollMs: 1,
  });
  const req = { projectId: 'proj', personaId: 'p1', prompt: 'go', nodeId: 'n', onHandle: () => {}, signal: new AbortController().signal } as never;

  it('empty text fails', async () => {
    await expect(step({ id: 's', status: 'completed', turn: 1, events: [{ kind: 'result', turn: 1, ok: true, subtype: 'success' }] })(req)).rejects.toThrow('without an answer');
  });

  it('an unsuccessful result fails even when the session reads completed', async () => {
    await expect(step({ id: 's', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'partial' }, { kind: 'result', turn: 1, ok: false, subtype: 'error', text: 'ran out' }] })(req)).rejects.toThrow('ran out');
  });

  it('an answer passes', async () => {
    await expect(step({ id: 's', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] })(req)).resolves.toMatchObject({ text: 'done' });
  });
});
