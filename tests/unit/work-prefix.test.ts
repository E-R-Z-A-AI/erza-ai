import { describe, expect, it } from 'vitest';
import { prefixOf } from '../../web/src/features/work/prefix.ts';

describe('work numbers', () => {
  it("carry up to four letters of the project's name, and WORK when it has none", () => {
    expect(prefixOf('NOVA')).toBe('NOVA');
    expect(prefixOf('events-project')).toBe('EVEN');
    expect(prefixOf('a1')).toBe('A1');
    expect(prefixOf('مشروع')).toBe('WORK');
  });
});
