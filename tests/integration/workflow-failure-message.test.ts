import { afterEach, describe, expect, it } from 'vitest';
import { cel, dynamicWorld, edge, flowDef, model, state, type DynamicWorld, type ModelScript } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
const world = async (script?: ModelScript) => { const w = await dynamicWorld(script); worlds.push(w); return w; };
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });


describe('a step failure message', () => {
  it('names the step once when a map item fails', async () => {
    const w = await world(() => { throw new Error('first broke'); });
    const kid = w.publish(flowDef([model('k', 'out')], [edge('start', 'k'), edge('k', 'end')], state('out')), 'kid');
    const def = flowDef([{ id: 'm', type: 'flow.map', config: { items: cel('inputs.items'), workflowId: kid, output: 'r' } }], [edge('start', 'm'), edge('m', 'end')], { r: { schema: { type: 'array' }, reducer: 'last' } });
    const failed = await w.until(await w.run(w.publish(def), { items: [1] }), 'failed');
    expect(failed.failure).toMatch(/^m: item 0 failed: /);
    expect(failed.failure!.match(/m: /g)).toHaveLength(1);
  }, 60_000);

  it('still names the step when its own message does not', async () => {
    const w = await world(() => { throw new Error('plain'); });
    const failed = await w.until(await w.run(w.publish(flowDef([model('m', 'out')], [edge('start', 'm'), edge('m', 'end')], state('out')))), 'failed');
    expect(failed.failure).toBe('m: plain');
  });
});
