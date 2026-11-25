import { describe, expect, it } from 'vitest';
import { ApprovalStore } from '../../server/src/features/evidence/index.ts';
import { Store } from '../../server/src/shared/store.ts';
import { tempDir } from '../support/fixture.ts';

describe('ApprovalStore.prune', () => {
  it('removes only the marks of sessions that no longer exist', () => {
    const approvals = new ApprovalStore(new Store(tempDir('approvals')));
    const now = new Date('2026-11-16T10:00:00Z');
    approvals.set('kept', true, now);
    approvals.set('gone', true, now);
    expect(approvals.prune((id) => id === 'kept')).toBe(1);
    expect(approvals.get('kept')).toBe(now.toISOString());
    expect(approvals.get('gone')).toBeNull();
    expect(approvals.prune(() => true)).toBe(0);
  });
});
