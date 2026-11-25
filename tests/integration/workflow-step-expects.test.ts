import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const LANG = celLanguage(2_000);
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const str = { type: 'string' };
const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });

const definition = (expects: unknown, retry?: unknown): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { out: { schema: str, reducer: 'last' }, after: { schema: str, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'p', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'out' }, expects, onError: { route: 'oops' }, ...(retry ? { retry } : {}) } as WorkflowDefinition['nodes'][number],
    { id: 'fallback', type: 'data.set', config: { key: 'after', value: { lang: 'cel', src: '"routed"' } } },
    { id: 'ok', type: 'data.set', config: { key: 'after', value: { lang: 'cel', src: '"passed"' } } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [edge('start', 'p'), edge('p', 'ok'), edge('p', 'fallback', 'oops'), edge('ok', 'end'), edge('fallback', 'end')],
});

const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });

async function run(def: WorkflowDefinition, step: (root: string) => Promise<string>) {
  const root = tempDir('expects-project');
  const databases = new DatabaseProviders({ dataDir: tempDir('expects-data'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  dbs.push(databases);
  const runs = new RunStore({ databases, notify: () => {} });
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 50, stepTimeoutMs: 10_000, expressionSteps: 10_000, eventPage: 500 }, projectPath: (id) => (id === 'proj' ? root : null) });
  const calls = { n: 0 };
  const bindings = { lang: LANG, gate: async () => null, runtime: async () => { calls.n += 1; return { text: await step(root), costUsd: null }; } } as unknown as RuntimeBindings;
  const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
  const service = new RunService({
    runs, engine, bindings, eventPage: 1_000, mayRunAs: (a, r) => r === a.id,
    versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version },
  });
  const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER, projectId: 'proj' });
  for (let i = 0; i < 1_000; i++) {
    const s = await service.state(id, PERSONAL_SCOPE);
    if (['finished', 'failed'].includes(s.status)) return { s, events: await service.events(id, PERSONAL_SCOPE, 0), root, calls };
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('The run did not end.');
}

describe('step expects', () => {
  it('a step that does not write its file fails and goes down the error route', async () => {
    const { s, events, calls } = await run(definition({ files: ['docs/PRD.md'] }, { max: 1, backoffMs: 0, onlyIdempotent: false }), async () => 'I could not write docs/PRD.md');
    expect(s.status).toBe('finished');
    expect(s.values.after).toBe('routed');
    expect(calls.n).toBe(2);
    expect(s.steps.find((x) => x.nodeId === 'p' && x.state === 'failed')?.error).toBe('The step finished but docs/PRD.md was not written.');
    expect(events.find((e) => e.kind === 'expects')).toMatchObject({ nodeId: 'p', checks: [{ what: 'docs/PRD.md', ok: false }] });
  });

  it('a step that writes it passes, globs included, and an empty file does not count', async () => {
    const ok = await run(definition({ files: ['docs/*.md'] }), async (root) => { fs.mkdirSync(path.join(root, 'docs')); fs.writeFileSync(path.join(root, 'docs/PRD.md'), 'x'); return 'done'; });
    expect(ok.s.values.after).toBe('passed');
    expect(ok.events.find((e) => e.kind === 'expects')).toMatchObject({ checks: [{ what: 'docs/*.md', ok: true }] });
    const empty = await run(definition({ files: ['PRD.md'] }), async (root) => { fs.writeFileSync(path.join(root, 'PRD.md'), ''); return 'done'; });
    expect(empty.s.values.after).toBe('routed');
  });

  it('fresh refuses a file the step did not touch', async () => {
    const stale = async (root: string) => { const f = path.join(root, 'PRD.md'); fs.writeFileSync(f, 'old'); fs.utimesSync(f, new Date(2020, 1, 1), new Date(2020, 1, 1)); return 'done'; };
    const a = await run(definition({ files: ['PRD.md'], fresh: true }), stale);
    expect(a.s.values.after).toBe('routed');
    expect(a.s.steps.find((x) => x.state === 'failed')?.error).toBe('The step finished but PRD.md was not changed by it.');
    const b = await run(definition({ files: ['PRD.md'] }), stale);
    expect(b.s.values.after).toBe('passed');
  });

  it('a state key must be set and non-empty', async () => {
    const a = await run(definition({ state: ['out'] }), async () => '');
    expect(a.s.values.after).toBe('routed');
    expect(a.s.steps.find((x) => x.state === 'failed')?.error).toBe('The step finished but state "out" was not set.');
    expect((await run(definition({ state: ['out'] }), async () => 'text')).s.values.after).toBe('passed');
  });
});
