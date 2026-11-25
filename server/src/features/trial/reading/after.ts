import type { AuditRow } from '../../../../../contracts/api.ts';
import type { KeptPoint } from '../deps.ts';
import type { RecordFacts } from '../records.ts';

const MINUTE = 60_000;
const POINT_ID = /^restore point ([0-9a-f]{6,})/;

export interface WentBack { at: number; pointAt: number }

// Going back to a kept point; one whose point was pruned cannot be placed and is left out.
export function wentBack(audit: AuditRow[], points: KeptPoint[]): Map<string, WentBack[]> {
  const out = new Map<string, WentBack[]>();
  for (const r of audit) {
    if ((r.action !== 'went back' && r.action !== 'went back in part') || !r.projectId) continue;
    const prefix = POINT_ID.exec(r.detail)?.[1];
    const point = prefix && points.find((p) => p.projectId === r.projectId && p.id.startsWith(prefix));
    if (point) out.set(r.projectId, [...(out.get(r.projectId) ?? []), { at: Date.parse(r.at), pointAt: Date.parse(point.at) }]);
  }
  return out;
}

// The folder went back to a state from before the session ended, soon after it ended: its work was undone, at least in part.
export function undoneAfter(s: RecordFacts, back: WentBack[], windowMinutes: number): number | null {
  const { endedAt } = s.fact;
  const hit = back.find((b) => b.pointAt < endedAt && b.at > endedAt && b.at - endedAt <= windowMinutes * MINUTE);
  return hit ? hit.at - endedAt : null;
}

export function overlap(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}

// A new conversation in the same project, started soon after, whose first request reads as the same one.
export function redoneAfter(s: RecordFacts, later: RecordFacts[], o: { windowMinutes: number; similarity: number; minWords: number }): number | null {
  if (s.own.scheduled || s.own.words.size < o.minWords) return null;
  const { endedAt, projectId, id } = s.fact;
  const hit = later.find((x) => x.fact.id !== id && x.fact.projectId === projectId && !x.own.scheduled && x.fact.createdAt > endedAt
    && x.fact.createdAt - endedAt <= o.windowMinutes * MINUTE && x.own.words.size >= o.minWords && overlap(s.own.words, x.own.words) >= o.similarity);
  return hit ? hit.fact.createdAt - endedAt : null;
}

// Cost where the runtime reports it, else new tokens; against the median of the same runtime's sessions.
export const spend = (s: RecordFacts): { value: number; usd: boolean } | null =>
  s.fact.costUsd !== null ? { value: s.fact.costUsd, usd: true } : s.fact.fresh !== null ? { value: s.fact.fresh + (s.fact.output ?? 0), usd: false } : null;
