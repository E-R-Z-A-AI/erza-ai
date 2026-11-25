import type { DigestSection, IterationReview, Retro, RetroProposal } from './rituals.ts';

const list = (title: string, lines: string[]) => `${title}\n${lines.map((l) => `- ${l}`).join('\n')}`;
const dollars = (n: number) => `$${n.toFixed(2)}`;
const times = (c: number) => `${c} time${c === 1 ? '' : 's'}`;

export function digestText(heading: string, sections: DigestSection[]): string {
  return [...(heading ? [heading] : []), ...sections.map((s) => list(s.title, s.lines.map((l) => l.text)))].join('\n\n');
}

export function reviewText(r: IterationReview, label: (cardId: string) => string): string {
  const runs = (c: number) => `${c} run${c === 1 ? '' : 's'}`;
  const lines = [
    `Committed ${r.committed}, approved ${r.approved}, not finished ${r.carried}.`,
    `Scope changes during the iteration: ${r.added} added, ${r.removed} removed.`,
    `Spent ${dollars(r.usd.spent)}${r.usd.capacity === null ? '' : ` of ${dollars(r.usd.capacity)}`}${r.usd.unknownRuns ? `; ${runs(r.usd.unknownRuns)} did not report a cost` : ''}.`,
    `Reviews: ${r.reviews.done} done of ${r.reviews.capacity} planned${r.reviews.medianWaitMinutes === null ? '' : `, median wait ${Math.round(r.reviews.medianWaitMinutes)} minutes`}; the limit was overridden ${times(r.reviews.overrides)}.`,
    ...(r.estimate.medianAccuracy === null ? [] : [`Estimates: cards cost ${r.estimate.medianAccuracy.toFixed(2)} times their estimate (median).`]),
    ...r.estimate.worst.map((w) => `Furthest from its estimate: ${label(w.cardId)}, ${w.ratio.toFixed(2)} times.`),
    ...r.flagged.map((f) => `${label(f.cardId)}: ${f.flags.map((x) => (x === 'no-change' ? 'changed no files' : 'ran no check after the change')).join(' and ')}.`),
  ];
  return [...(r.goal ? [`Goal: ${r.goal}`] : []), ...lines].join('\n');
}

export function retroText(retro: Retro, proposal: RetroProposal): string {
  return [
    list('What happened', retro.items.length ? retro.items.map((i) => i.text) : ['Nothing stood out.']),
    ...(proposal.keep.length ? [list('Keep', proposal.keep)] : []),
    ...(proposal.stop.length ? [list('Stop', proposal.stop)] : []),
    ...(proposal.tryNext.length ? [list('Try next', proposal.tryNext)] : []),
  ].join('\n\n');
}
