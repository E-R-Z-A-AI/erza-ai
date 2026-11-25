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
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 50, stepTimeoutMs: 10_000, expressionSteps: 10_000, eventPage: 500, keepOutputChars: 10 } });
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

describe('done when', () => {
  it('met passes and the result is kept on the run', async () => {
    const seen: { doneWhen: string; output: string }[] = [];
    const { s, events } = await run(definition({ doneWhen: 'it names a file' }), async () => 'wrote a.md', async (r) => { seen.push({ doneWhen: r.doneWhen, output: r.output }); return { result: 'met', reason: '', costUsd: null }; });
    expect(s.status).toBe('finished');
    expect(seen).toEqual([{ doneWhen: 'it names a file', output: 'wrote a.md' }]);
    expect(events.find((e) => e.kind === 'done-when')).toMatchObject({ nodeId: 'p', doneWhen: 'it names a file', result: 'met' });
  });

  it('unmet fails the step with the checker reason and stops the chain', async () => {
    const { s } = await run(definition({ doneWhen: 'it names a file' }), async () => 'I could not write it', verdict('unmet', 'no file is named'));
    expect(s.status).toBe('failed');
    expect(s.failure).toContain('no file is named');
    expect(s.values.after ?? null).toBeNull();
  });

  it('a checker that gave no verdict does not pass the step', async () => {
    const { s } = await run(definition({ doneWhen: 'x' }), async () => 'out', verdict('unchecked', 'the checker timed out'));
    expect(s.status).toBe('failed');
    expect(s.failure).toContain('could not be checked');
  });

  it('keeps the step output on the run when the line is not met, cut to the limit', async () => {
    const { events } = await run(definition({ doneWhen: 'x' }), async () => 'I could not write it at all', verdict('unmet', 'no file'));
    expect(events.find((e) => e.kind === 'done-when')).toMatchObject({ result: 'unmet', output: 'I could no...' });
  });

  it('a checker that throws fails the step as unchecked and still keeps the output', async () => {
    const { s, events } = await run(definition({ doneWhen: 'x' }), async () => 'out', async () => { throw new Error('timed out'); });
    expect(s.status).toBe('failed');
    expect(s.failure).toContain('could not be checked');
    expect(s.failure).toContain('timed out');
    expect(events.find((e) => e.kind === 'done-when')).toMatchObject({ result: 'unchecked', output: 'out' });
  });

  it('does not keep the output of a met line', async () => {
    const { events } = await run(definition({ doneWhen: 'x' }), async () => 'fine', verdict('met', ''));
    expect(events.find((e) => e.kind === 'done-when')).not.toHaveProperty('output');
  });
});
