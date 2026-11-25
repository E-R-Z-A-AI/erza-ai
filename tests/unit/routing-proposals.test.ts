import { describe, expect, it } from 'vitest';
import type { ReportCell, RoutingReport } from '../../contracts/api.ts';
import { proposalsFrom } from '../../server/src/features/routing/outcomes/proposals.ts';
import { RoutingProposals } from '../../server/src/features/routing/index.ts';
import { harness } from '../support/routing.ts';

const cell = (tier: string, rows: number, reworkRate: number, firstPassRate = 1 - reworkRate, kind: ReportCell['kind'] = 'change'): ReportCell => ({ kind, size: 'L', tier, rows, enough: true, reworkRate, firstPassRate, failureRate: 0 });
const report = (cells: ReportCell[]): RoutingReport => ({ cells } as RoutingReport);

describe('raise and lower proposals', () => {
  const h = harness(undefined, { ACC_ROUTING_HISTORY_MIN: '20', ACC_ROUTING_PROPOSAL_MARGIN: '0.1' });
  const policy = h.policy.effective();

  it('raises a cell that reworks more than the next tier by the margin, with both counts', () => {
    const [p] = proposalsFrom(report([cell('strong', 22, 9 / 22), cell('frontier', 20, 3 / 20)]), policy, h.config);
    expect(p).toMatchObject({ direction: 'raise', kind: 'change', size: 'L', from: 'strong', to: 'frontier' });
    expect(p!.text).toContain('9 of 22 reworked against 3 of 20');
  });

  it('proposes nothing under the history minimum or inside the margin', () => {
    expect(proposalsFrom(report([cell('strong', 10, 0.5), cell('frontier', 20, 0.1)]), policy, h.config)).toEqual([]);
    expect(proposalsFrom(report([cell('strong', 22, 0.25), cell('frontier', 20, 0.2)]), policy, h.config)).toEqual([]);
  });

  it('lowers only over twice the rows, within the margin, and never below the floor', () => {
    const base = cell('strong', 40, 0.1, 0.9);
    expect(proposalsFrom(report([base, cell('standard', 40, 0.12, 0.88)]), policy, h.config)[0]).toMatchObject({ direction: 'lower', to: 'standard' });
    expect(proposalsFrom(report([base, cell('standard', 30, 0.12, 0.88)]), policy, h.config)).toEqual([]);
    expect(proposalsFrom(report([cell('standard', 40, 0.1, 0.9), cell('light', 60, 0.1, 0.9)]), policy, h.config)).toEqual([]);
  });

  it('notes the Inbox once, and applies only on the person click', async () => {
    const notes: string[] = [];
    const service = new RoutingProposals(h.deps, h.log, (n) => notes.push(n.message));
    service.current = () => [{ id: 'raise:change:L:frontier', direction: 'raise', kind: 'change', size: 'L', from: 'strong', to: 'frontier', text: 'Move change, size L from strong to frontier: 9 of 22 reworked against 3 of 20.' }];
    service.check(1_000_000);
    service.check(9_000_000);
    expect(notes).toHaveLength(1);
    expect(h.policy.effective().table.change.L).toBe('strong');
    await service.apply('raise:change:L:frontier');
    expect(h.policy.effective().table.change.L).toBe('frontier');
  });
});
