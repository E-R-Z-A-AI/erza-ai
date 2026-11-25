import { afterEach, describe, expect, it } from 'vitest';
import { localOwner, PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { sessionStep } from '../../server/src/features/workflows/engine/session-step.ts';
import { dynamicWorld, edge, flowDef, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const def = flowDef([{ id: 'work', type: 'agent.persona', config: { personaId: 'p1', prompt: 'write it', output: 'out' } }], [edge('start', 'work'), edge('work', 'end')], { out: { schema: { type: 'string' }, reducer: 'last' } });

describe('a persona step may ask a person only when a person started the run', () => {
  it('a manual run is attended; a schedule, webhook or event run is not', async () => {
    const w = await dynamicWorld();
    worlds.push(w);
    const id = w.publish(def);
    await w.until(await w.run(id), 'finished');
    for (const kind of ['schedule', 'webhook', 'event'] as const) {
      const run = await w.service.start({ workflowId: id, input: {}, scope: PERSONAL_SCOPE, actor: localOwner(), trigger: { kind, id: 'x' } });
      await w.until(run, 'finished');
    }
    expect(w.calls.runtime.map((c) => c.attended)).toEqual([true, false, false, false]);
  });

  it('the session of a step is unattended unless the request says attended', async () => {
    const more: Record<string, unknown>[] = [];
    const record = { id: 's1', status: 'completed', turn: 1, events: [{ kind: 'text', turn: 1, text: 'done' }] };
    const run = sessionStep({
      labelChars: 120,
      spend: { budget: async () => ({ limitUsd: 10, spentUsd: 0 }), attended: { minutes: null, turns: null, budgetUsd: null }, unattended: { minutes: 30, turns: 50, budgetUsd: 5 } },
      sessions: { create: ((_p: unknown, _r: unknown, _t: unknown, _m: unknown, m: Record<string, unknown>) => { more.push(m); return record; }) as never, get: () => record as never, cancel: () => true as never },
      projects: { get: () => ({ id: 'proj' }) as never },
      personas: { open: async () => ({ session: { id: 'p1', name: 'P', denies: [] }, text: 't', profileId: 'claude' }) },
      pollMs: 1,
    });
    const base = { projectId: 'proj', personaId: 'p1', prompt: 'go', nodeId: 'n', onHandle: () => {}, signal: new AbortController().signal };
    await run({ ...base, attended: true } as never);
    await run(base as never);
    await run({ ...base, attended: false } as never);
    expect(more.map((m) => m.unattended)).toEqual([false, true, true]);
  });
});
