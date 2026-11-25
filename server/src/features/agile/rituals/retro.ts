import type { CardReviewFlag } from '../../../../../contracts/board.ts';
import type { Retro, RetroItem, RetroProposal } from '../../../../../contracts/rituals.ts';
import { resultHash } from '../../schedules/index.ts';
import type { Worked } from '../estimate/velocity.ts';

const HOUR_MS = 3_600_000;
const LESSON_WEIGHT = 0.5;
const REWORK_ROUNDS = 2;

export interface RetroFacts {
  iterationId: string; worked: Worked[]; label: (number: number) => string;
  flags: ReadonlyMap<string, CardReviewFlag[]>;
  stale: { cardId: string; ageMs: number }[]; staleHours: number;
  overrides: string[]; lessons: string[];
  budgetFactor: number; max: number;
}

type Weighted = RetroItem & { weight: number };

// Facts only, largest effect first and cut at max; ties break on the text so the same data always gives the same retro.
export function buildRetro(f: RetroFacts): Retro {
  const name = (w: Worked) => `${f.label(w.rec.card.number)} ${w.rec.card.title}`;
  const byId = new Map(f.worked.map((w) => [w.rec.card.id, w]));
  const items: Weighted[] = [];
  for (const w of f.worked) {
    const id = w.rec.card.id;
    const { rounds, usd } = w.actual;
    if (rounds >= REWORK_ROUNDS) items.push({ kind: 'rework', text: `${name(w)} needed ${rounds} review rounds.`, weight: rounds, evidence: [{ cardId: id, note: `${rounds} rounds` }] });
    const budget = w.rec.card.budgetUsd;
    if (budget !== null && usd > budget) items.push({ kind: 'over-budget', text: `${name(w)} cost $${usd.toFixed(2)} against a budget of $${budget.toFixed(2)}.`, weight: 1 + usd - budget, evidence: [{ cardId: id, note: `$${usd.toFixed(2)} of $${budget.toFixed(2)}` }] });
    const ratio = w.actual.accuracy.usdRatio;
    if (ratio !== null && (ratio > f.budgetFactor || ratio < 1 / f.budgetFactor)) items.push({ kind: 'estimate-miss', text: `${name(w)} cost ${ratio.toFixed(2)} times its estimate.`, weight: Math.abs(ratio - 1), evidence: [{ cardId: id, note: `${ratio.toFixed(2)} times` }] });
    const flags = f.flags.get(id) ?? [];
    for (const flag of flags) items.push({ kind: 'flag', text: `${name(w)} ${flag === 'no-change' ? 'changed no files' : 'ran no check after its last change'}.`, weight: 1, evidence: [{ cardId: id, note: flag }] });
  }
  for (const s of f.stale) {
    const w = byId.get(s.cardId);
    if (w) items.push({ kind: 'stale-review', text: `${name(w)} waited over ${f.staleHours} hours for review.`, weight: s.ageMs / HOUR_MS, evidence: [{ cardId: s.cardId, note: `${Math.round(s.ageMs / HOUR_MS)} hours` }] });
  }
  if (f.overrides.length) items.push({ kind: 'override', text: `The review limit was overridden ${f.overrides.length} time${f.overrides.length === 1 ? '' : 's'}.`, weight: 1 + f.overrides.length, evidence: f.overrides.map((note) => ({ note })) });
  for (const lesson of f.lessons) items.push({ kind: 'lesson', text: `Remembered lesson: ${lesson}`, weight: LESSON_WEIGHT, evidence: [{ note: 'memory' }] });

  const kept = items.sort((a, b) => b.weight - a.weight || a.text.localeCompare(b.text)).slice(0, f.max).map(({ weight: _, ...item }) => item);
  return { iterationId: f.iterationId, items: kept, hash: resultHash(JSON.stringify(kept)) };
}

const TRY: Partial<Record<RetroItem['kind'], string>> = {
  rework: 'Split cards that need more than one review round into smaller ones.',
  'over-budget': 'Set budgets close to the estimate and look at a card when it is half spent.',
  'estimate-miss': 'Estimate again after the first run, when the real size is known.',
  'stale-review': 'Review the oldest waiting card first each morning.',
  flag: 'Give cards a command to run, so work that changed nothing or ran no check shows up before review.',
  override: 'Lower the work in progress instead of overriding the review limit.',
};
const STOP: Partial<Record<RetroItem['kind'], string>> = {
  rework: 'Starting cards without a clear done condition.',
  'over-budget': 'Letting a card run past its budget unchecked.',
  override: 'Starting past the review limit.',
};
const KEEP: Partial<Record<RetroItem['kind'], string>> = {
  'stale-review': 'Reviews were not left waiting too long.',
  override: 'The review limit held.',
  'over-budget': 'Cards stayed inside their budgets.',
};

// Wording a person can adopt, built from the facts alone; a model may rephrase it but never change the facts above it.
export function plainProposal(items: readonly RetroItem[]): RetroProposal {
  const seen = new Set(items.map((i) => i.kind));
  const pick = (table: typeof TRY, present: boolean) => (Object.keys(table) as RetroItem['kind'][]).filter((k) => seen.has(k) === present).map((k) => table[k]!);
  return { keep: pick(KEEP, false), stop: pick(STOP, true), tryNext: pick(TRY, true) };
}
