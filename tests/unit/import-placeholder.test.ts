import { describe, expect, it } from 'vitest';
import { needsOf, reviewPlaceholder, validateWorkflow } from '../../server/src/features/workflows/index.ts';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';

const definition = {
  schemaVersion: 1, inputs: { type: 'object', properties: {} }, outputs: { type: 'object', properties: {} },
  state: { lookup: { schema: {}, reducer: 'last' } }, entry: 'start',
  nodes: [
    { id: 'start', type: 'trigger.manual', config: {} },
    { id: 'Lookup', type: 'data.set', config: { sets: [{ key: 'lookup', value: { lang: 'cel', src: reviewPlaceholder(2) } }] } },
    { id: 'end', type: 'flow.end', config: {} },
  ],
  edges: [{ from: 'start', fromPort: 'next', to: 'Lookup', toPort: 'in' }, { from: 'Lookup', fromPort: 'next', to: 'end', toPort: 'in' }],
};

describe('a marked place an import could not convert', () => {
  it('is an error, so the draft cannot publish', () => {
    const { issues } = validateWorkflow(definition, celLanguage(2_000));
    expect(issues.some((i) => i.level === 'error' && i.nodeId === 'Lookup' && i.message.includes('"todo"'))).toBe(true);
  });

  it('is a review need at its pointer', () => {
    expect(needsOf(definition)).toEqual([expect.objectContaining({ kind: 'review', nodeId: 'Lookup', pointer: '/nodes/1/config/sets/0/value/src', service: 'todo.n2' })]);
  });

  it('is found inside text too, and not in a word that merely contains it', () => {
    const inText = { nodes: [{ id: 'a', config: { prompt: 'Hello {{ todo.n7 }}', other: 'mytodo.n8x' } }] };
    expect(needsOf(inText).map((n) => n.service)).toEqual(['todo.n7']);
  });
});
