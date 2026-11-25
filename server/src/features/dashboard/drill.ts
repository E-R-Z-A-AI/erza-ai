import type { DashboardDrillResponse, DashboardDrillRow, DrillKind } from '../../../../contracts/api.ts';
import type { SessionDigest } from './digest.ts';
import { workOf } from './outcomes.ts';

export interface DrillQuery { kind: DrillKind; from: number; to: number; status: string | null; provider: string | null; model: string | null }

// The sessions behind one bar: those that ended in the window (kind ended), or that spent tokens in it (kind usage).
export function drill(digests: SessionDigest[], q: DrillQuery, limit: number, name: (id: string, fallback: string) => string, software: Set<string>): DashboardDrillResponse {
  const within = (t: number) => t >= q.from && t < q.to;
  const matched = digests.filter((d) => {
    if (q.status && d.status !== q.status) return false;
    if (q.provider !== null && d.provider !== q.provider) return false;
    if (q.model !== null && (d.model ?? '') !== q.model) return false;
    return q.kind === 'ended' ? d.endedAt !== null && within(d.endedAt) : d.turns.some((t) => t.result && within(t.end));
  }).sort((a, z) => (z.endedAt ?? z.createdAt) - (a.endedAt ?? a.createdAt));
  const rows = matched.slice(0, limit).map((d): DashboardDrillRow => {
    const turns = q.kind === 'usage' ? d.turns.filter((t) => within(t.end)) : d.turns;
    const cost = turns.reduce<number | null>((n, t) => (t.costUsd === null ? n : (n ?? 0) + t.costUsd), null);
    const tokens = turns.reduce<number | null>((n, t) => (t.fresh === null ? n : (n ?? 0) + t.fresh + (t.output ?? 0)), null);
    const cached = turns.reduce<number | null>((n, t) => (t.fresh === null ? n : (n ?? 0) + (t.cached ?? 0)), null);
    return {
      id: d.id, title: d.title, projectId: d.projectId, projectName: name(d.projectId, d.projectName), provider: d.provider, model: d.model, status: d.status,
      endedAt: d.endedAt === null ? null : new Date(d.endedAt).toISOString(), workMs: workOf(d), costUsd: cost, tokens, cached,
      warning: d.commands !== 'pass' ? 'failed-command' : d.unchecked && software.has(d.projectId) ? 'unchecked' : null,
    };
  });
  return { rows, total: matched.length };
}
