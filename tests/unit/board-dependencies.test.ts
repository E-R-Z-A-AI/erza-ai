import { describe, expect, it } from 'vitest';
import { checkBlockers, checkParent, type CardRef } from '../../server/src/features/board/dependencies.ts';

const ref = (id: string, projectId = 'p', parentId: string | null = null): CardRef => ({ id, projectId, parentId });
const edges = (pairs: [string, string[]][]) => new Map(pairs);

describe('blockers and sub-tasks (AC-8)', () => {
  it('refuses a self-edge, a cycle, another project and too many', () => {
    expect(() => checkBlockers(ref('a'), [ref('a')], ['a'], edges([]), 5)).toThrow(/itself/);
    expect(() => checkBlockers(ref('a'), [ref('b')], ['b'], edges([['b', ['c']], ['c', ['a']]]), 5)).toThrow(/circle/);
    expect(() => checkBlockers(ref('a'), [ref('b', 'other')], ['b'], edges([]), 5)).toThrow(/same project/);
    expect(() => checkBlockers(ref('a'), [], ['ghost'], edges([]), 5)).toThrow(/same project/);
    expect(() => checkBlockers(ref('a'), [ref('b'), ref('c')], ['b', 'c'], edges([]), 1)).toThrow(/at most 1/);
    expect(() => checkBlockers(ref('a'), [ref('b'), ref('c')], ['b', 'c'], edges([['b', ['c']]]), 5)).not.toThrow();
  });

  it('allows one level of sub-tasks only', () => {
    expect(() => checkParent({ ...ref('c'), hasChildren: false }, ref('p1'))).not.toThrow();
    expect(() => checkParent({ ...ref('c'), hasChildren: false }, ref('p1', 'p', 'top'))).toThrow(/one level/);
    expect(() => checkParent({ ...ref('c'), hasChildren: true }, ref('p1'))).toThrow(/cannot become a sub-task/);
    expect(() => checkParent({ ...ref('c'), hasChildren: false }, ref('c'))).toThrow(/own parent/);
    expect(() => checkParent({ ...ref('c'), hasChildren: false }, undefined)).toThrow(/same project/);
  });
});
