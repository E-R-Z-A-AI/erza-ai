import type { CardAssignee } from '../../../../../contracts/board.ts';
import type { NewProposal } from '../../../../../contracts/board-proposals.ts';

export type FitOutcome = 'approved' | 'changes' | 'blocked';
// Counts only: who, which label, how it went. No card text, comment or file name (red line 12).
export interface FitRow { assigneeKey: string; label: string; approved: number; changes: number; blocked: number }
export const ALL_LABELS = '*';

export const assigneeKey = (a: CardAssignee | null): string | null => (a?.kind === 'persona' ? `persona:${a.personaId}` : a?.kind === 'agent' ? `agent:${a.profileId}` : null);
const assigneeOf = (key: string): CardAssignee | null => {
  const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  return kind === 'persona' && id ? { kind: 'persona', personaId: id } : kind === 'agent' && id ? { kind: 'agent', profileId: id } : null;
};

// The best-rated assignee on the card's labels (or on every card when it has none), once it has enough reviews at a high enough rate.
export function bestFit(rows: FitRow[], labels: string[], minReviews: number, minRate: number): { assignee: CardAssignee; reviews: number; approved: number } | null {
  const wanted = labels.length ? labels : [ALL_LABELS];
  // One card carries several labels, so per assignee the best-known label counts, never their sum.
  const totals = new Map<string, { reviews: number; approved: number }>();
  for (const r of rows.filter((x) => wanted.includes(x.label))) {
    const reviews = r.approved + r.changes + r.blocked;
    if (reviews > (totals.get(r.assigneeKey)?.reviews ?? -1)) totals.set(r.assigneeKey, { reviews, approved: r.approved });
  }
  const best = [...totals.entries()]
    .filter(([, t]) => t.reviews >= minReviews && t.approved / t.reviews >= minRate)
    .sort(([ka, a], [kb, b]) => b.approved / b.reviews - a.approved / a.reviews || b.reviews - a.reviews || ka.localeCompare(kb))[0];
  const assignee = best && assigneeOf(best[0]);
  return assignee ? { assignee, ...best[1] } : null;
}

export function agentProposal(card: { id: string; projectId: string; number: number; version: number; labels: string[] }, fit: NonNullable<ReturnType<typeof bestFit>>): NewProposal<'suggest-agent'> {
  const who = fit.assignee.kind === 'persona' ? fit.assignee.personaId : fit.assignee.kind === 'agent' ? fit.assignee.profileId : 'you';
  return {
    projectId: card.projectId, cardId: card.id, kind: 'suggest-agent',
    payload: { assignee: fit.assignee, why: `${fit.approved} of its ${fit.reviews} reviewed cards${card.labels.length ? ' with these labels' : ''} were approved.`, basedOn: { reviews: fit.reviews, approved: fit.approved } },
    reason: `${who} has done well on cards like card ${card.number}.`, evidence: [{ note: `${fit.approved}/${fit.reviews} approved` }],
    dedupeKey: `suggest-agent:${card.id}:${who}`, basis: { cardVersion: card.version },
  };
}
