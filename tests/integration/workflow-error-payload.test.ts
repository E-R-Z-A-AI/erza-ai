import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { errorKey } from '../../server/src/features/workflows/engine/error-payload.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { runnerConfig } from '../../server/src/features/workflows/standalone/config.ts';
import { Host } from '../../server/src/features/workflows/standalone/host.ts';
import { FileRunStore } from '../../server/src/features/workflows/standalone/store.ts';
import { validateWorkflow } from '../../server/src/features/workflows/validate.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

const LANG = celLanguage(2_000);
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const ERROR_CHARS = 120;
const SECRET = 'sk-abcdefghijklmnopqrstuvwxyz123456';
const edge = (from: string, to: string, fromPort = 'next') => ({ from, fromPort, to, toPort: 'in' });

function definition(onError: unknown, declare = true, read = declare): WorkflowDefinition {
  return {
    schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, entry: 'start',
    state: { out: { schema: {}, reducer: 'last' }, after: { schema: {}, reducer: 'last' }, ...(declare ? { fetch_error: { schema: {}, reducer: 'last' } } : {}) },
    nodes: [
      { id: 'start', type: 'trigger.manual', config: {} },
      { id: 'fetch', type: 'http.request', config: { method: 'GET', url: 'https://example.com/x', output: 'out' }, ...(onError === undefined ? {} : { onError }) } as WorkflowDefinition['nodes'][number],
      { id: 'later', type: 'data.set', config: { key: 'after', value: { lang: 'cel', src: read ? 'state.fetch_error == null ? "no error" : state.fetch_error.message' : '"no error"' } } },
      { id: 'end', type: 'flow.end', config: {} },
    ],
    edges: [edge('start', 'fetch'), edge('fetch', 'later'), ...(typeof onError === 'object' ? [edge('fetch', 'later', 'failed')] : []), edge('later', 'end')],
  };
}

const dbs: DatabaseProviders[] = [];
afterEach(async () => { await Promise.all(dbs.splice(0).map((d) => d.close())); });

const failing = (message: string) => ({ lang: LANG, gate: async () => null, http: async () => { throw new Error(message); } }) as unknown as RuntimeBindings;

async function own(def: WorkflowDefinition, message: string) {
  const databases = new DatabaseProviders({ dataDir: tempDir('err-data'), databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
  dbs.push(databases);
  const runs = new RunStore({ databases, notify: () => {} });
  const engine = new OwnRunner({ runs, lang: LANG, limits: { leaseMs: 5_000, stepLimit: 50, stepTimeoutMs: 10_000, expressionSteps: 10_000, eventPage: 500, errorChars: ERROR_CHARS } });
  const version: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
  const service = new RunService({
    runs, engine, bindings: failing(message), eventPage: 1_000, mayRunAs: (a, r) => r === a.id,
    versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => version },
  });
  const id = await service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
  for (let i = 0; i < 1_000; i++) {
    const s = await service.state(id, PERSONAL_SCOPE);
    if (['finished', 'failed'].includes(s.status)) { await engine.idle(); return s; }
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error('The run did not end.');
}

async function runner(def: WorkflowDefinition, message: string) {
  const host = new Host({ def, schema: { env: [], secrets: [], runtimes: [], egressHosts: [] }, store: new FileRunStore(tempDir('err-runner')), bindings: failing(message), config: runnerConfig({ RUNNER_ERROR_CHARS: String(ERROR_CHARS) }), env: {} });
  const run = await host.start({}, () => {});
  return { status: run.status, values: run.vars.values, failure: run.failure };
}

describe('a failed step leaves its error in <node>_error', () => {
  for (const [name, go] of [['own runner', own], ['exported runner', runner]] as const) {
    it(`${name}: a route writes the payload and follows; continue too; fail writes nothing`, async () => {
      const routed = await go(definition({ route: 'failed' }), `refused: ${SECRET}`);
      expect(routed.status).toBe('finished');
      const payload = routed.values.fetch_error as Record<string, unknown>;
      expect(payload).toMatchObject({ nodeId: 'fetch', nodeType: 'http.request', attempts: 1 });
      expect(Object.keys(payload).sort()).toEqual(['at', 'attempts', 'message', 'nodeId', 'nodeType']);
      expect(payload.message).not.toContain(SECRET);
      expect(payload.message).toContain('hidden');
      expect(routed.values.after).toBe(payload.message);

      const continued = await go(definition('continue'), 'x'.repeat(5_000));
      expect(continued.status).toBe('finished');
      expect(((continued.values.fetch_error as { message: string }).message).length).toBe(ERROR_CHARS);

      const failed = await go(definition('fail', true, false), 'boom');
      expect(failed.status).toBe('failed');
      expect(failed.values?.fetch_error ?? null).toBeNull();
    });

    it(`${name}: an undeclared key writes nothing and the route still goes`, async () => {
      const s = await go(definition({ route: 'failed' }, false), 'boom');
      expect(s.status).toBe('finished');
      expect(s.values.after).toBe('no error');
    });
  }

  it('validation: the key counts as written, an undeclared key warns, colliding ids fail', () => {
    const ok = validateWorkflow(definition({ route: 'failed' }), LANG);
    expect(ok.issues.filter((i) => i.level === 'error')).toEqual([]);
    const reads = validateWorkflow(definition({ route: 'failed' }, false, true), LANG);
    expect(reads.issues).toContainEqual(expect.objectContaining({ level: 'warning', message: 'Declare state "fetch_error" to read why this step failed.' }));
    expect(reads.issues).toContainEqual(expect.objectContaining({ level: 'error', message: expect.stringContaining('reads state "fetch_error", which no node writes') }));
    const def = definition('continue');
    def.nodes.splice(2, 0, { id: 'Fetch', type: 'http.request', config: { method: 'GET', url: 'https://example.com/y', output: 'out' }, onError: 'continue' } as WorkflowDefinition['nodes'][number]);
    def.edges = [edge('start', 'fetch'), edge('fetch', 'Fetch'), edge('Fetch', 'later'), edge('later', 'end')];
    expect(validateWorkflow(def, LANG).issues).toContainEqual(expect.objectContaining({ level: 'error', message: expect.stringContaining('would both keep their error in state "fetch_error"') }));
  });

  it('a node id with capitals and dashes maps to a valid state key', () => {
    expect(errorKey('Fetch-Orders.v2')).toBe('fetch_orders_v2_error');
    expect(errorKey('x'.repeat(80))).toHaveLength(64);
  });
});
