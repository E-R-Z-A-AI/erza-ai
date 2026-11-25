import type { EstimateProposal } from '../../../../../contracts/estimate.ts';
import type { BoardCard } from '../../../../../contracts/board.ts';
import { median } from '../median.ts';
import type { Worked } from './velocity.ts';

const CENTS = 100;
const TENTHS = 10;
const HIGH_AT = 5;
const MEDIUM_AT = 3;

const profileOf = (a: BoardCard['assignee']) => (a?.kind === 'agent' ? `agent:${a.profileId}` : a?.kind === 'persona' ? `persona:${a.personaId}` : null);
const similar = (a: readonly string[], b: readonly string[]) => (!a.length && !b.length) || a.some((l) => b.includes(l));

// Approved cards of the same assignee profile and a similar label set that ran at least once, with every run's cost known.
export function similarCards(card: Pick<BoardCard, 'id' | 'assignee' | 'labels'>, worked: readonly Worked[]): Worked[] {
  const profile = profileOf(card.assignee);
  return worked.filter((w) => w.rec.card.id !== card.id && w.rec.card.status === 'done' && w.rec.runs.length > 0 && w.actual.unknownRuns === 0 && profileOf(w.rec.card.assignee) === profile && similar(card.labels, w.rec.card.labels));
}

export function proposeFromHistory(card: Pick<BoardCard, 'id' | 'assignee' | 'labels'>, worked: readonly Worked[], min: number): EstimateProposal | null {
  const found = similarCards(card, worked);
  if (found.length < min) return null;
  const mid = (pick: (w: Worked) => number) => median(found.map(pick)) ?? 0;
  if (!(mid((w) => w.actual.usd) > 0)) return null;
  const numbers = found.map((w) => w.rec.card.number).sort((a, b) => a - b);
  return {
    usd: Math.round(mid((w) => w.actual.usd) * CENTS) / CENTS,
    minutes: Math.round(mid((w) => w.actual.agentMinutes) * TENTHS) / TENTHS,
    reviewRounds: Math.max(1, Math.round(mid((w) => w.actual.rounds))),
    by: 'history',
    basis: `Median of ${found.length} approved card${found.length === 1 ? '' : 's'} by the same agent with similar labels: ${numbers.map((n) => `card ${n}`).join(', ')}.`,
    confidence: found.length >= HIGH_AT ? 'high' : found.length >= MEDIUM_AT ? 'medium' : 'low',
  };
}
