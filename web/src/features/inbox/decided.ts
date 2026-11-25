import type { AuditRow } from '../../../../contracts/api.ts';

export const SPANS = [
  { id: 'today', label: 'Today' }, { id: 'yesterday', label: 'Yesterday' }, { id: 'week', label: 'Last 7 days' }, { id: 'month', label: 'This month' },
] as const;
export type Span = (typeof SPANS)[number]['id'];

// What the person settled, read back from Activity: an answer, an accepted or rejected proposal, a merge or a discard.
const SETTLED = /\b(decided|accepted|rejected|merged|discarded|dismissed|allowed|denied|remembered|kept)\b/;

export function decided(rows: AuditRow[], span: Span, now = new Date()): AuditRow[] {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [from, to] = span === 'today' ? [day, null]
    : span === 'yesterday' ? [new Date(day.getTime() - 86_400_000), day]
    : span === 'week' ? [new Date(day.getTime() - 6 * 86_400_000), null]
    : [new Date(now.getFullYear(), now.getMonth(), 1), null];
  return rows.filter((r) => r.actor === 'person' && SETTLED.test(r.action) && new Date(r.at) >= from && (!to || new Date(r.at) < to))
    .sort((a, b) => b.at.localeCompare(a.at));
}
