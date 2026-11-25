import { describe, expect, it } from 'vitest';
import { scopeTitle } from '../../server/src/features/board/kit-import.ts';
import { needRefs } from '../../server/src/features/tasks/kit.ts';

describe('kit needs as task refs', () => {
  it('normalizes bare ids, keeps full refs, drops items and file hashes, and dedupes', () => {
    const hash = 'a'.repeat(64);
    expect(needRefs('S-002', ['T-001', 'S-001/T-003', 'T-001:item', `docs/x.md@${hash}`, 'junk', 'T-001'])).toEqual(['S-002/T-001', 'S-001/T-003']);
    expect(needRefs('S-001', [])).toEqual([]);
  });

  it('titles a scope from its folder name', () => {
    expect(scopeTitle('S-001', '.agents/tasks/S-001-price-rounding/T-001-job/CONTRACT.md')).toBe('S-001: Price rounding');
    expect(scopeTitle('S-001', '.agents/tasks/other/CONTRACT.md')).toBe('S-001');
  });
});
