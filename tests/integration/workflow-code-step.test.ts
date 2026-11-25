import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import type { CodeRunResult } from '../../server/src/features/executor/index.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { CodeStepRequest, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const lang = celLanguage(2_000);
const def: WorkflowDefinition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: { type: 'string' }, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'c', type: 'code.run', config: { language: 'javascript', code: 'return "hi";', minLevel: 2, output: 'out', egressHosts: ['api.test'], limits: { wallMs: 500 } } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [{ from: 'start', fromPort: 'next', to: 'c', toPort: 'in' }, { from: 'c', fromPort: 'next', to: 'end', toPort: 'in' }],
};
const result = (exitReason: CodeRunResult['exitReason'], outputs: unknown = null): CodeRunResult => ({ outputs, logs: 'boom', exitReason, usage: { ms: 1, peakMemoryMb: null }, level: 2, codeHash: 'h' });

describe('a code step in a workflow run', () => {
  const open: DatabaseProviders[] = [];
  afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });

  async function run(code?: RuntimeBindings['code']) {
    const databases = new DatabaseProviders({ dataDir: tempDir('code-step-run'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    open.push(databases);
    const runs = new RunStore({ databases, notify: () => {} });
    const engine = new OwnRunner({ runs, lang, limits: { leaseMs: 30_000, stepLimit: 100, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 } });
    const v: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
    const service = new RunService({
      runs, engine, eventPage: 500, mayRunAs: () => true,
      versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => v },
      bindings: { lang, runtime: async () => ({ text: '', costUsd: null }), model: async () => ({ text: '', costUsd: null }), card: async () => {}, gate: async () => null, ...(code ? { code } : {}) },
    });
    const id = await service.start({ workflowId: 'w1', input: { n: 1 }, scope: PERSONAL_SCOPE, actor: OWNER });
    for (let i = 0; i < 300; i++) { const s = await service.state(id, PERSONAL_SCOPE); if (['finished', 'failed'].includes(s.status)) return s; await new Promise((r) => setTimeout(r, 20)); }
    throw new Error('the run did not end');
  }

  it('hands the grants, limits and inputs to the sandbox binding and keeps the result in state', async () => {
    let seen: CodeStepRequest | null = null;
    const s = await run(async (r) => { seen = r; return result('ok', 'hi'); });
    expect(s.status).toBe('finished');
    expect(s.values.out).toBe('hi');
    expect(seen!.spec).toMatchObject({ minLevel: 2, grants: { egressHosts: ['api.test'], readPaths: [], secrets: [] }, limits: { wallMs: 500 } });
    expect(seen!.inputs).toEqual({ input: { n: 1 }, state: {} });
  });

  it('fails the run with the exit reason when the step does not end ok', async () => {
    const s = await run(async () => result('timeout'));
    expect(s.status).toBe('failed');
    expect(s.failure).toContain('timeout');
  });

  it('fails the run when no sandbox is configured', async () => {
    const s = await run();
    expect(s.status).toBe('failed');
    expect(s.failure).toContain('no sandbox is configured');
  });
});
