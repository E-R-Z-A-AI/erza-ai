import { afterEach, describe, expect, it } from 'vitest';
import type { RunItem } from '../../contracts/workflows.ts';
import { PERSONAL_SCOPE } from '../../server/src/features/access/index.ts';
import { cel, dynamicWorld, edge, flowDef, model, state, type DynamicWorld } from '../support/dynamic-world.ts';

const worlds: DynamicWorld[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map((w) => w.close())); });

const arr = { schema: { type: 'array' }, reducer: 'last' as const };
const loop = (kid: string, more: Record<string, unknown> = {}) => flowDef(
  [{ id: 'fan', type: 'flow.map', config: { items: cel('inputs.items'), workflowId: kid, output: 'results', errors: 'failed', onItemError: 'collect-errors', label: cel('"Spec " + item.name'), itemsKey: 'items', concurrency: 1, ...more } }],
  [edge('start', 'fan'), edge('fan', 'end')], { results: arr, failed: arr, items: arr },
);

describe('flow.map keeps a result per item', () => {
  it('AC-9: writes items with index, label, status, run, cost and error; a failed item leaves the others done', async () => {
    const w = await dynamicWorld((req) => { if (req.prompt.includes('b')) throw new Error('item b broke sk-ant-api03-SECRETSECRETSECRETSECRETSECRET'); return 'ok'; });
    worlds.push(w);
    const kid = w.publish(flowDef([model('m', 'out', 'work {{ inputs.item.name }}')], [edge('start', 'm'), edge('m', 'end')], state('out')), 'kid');
    const done = await w.until(await w.run(w.publish(loop(kid)), { items: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] }), 'finished');
    const items = done.values.items as RunItem[];
    const kids = (await w.runsOf(kid)).filter((r) => r.parentRunId === done.id);
    expect(items.map(({ index, label, status, cardId }) => ({ index, label, status, cardId }))).toEqual([
      { index: 0, label: 'Spec a', status: 'done', cardId: null }, { index: 1, label: 'Spec b', status: 'failed', cardId: null }, { index: 2, label: 'Spec c', status: 'done', cardId: null },
    ]);
    expect(new Set(items.map((i) => i.runId))).toEqual(new Set(kids.map((k) => k.id)));
    expect(items[0].costUsd).toBeCloseTo(0.01);
    expect(items[0].error).toBeNull();
    expect(items[1].error).toContain('item b broke');
    expect(items[1].error).not.toContain('SECRETSECRET');
    expect(kids.map((k) => k.item?.label).sort()).toEqual(['Spec a', 'Spec b', 'Spec c']);
    expect(kids.every((k) => k.item?.parallel === false)).toBe(true);
  });

  it('AC-9: a cancelled child is cancelled and the others go on', async () => {
    const w = await dynamicWorld();
    worlds.push(w);
    const kid = w.publish(flowDef([{ id: 'ask', type: 'human.approval', config: { message: 'Go on?' } }], [edge('start', 'ask'), edge('ask', 'end', 'approved'), edge('ask', 'end', 'rejected')]), 'kid');
    const id = await w.run(w.publish(loop(kid, { concurrency: 2 })), { items: [{ name: 'a' }, { name: 'b' }] });
    const waiting = await w.waitFor(async () => { const k = (await w.runsOf(kid)).filter((r) => r.status === 'waiting'); return k.length === 2 ? k : null; });
    const [first, second] = waiting.sort((x, y) => (x.item!.index - y.item!.index));
    const question = (await w.state(first.id)).openInterrupts[0].question;
    expect(question).toContain('(Spec a)');
    await w.service.cancel(first.id, PERSONAL_SCOPE, 'Not this one.');
    const open = (await w.state(second.id)).openInterrupts[0];
    await w.service.answer(second.id, PERSONAL_SCOPE, open.id, 'approve', undefined, { id: 'owner', kind: 'person', instance: 'local' });
    const done = await w.until(id, 'finished');
    expect((done.values.items as RunItem[]).map((i) => i.status)).toEqual(['cancelled', 'done']);
  });
});
