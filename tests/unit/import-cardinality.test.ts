import { describe, expect, it } from 'vitest';
import { convert, nodeOf } from './import-support.ts';

const step = (name: string, type: string, parameters: Record<string, unknown> = {}, typeVersion = 1) => ({ name, type: `acme-nodes-base.${type}`, typeVersion, position: [0, 0], parameters });
const link = (to: string, index = 0) => ({ node: to, type: 'main', index });

describe('steps the other tool ran once per item', () => {
  it('a loop over items becomes a for-each whose body comes back to it', () => {
    const { definition } = convert({
      nodes: [step('Start', 'manualTrigger'), step('Split', 'splitOut', { fieldToSplitOut: 'orders' }), step('Each', 'splitInBatches', { batchSize: 1 }, 3), step('Tag', 'set', { assignments: { assignments: [{ name: 'id', value: '={{ $json.id }}' }] } })],
      connections: { Start: { main: [[link('Split')]] }, Split: { main: [[link('Each')]] }, Each: { main: [[], [link('Tag')]] }, Tag: { main: [[link('Each')]] } },
    });
    expect(nodeOf(definition, 'Split').config).toEqual({ sets: [{ key: 'split', value: { lang: 'cel', src: 'inputs["orders"]' } }] });
    expect(nodeOf(definition, 'Each').config).toEqual({ items: { lang: 'cel', src: 'state.split' }, item: 'each' });
    expect(nodeOf(definition, 'Tag').config).toEqual({ sets: [{ key: 'tag', value: { lang: 'cel', src: '{ "id": state.each.id }' } }] });
    expect(definition.edges).toEqual(expect.arrayContaining([
      { from: 'Each', fromPort: 'body', to: 'Tag', toPort: 'in' }, { from: 'Tag', fromPort: 'next', to: 'Each', toPort: 'again' }, { from: 'Each', fromPort: 'done', to: 'end', toPort: 'in' },
    ]));
  });

  it('a step after a list is converted with a note that it now runs once on the whole list', () => {
    const { report } = convert({
      nodes: [step('Start', 'manualTrigger'), step('Split', 'splitOut', { fieldToSplitOut: 'orders' }), step('Mark', 'set', { assignments: { assignments: [{ name: 'seen', value: true }] } })],
      connections: { Start: { main: [[link('Split')]] }, Split: { main: [[link('Mark')]] } },
    });
    expect(report.nodes[2]).toMatchObject({ outcome: 'changed', notes: [expect.stringContaining('once per item')] });
  });

  it('routing after a list is never guessed per item: the condition reads an unclear item and is marked', () => {
    const { definition } = convert({
      nodes: [step('Start', 'manualTrigger'), step('A', 'set', { assignments: { assignments: [{ name: 'x', value: 1 }] } }), step('B', 'set', { assignments: { assignments: [{ name: 'x', value: 2 }] } }), step('Join', 'merge', { mode: 'append' }), step('Check', 'if', { conditions: { conditions: [{ leftValue: '={{ $json.x }}', rightValue: 1, operator: { operation: 'equals' } }] } })],
      connections: { Start: { main: [[link('A'), link('B')]] }, A: { main: [[link('Join')]] }, B: { main: [[link('Join', 1)]] }, Join: { main: [[link('Check')]] } },
    });
    expect(nodeOf(definition, 'Join').config).toEqual({ wait: 'all' });
    expect(definition.edges.find((e) => e.from === 'Check' && e.fromPort === 'yes')!.when!.src).toMatch(/^todo\.n4$|todo\.n4/);
  });
});
