import type { RoundProgress } from '../../../../../contracts/agile-charts.ts';
import type { Iteration, IterationState } from '../../../../../contracts/iterations.ts';
import type { IterationReview } from '../../../../../contracts/rituals.ts';
import { dollars } from '../estimateWords.ts';

export const ROUND_STATE: Record<IterationState, string> = { planned: 'Not started', active: 'Running', ended: 'Ended', closed: 'Finished' };

const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
const DAY_MS = 86_400_000;

export const dateRange = (from: string, to: string): string => DAY.formatRange(new Date(from), new Date(to)).replace(/\s*[–—-]\s*/, ' to ');

export function endsWords(iso: string, now = Date.now()): string {
  const weekday = new Date(iso).toLocaleDateString(undefined, { weekday: 'long' });
  return Date.parse(iso) > now ? `ends ${weekday}` : `ended ${weekday}`;
}

export const roundDates = (r: Pick<Iteration, 'startsAt' | 'endsAt'>, now = Date.now()): string => `${dateRange(r.startsAt, r.endsAt)}, ${endsWords(r.endsAt, now)}`;

export const when = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export function resultLine(r: IterationReview): string {
  const money = r.usd.unknownRuns > 0 && r.usd.spent === 0 ? 'cost unknown' : `${dollars(r.usd.spent)}${r.usd.capacity === null ? '' : ` of a ${dollars(r.usd.capacity)} limit`}`;
  const parts = [`${r.approved} of ${r.committed} approved`, money];
  if (r.carried > 0) parts.push(`${r.carried} carried over`);
  return parts.join(', ');
}

export function progressLine(p: RoundProgress, added: number): string {
  const last = p.days.at(-1);
  if (!last) return 'Starts when you press Start this round.';
  const total = Math.max(p.days.length, Math.round((Date.parse(p.to) - Date.parse(p.from)) / DAY_MS));
  const waiting = last.finished - last.approved;
  const parts = [`${last.approved} of ${last.scope} approved`];
  if (waiting > 0) parts.push(`${waiting} waiting for you`);
  if (added > 0) parts.push(`${added} added since the start`);
  return `${p.today ? `Day ${p.days.length} of ${total}. ` : ''}${parts.join(', ')}.`;
}
