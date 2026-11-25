import type { DashboardCarrier } from '../../../../contracts/api.ts';
import { inRange, type Buckets } from './buckets.ts';
import type { SessionDigest } from './digest.ts';

type Who = (d: SessionDigest) => Pick<DashboardCarrier, 'id' | 'label' | 'provider' | 'model'>;

// Ranked by sessions with a turn in the range; work, tokens and cost count those turns only.
function carriers(digests: SessionDigest[], b: Buckets, top: number, pick: Who): DashboardCarrier[] {
  const rows = new Map<string, DashboardCarrier>();
  for (const d of digests) {
    const turns = d.turns.filter((t) => inRange(b, t.end));
    if (!turns.length) continue;
    const who = pick(d);
    const row = rows.get(who.id) ?? { ...who, sessions: 0, workMs: 0, costUsd: null, tokens: null, cached: null };
    row.sessions++;
    for (const t of turns) {
      row.workMs += t.workMs;
      if (t.costUsd !== null) row.costUsd = (row.costUsd ?? 0) + t.costUsd;
      if (t.fresh !== null) { row.tokens = (row.tokens ?? 0) + t.fresh + (t.output ?? 0); row.cached = (row.cached ?? 0) + (t.cached ?? 0); }
    }
    rows.set(who.id, row);
  }
  return [...rows.values()].sort((a, z) => z.sessions - a.sessions || z.workMs - a.workMs).slice(0, top);
}

export const projectCarriers = (digests: SessionDigest[], b: Buckets, top: number, name: (id: string, fallback: string) => string): DashboardCarrier[] =>
  carriers(digests, b, top, (d) => ({ id: d.projectId, label: name(d.projectId, d.projectName), provider: null, model: null }));

export const agentCarriers = (digests: SessionDigest[], b: Buckets, top: number): DashboardCarrier[] =>
  carriers(digests, b, top, (d) => ({ id: `${d.provider}\u0000${d.model ?? ''}`, label: d.model ?? d.provider, provider: d.provider, model: d.model }));
