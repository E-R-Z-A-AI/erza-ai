import { describe, expect, it } from 'vitest';
import { attention } from '../../server/src/features/overview/overview.ts';
import type { HarnessReport } from '../../server/src/features/harness/workflow.ts';

const report = (tasks: { id: string; state: string; status: string }[]) => ({
  doctor: { errors: [] }, handoff: [], verification: null,
  tasks: tasks.map((t) => ({ id: t.id, title: t.id, state: t.state, evidence: { status: t.status } })),
}) as unknown as HarnessReport;

describe('attention for task evidence, as the kit judges it', () => {
  it('leaves a done task alone when later work made its evidence stale or unknown', () => {
    expect(attention(report([{ id: 'S-1/T-1', state: 'done', status: 'stale' }, { id: 'S-1/T-2', state: 'done', status: 'unknown' }])).filter((a) => a.area === 'evidence')).toEqual([]);
  });

  it('still flags a done task with no proof or a failed one, and a task in review with stale proof', () => {
    const items = attention(report([
      { id: 'S-1/T-1', state: 'done', status: 'none' },
      { id: 'S-1/T-2', state: 'done', status: 'failed' },
      { id: 'S-1/T-3', state: 'review', status: 'stale' },
    ])).filter((a) => a.area === 'evidence');
    expect(items.map((a) => [a.ref, a.severity])).toEqual([['S-1/T-1', 'error'], ['S-1/T-2', 'error'], ['S-1/T-3', 'error']]);
  });
});
