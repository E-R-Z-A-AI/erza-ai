import type { CardActual, Velocity } from '../../../../contracts/estimate.ts';

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAY_MS = 86_400_000;

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const dollars = (usd: number): string => `$${usd.toFixed(2)}`;

export function minutesWords(minutes: number | null): string {
  if (minutes === null) return 'not set';
  if (minutes < 1) return 'under a minute';
  if (minutes < MINUTES_PER_HOUR) return `${Math.round(minutes)} min`;
  const hours = minutes / MINUTES_PER_HOUR;
  return hours < HOURS_PER_DAY ? `${hours.toFixed(1)} h` : `${(hours / HOURS_PER_DAY).toFixed(1)} days`;
}

// A run that reported no cost is never shown as $0.
export function spentWords(a: CardActual): string {
  const runs = (n: number) => `${n} run${n === 1 ? '' : 's'}`;
  if (a.unknownRuns > 0 && a.usd === 0) return `unknown (${runs(a.unknownRuns)} reported no cost)`;
  if (a.unknownRuns > 0) return `${dollars(a.usd)} so far, and ${runs(a.unknownRuns)} reported no cost`;
  return a.usd === 0 && a.agentMinutes === 0 ? 'nothing yet' : dollars(a.usd);
}

export function velocityLine(v: Velocity): string {
  const days = Math.max(1, Math.round((Date.parse(v.to) - Date.parse(v.from)) / DAY_MS));
  if (!v.cardsApproved && !v.reviewsDone) return `Nothing approved in the last ${days} days yet.`;
  const cost = `${dollars(v.usdApproved)}${v.unknownRuns ? `, with ${v.unknownRuns} run${v.unknownRuns === 1 ? '' : 's'} that reported no cost` : ''}`;
  const parts = [`Last ${days} days: ${v.cardsApproved} card${v.cardsApproved === 1 ? '' : 's'} you approved (${cost})`, `${v.reviewsDone} review${v.reviewsDone === 1 ? '' : 's'} done`];
  if (v.medianCycleMinutes !== null) parts.push(`typically ${minutesWords(v.medianCycleMinutes)} from start to done`);
  if (v.medianReviewWaitMinutes !== null && v.cardsApproved) parts.push(`${minutesWords(v.medianReviewWaitMinutes)} of that waiting for you`);
  return `${parts.join(', ')}.`;
}
