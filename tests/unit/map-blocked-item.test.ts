import { describe, expect, it } from 'vitest';
import { blockedBy } from '../../server/src/features/workflows/nodes/flow/map/step.ts';

describe('an item workflow that ends having stopped on purpose', () => {
  it('is blocked by the text it left in its "blocked" value, and only by text', () => {
    expect(blockedBy({ blocked: 'a person decides next' })).toBe('a person decides next');
    expect(blockedBy({ blocked: '  ' })).toBeNull();
    expect(blockedBy({ blocked: 3 })).toBeNull();
    expect(blockedBy({ outcome: 'review:c1' })).toBeNull();
    expect(blockedBy(null)).toBeNull();
  });
});
