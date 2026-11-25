import { afterEach, describe, expect, it } from 'vitest';
import type { PersonaV2Wire } from '../../contracts/api.ts';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { PARALLEL_WRITE } from '../../server/src/features/workflows/parallel-writes.ts';
import type { TurnContext } from '../../server/src/features/sessions/providers/types.ts';
import { makeApp } from '../support/app.ts';
import { cel, dynamicWorld, edge, flowDef, type DynamicWorld } from '../support/dynamic-world.ts';
import { scriptedProvider } from '../support/providers.ts';
import { draftOf, publish, publishApproved } from '../support/workflow-manifest.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const out = { out: { schema: { type: 'string' }, reducer: 'last' as const } };
const kidDef = (personaId: string) => flowDef([{ id: 'work', type: 'agent.persona', config: { personaId, prompt: 'change it', output: 'out' } }], [edge('start', 'work'), edge('work', 'end')], out);
const mapDef = (kid: string, concurrency: number) => flowDef(
  [{ id: 'fan', type: 'flow.map', config: { items: cel('[1, 2]'), workflowId: kid, output: 'results', errors: 'failed', concurrency, onItemError: 'collect-errors' } }],
  [edge('start', 'fan'), edge('fan', 'end')], { results: { schema: { type: 'array' }, reducer: 'last' }, failed: { schema: { type: 'array' }, reducer: 'last' } },
);

async function sessionWorld(denies: string[]) {
  const w = await dynamicWorld();
  worlds.push(w);
  const started: string[] = [];
  const audit: { action: string; detail?: string }[] = [];
  const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] };
  w.bindings.runtime = sessionStep({
    labelChars: 120, pollMs: 1, audit: (row) => { audit.push(row as never); },
    spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
    sessions: { create: ((_p: unknown, _r: unknown, prompt: string) => { started.push(prompt); return record; }) as never, get: () => record as never, cancel: () => true as never },
    projects: { get: () => ({ id: 'proj' }) as never },
    personas: { open: async (id) => ({ session: { id, name: id, denies: denies as never }, text: 't', profileId: 'claude' }) },
  });
  return { w, started, audit };
}

const runIn = (w: DynamicWorld, id: string, kind: 'manual' | 'schedule') => w.service.start({ workflowId: id, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), projectId: 'proj', trigger: { kind, id: null } });

describe('items that write do not run side by side without a copy', () => {
  it('AC-S3: a writing persona in a parallel item starts no session, attended or not; the same map at one at a time runs', async () => {
    const { w, started, audit } = await sessionWorld([]);
    const kid = w.publish(kidDef('builder'), 'kid');
    for (const kind of ['manual', 'schedule'] as const) {
      const done = await w.until(await runIn(w, w.publish(mapDef(kid, 2)), kind), 'finished');
      expect(done.values.failed).toEqual([{ index: 0, error: expect.stringContaining(PARALLEL_WRITE) }, { index: 1, error: expect.stringContaining(PARALLEL_WRITE) }]);
    }
    expect(started).toEqual([]);
    expect(audit.filter((a) => a.action === 'parallel writing item refused')).toHaveLength(4);
    expect(audit.every((a) => !a.detail?.includes('change it'))).toBe(true);

    const one = await w.until(await runIn(w, w.publish(mapDef(kid, 1)), 'manual'), 'finished');
    expect(one.values.failed).toEqual([]);
    expect(started).toHaveLength(2);
  });

  it('a writing persona reached through a sub-workflow inside a parallel item is refused too', async () => {
    const { w, started } = await sessionWorld([]);
    const grand = w.publish(kidDef('builder'), 'grand');
    const kid = w.publish(flowDef([{ id: 'sub', type: 'flow.subworkflow', config: { workflowId: grand, output: 'sub' } }], [edge('start', 'sub'), edge('sub', 'end')], { sub: { schema: {}, reducer: 'last' as const } }), 'kid');
    const done = await w.until(await runIn(w, w.publish(mapDef(kid, 2)), 'manual'), 'finished');
    expect(done.values.failed).toEqual([{ index: 0, error: expect.stringContaining(PARALLEL_WRITE) }, { index: 1, error: expect.stringContaining(PARALLEL_WRITE) }]);
    expect(started).toEqual([]);
  });

  it('a persona that cannot write runs in parallel items', async () => {
    const { w, started } = await sessionWorld(['write']);
    const kid = w.publish(kidDef('reviewer'), 'kid');
    const done = await w.until(await runIn(w, w.publish(mapDef(kid, 2)), 'manual'), 'finished');
    expect(done.values.failed).toEqual([]);
    expect(started).toHaveLength(2);
  });

  it('a map that runs a writing workflow several at a time publishes, since each item gets a copy at run time', async () => {
    const quiet = scriptedProvider('quiet', async (ctx: TurnContext) => { ctx.emit({ kind: 'result', ok: true, subtype: 'success' }); });
    const app = makeApp({}, [quiet]);
    const persona = async (denies: string[]) => (await app.json<{ persona: PersonaV2Wire }>('/api/personas', { method: 'POST', body: { name: `P ${denies.join('-') || 'writer'}`, instructions: 'Work.', profileId: 'quiet', denies } })).body.persona.id;
    const writer = await persona([]);
    const reader = await persona(['write']);
    const writes = await draftOf(app, kidDef(writer), 'Writes');
    await publishApproved(app, writes);
    const reads = await draftOf(app, kidDef(reader), 'Reads');
    await publishApproved(app, reads);

    expect((await publish(app, await draftOf(app, mapDef(writes, 2), 'Loop'))).status).toBe(200);
    expect((await publish(app, await draftOf(app, mapDef(writes, 1), 'Loop one'))).status).toBe(200);
    expect((await publish(app, await draftOf(app, mapDef(reads, 2), 'Loop reads'))).status).toBe(200);
  });
});
