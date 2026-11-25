import { describe, expect, it } from 'vitest';
import { withoutKeyEcho } from '../../server/src/features/workflows/engine/steps.ts';

const ctx = { vars: { values: { hits: 'x', digest: null } } } as never;

describe('a model reply that echoes a state key', () => {
  it.each([
    ['state.hits: - one\n- two', '- one\n- two'],
    ['**state.hits:** Summary', 'Summary'],
    ['hits: Summary', 'Summary'],
  ])('drops the leading echo of %j', (reply, plain) => { expect(withoutKeyEcho(reply, ctx)).toBe(plain); });

  it('leaves ordinary text alone', () => {
    expect(withoutKeyEcho('Highlights: three things', ctx)).toBe('Highlights: three things');
    expect(withoutKeyEcho('The hits: were many', ctx)).toBe('The hits: were many');
  });
});
