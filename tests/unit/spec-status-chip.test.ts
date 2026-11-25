import { describe, expect, it } from 'vitest';
import { specLook, specStatusDetail } from '../../web/src/features/harness/looks.ts';

const row = (Status: string) => ({ Status });

describe('a spec status chip', () => {
  it('holds the status word and leaves the detail to be shown whole once', () => {
    const long = 'built (S02-AC1, S02-AC2: updates_docs and the rest)';
    expect(specLook(row(long)).label).toBe('built');
    expect(specLook(row(long)).hint).toBe(long);
    expect(specStatusDetail(row(long), null)).toBe(long);
  });

  it('has no detail for a bare word', () => {
    expect(specLook(row('Draft')).label).toBe('Draft');
    expect(specStatusDetail(row('Draft'), null)).toBeNull();
  });
});
