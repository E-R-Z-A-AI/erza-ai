import type { ReportCell, RoutingPolicy, RoutingProposal, RoutingReport } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { rankOf } from '../policy/tiers.ts';

const count = (c: ReportCell, rate: number | null) => `${Math.round((rate ?? 0) * c.rows)} of ${c.rows}`;

// Raise when a cell reworks more than the tier above by the margin; lower when the tier below passes first time within the margin over twice the rows. Proposals only: the person applies them.
export function proposalsFrom(report: RoutingReport, policy: RoutingPolicy, config: Pick<Config, 'routingHistoryMin' | 'routingProposalMargin'>): RoutingProposal[] {
  const out: RoutingProposal[] = [];
  const at = (kind: string, size: string | null, tier: string) => report.cells.find((c) => c.kind === kind && c.size === size && c.tier === tier);
  for (const cell of report.cells) {
    if (!cell.size || !cell.tier || cell.rows < config.routingHistoryMin || policy.table[cell.kind][cell.size] !== cell.tier) continue;
    const r = rankOf(policy, cell.tier);
    const up = at(cell.kind, cell.size, policy.tiers[r + 1] ?? '');
    if (up && up.rows >= config.routingHistoryMin && cell.reworkRate !== null && up.reworkRate !== null && cell.reworkRate - up.reworkRate > config.routingProposalMargin) {
      out.push({ id: `raise:${cell.kind}:${cell.size}:${up.tier}`, direction: 'raise', kind: cell.kind, size: cell.size, from: cell.tier, to: up.tier!, text: `Move ${cell.kind}, size ${cell.size} from ${cell.tier} to ${up.tier}: ${count(cell, cell.reworkRate)} reworked against ${count(up, up.reworkRate)}.` });
    }
    const down = r > 0 ? at(cell.kind, cell.size, policy.tiers[r - 1]!) : undefined;
    if (down && down.rows >= config.routingHistoryMin * 2 && rankOf(policy, down.tier) >= rankOf(policy, policy.kinds[cell.kind].floor) && down.firstPassRate !== null && cell.firstPassRate !== null && cell.firstPassRate - down.firstPassRate <= config.routingProposalMargin) {
      out.push({ id: `lower:${cell.kind}:${cell.size}:${down.tier}`, direction: 'lower', kind: cell.kind, size: cell.size, from: cell.tier, to: down.tier!, text: `Move ${cell.kind}, size ${cell.size} from ${cell.tier} to ${down.tier}: it passed first time ${Math.round((down.firstPassRate) * 100)}% of ${down.rows} against ${Math.round(cell.firstPassRate * 100)}%.` });
    }
  }
  return out;
}
