import { afterEach, describe, expect, it } from 'vitest';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { dynamicWorld, edge, flowDef, model, state, type DynamicWorld, type ModelScript } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (script?: ModelScript) => { const w = await dynamicWorld(script); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const steps = async (w: DynamicWorld, id: string) => (await w.runs.traceSteps(id)).filter((r) => r.nodeId !== 'start');

describe('cancelling a run', () => {
  it('marks a waiting step cancelled and keeps the reason on the run', async () => {
    const w = await world();
    const id = await w.run(w.publish(flowDef([{ id: 'wt', type: 'flow.wait', config: { duration: { amount: 1, unit: 'hours' } } }], [edge('start', 'wt'), edge('wt', 'end')])));
    await w.until(id, 'waiting');
    await w.service.cancel(id, PERSONAL_SCOPE, 'changed my mind');
    const done = await w.state(id);
    expect(done).toMatchObject({ status: 'cancelled', failure: 'changed my mind' });
    expect((await steps(w, id)).map((r) => [r.nodeId, r.state])).toEqual([['wt', 'cancelled']]);
  });

  it('marks a step that was running cancelled, not failed', async () => {
    const hold = new Promise<string>(() => {});
    const w = await world(() => hold);
    const id = await w.run(w.publish(flowDef([model('m', 'out')], [edge('start', 'm'), edge('m', 'end')], state('out'))));
    await w.waitFor(async () => (await steps(w, id)).some((r) => r.state === 'running'));
    await w.service.cancel(id, PERSONAL_SCOPE, 'mid-run');
    expect((await steps(w, id)).map((r) => [r.state, r.error])).toEqual([['cancelled', null]]);
  });

});
