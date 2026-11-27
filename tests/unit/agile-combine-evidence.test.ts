import { describe, expect, it } from 'vitest';
import type { EvidenceResponse } from '../../contracts/api.ts';
import { combineEvidence } from '../../server/src/features/agile/combine-evidence.ts';
import { reviewOf } from '../../server/src/features/agile/review.ts';

const ev = (sessionId: string, files: EvidenceResponse['files'], extra: Partial<EvidenceResponse> = {}): EvidenceResponse => ({
  sessionId, repository: true, diffSource: 'git', files, totals: { added: 0, removed: 0 }, commands: [], commandsOmitted: 0, checks: [], harness: null, afterChange: null, approval: null, ...extra,
});
const file = (path: string, state: EvidenceResponse['files'][number]['state']) => ({ path, bytes: 1, state, added: null, removed: null });

describe('combineEvidence', () => {
  it('keeps the build files when the last session is a reviewer that changed nothing', () => {
    const merged = combineEvidence([ev('build', [file('a.ts', 'modified')], { totals: { added: 5, removed: 1 } }), ev('review', [file('a.ts', 'unchanged')])])!;
    expect(merged.files).toEqual([file('a.ts', 'modified')]);
    expect(merged.totals).toEqual({ added: 5, removed: 1 });
    expect(reviewOf('c', 'review', merged, 'x').flags).not.toContain('no-change');
  });

  it('still reads no-change when no session changed anything', () => {
    const merged = combineEvidence([ev('a', [file('a.ts', 'unchanged')]), ev('b', [])])!;
    expect(reviewOf('c', 'b', merged, 'x').flags).toContain('no-change');
  });

  it('takes the last check-after-change that exists and returns null for no evidence', () => {
    const after = { ran: 'yes' as const, source: 'kit' as const, command: 't', exit: 0, passed: true, at: null };
    expect(combineEvidence([ev('a', [], { afterChange: after }), ev('b', [])])!.afterChange).toEqual(after);
    expect(combineEvidence([])).toBeNull();
  });
});
