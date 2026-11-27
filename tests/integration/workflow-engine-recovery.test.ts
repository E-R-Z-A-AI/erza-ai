import { afterEach, describe, expect, it } from 'vitest';
import type { WorkflowDefinition, WorkflowVersion } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE, type Actor } from '../../server/src/features/access/index.ts';
import { OwnRunner } from '../../server/src/features/workflows/engine/own/runner.ts';
import type { EngineLimits, EnginePort, RuntimeBindings } from '../../server/src/features/workflows/engine/port.ts';
import { RunStore } from '../../server/src/features/workflows/engine/run-store.ts';
import { RunService } from '../../server/src/features/workflows/engine/service.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { DatabaseProviders } from '../../server/src/shared/infrastructure/database/index.ts';
import { tempDir } from '../support/fixture.ts';

// Stands for any other engine: same code, another id, so none of the run's working state is its own.
class OtherEngine extends OwnRunner { override readonly id = 'other'; }
const OWNER: Actor = { id: 'owner', kind: 'person', instance: 'local' };
const LEASE_MS = 300;
const lang = celLanguage(2_000);
const str = { type: 'string' };

const one = (node: WorkflowDefinition['nodes'][number]): WorkflowDefinition => ({
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} }, state: { out: { schema: str, reducer: 'last' } }, entry: 'start',
  nodes: [{ id: 'start', type: 'trigger.manual', config: {} }, node, { id: 'end', type: 'flow.end', config: {} }],
  edges: [{ from: 'start', fromPort: 'next', to: node.id, toPort: 'in' }, { from: node.id, fromPort: 'next', to: 'end', toPort: 'in' }],
});
const approval: WorkflowDefinition = {
  ...one({ id: 'ask', type: 'human.approval', config: { message: 'Go on?' }, timeoutMs: 1_500 }),
  edges: [{ from: 'start', fromPort: 'next', to: 'ask', toPort: 'in' }, { from: 'ask', fromPort: 'approved', to: 'end', toPort: 'in' }, { from: 'ask', fromPort: 'rejected', to: 'end', toPort: 'in' }],
};

describe('the own runner after a process stops', () => {
  const open: DatabaseProviders[] = [];
  afterEach(async () => { await Promise.all(open.splice(0).map((d) => d.close())); });

  function boot(dataDir: string, def: WorkflowDefinition, bindings: Partial<RuntimeBindings>, bus: string[] = [], make: (d: { runs: RunStore; lang: typeof lang; limits: EngineLimits }) => EnginePort = (d) => new OwnRunner(d)) {
    const databases = new DatabaseProviders({ dataDir, databaseUrl: process.env.ACC_TEST_POSTGRES_URL ?? '', databaseMaxConnections: 2 });
    open.push(databases);
    const runs = new RunStore({ databases, notify: (e) => bus.push(e.name) });
    const engine = make({ runs, lang, limits: { leaseMs: LEASE_MS, stepLimit: 100, stepTimeoutMs: 30_000, expressionSteps: 10_000, eventPage: 500 } });
    const v: WorkflowVersion = { id: 'v1', workflowId: 'w1', number: 1, contentHash: 'h', definition: def, pins: [], publishedAt: new Date().toISOString(), publishedBy: 'person:owner' };
    const service = new RunService({
      runs, engine, eventPage: 500, mayRunAs: () => true,
      versions: { workflow: async () => ({ scope: PERSONAL_SCOPE, publishedVersionId: 'v1' }), version: async () => v },
      bindings: { lang, runtime: async () => ({ text: 'r', costUsd: null }), model: async () => ({ text: 'm', costUsd: null }), card: async () => {}, gate: async () => null, ...bindings },
    });
    return { databases, service, runs };
  }
  const until = async (read: () => Promise<boolean>) => { for (let i = 0; i < 600 && !(await read()); i++) await new Promise((r) => setTimeout(r, 20)); };

  it('never continues a run on an engine other than the one that started it, and keeps its approval for that engine', async () => {
    const dataDir = tempDir('recovery');
    const first = boot(dataDir, approval, {});
    const id = await first.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
    await until(async () => (await first.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
    const open = (await first.service.state(id, PERSONAL_SCOPE)).openInterrupts[0];
    const seq = (await first.runs.get(id))!.lastSeq;
    await first.databases.close();

    const other = boot(dataDir, approval, {}, [], (d) => new OtherEngine(d));
    await new Promise((r) => setTimeout(r, LEASE_MS + 100));
    await other.service.sweep();
    expect((await other.service.state(id, PERSONAL_SCOPE)).status).toBe('waiting');
    expect((await other.runs.get(id))!.lastSeq).toBe(seq);
    await expect(other.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER)).rejects.toMatchObject({ status: 409, code: 'other-engine' });
    await other.databases.close();

    const back = boot(dataDir, approval, {});
    await back.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER);
    await until(async () => (await back.service.state(id, PERSONAL_SCOPE)).status === 'finished');
    expect((await back.service.state(id, PERSONAL_SCOPE)).status).toBe('finished');
  }, 60_000);

  it('hands back an approval whose answer was cut off by a stopped process, so it can be answered again', async () => {
    const dataDir = tempDir('recovery');
    const first = boot(dataDir, approval, {});
    const id = await first.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
    await until(async () => (await first.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
    const open = (await first.service.state(id, PERSONAL_SCOPE)).openInterrupts[0];
    expect(await first.runs.claimInterrupt(open.id, { interruptId: open.id, kind: 'approve', by: 'person:owner' })).toBe(true);
    await first.databases.close();

    const second = boot(dataDir, approval, {});
    expect((await second.runs.interrupt(open.id))!.state).toBe('answering');
    await second.service.sweep();
    expect((await second.runs.interrupt(open.id))!.state).toBe('delivery-failed');
    expect((await second.runs.openIn(PERSONAL_SCOPE)).map((i) => i.id)).toContain(open.id);
    await second.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER);
    await until(async () => (await second.service.state(id, PERSONAL_SCOPE)).status === 'finished');
    expect((await second.service.state(id, PERSONAL_SCOPE)).status).toBe('finished');
  }, 60_000);

  it('re-runs an idempotent step that was under way, once the dead process lease has expired', async () => {
    const dataDir = tempDir('recovery');
    let calls = 0;
    const never = new Promise<never>(() => {});
    const bindings = { model: async () => { calls += 1; if (calls === 1) await never; return { text: 'second try', costUsd: null }; } };
    const first = boot(dataDir, one({ id: 'm', type: 'model.call', config: { profileId: 'p', prompt: 'go', output: 'out' } }), bindings);
    const id = await first.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
    await until(async () => calls === 1);
    await first.databases.close();

    const second = boot(dataDir, one({ id: 'm', type: 'model.call', config: { profileId: 'p', prompt: 'go', output: 'out' } }), bindings);
    await second.service.sweep();
    expect((await second.service.state(id, PERSONAL_SCOPE)).status).toBe('running');
    await new Promise((r) => setTimeout(r, LEASE_MS + 100));
    await second.service.sweep();
    await until(async () => (await second.service.state(id, PERSONAL_SCOPE)).status === 'finished');
    const done = await second.service.state(id, PERSONAL_SCOPE);
    expect(done.status).toBe('finished');
    expect(done.values.out).toBe('second try');
    expect(calls).toBe(2);
  }, 60_000);

  it('sends a non-idempotent step that was under way down its error route, without repeating it', async () => {
    const dataDir = tempDir('recovery');
    let calls = 0;
    const never = new Promise<never>(() => {});
    const bindings = { runtime: async () => { calls += 1; await never; return { text: '', costUsd: null }; } };
    const node = { id: 'p', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'out' }, onError: 'continue' as const };
    const first = boot(dataDir, one(node), bindings);
    const id = await first.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
    await until(async () => calls === 1);
    await first.databases.close();

    const second = boot(dataDir, one(node), bindings);
    await new Promise((r) => setTimeout(r, LEASE_MS + 100));
    await second.service.sweep();
    await until(async () => (await second.service.state(id, PERSONAL_SCOPE)).status === 'finished');
    expect((await second.service.state(id, PERSONAL_SCOPE)).status).toBe('finished');
    expect(calls).toBe(1);
  }, 60_000);

  it('does not repeat a non-idempotent step that was under way; the run fails and says why', async () => {
    const dataDir = tempDir('recovery');
    let calls = 0;
    const never = new Promise<never>(() => {});
    const bindings = { runtime: async () => { calls += 1; await never; return { text: '', costUsd: null }; } };
    const node = { id: 'p', type: 'agent.persona', config: { personaId: 'writer', prompt: 'go', output: 'out' } };
    const first = boot(dataDir, one(node), bindings);
    const id = await first.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
    await until(async () => calls === 1);
    await first.databases.close();

    const second = boot(dataDir, one(node), bindings);
    await new Promise((r) => setTimeout(r, LEASE_MS + 100));
    await second.service.sweep();
    await until(async () => (await second.service.state(id, PERSONAL_SCOPE)).status === 'failed');
    const failed = await second.service.state(id, PERSONAL_SCOPE);
    expect(failed.failure).toContain('was not repeated');
    expect(calls).toBe(1);
  }, 60_000);

  it('applies the timeout of an approval: past due it fails the run, tells the Inbox, and refuses a late answer', async () => {
    const dataDir = tempDir('recovery');
    const bus: string[] = [];
    const w = boot(dataDir, approval, {}, bus);
    const id = await w.service.start({ workflowId: 'w1', input: {}, scope: PERSONAL_SCOPE, actor: OWNER });
    await until(async () => (await w.service.state(id, PERSONAL_SCOPE)).status === 'waiting');
    const open = (await w.service.state(id, PERSONAL_SCOPE)).openInterrupts[0];
    expect(open.timeoutMs).toBe(1_500);
    await w.service.sweep();
    expect((await w.service.state(id, PERSONAL_SCOPE)).status).toBe('waiting');
    await new Promise((r) => setTimeout(r, 1_700));
    bus.length = 0;
    await w.service.sweep();
    const failed = await w.service.state(id, PERSONAL_SCOPE);
    expect(failed.status).toBe('failed');
    expect(failed.failure).toContain('before it was due');
    expect(bus).toContain('inbox-changed');
    await expect(w.service.answer(id, PERSONAL_SCOPE, open.id, 'approve', undefined, OWNER)).rejects.toMatchObject({ status: 409 });
  }, 60_000);
});
