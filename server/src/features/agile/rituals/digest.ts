import type { ReviewQueue } from '../../../../../contracts/agile.ts';
import type { Digest, DigestLine, DigestSection } from '../../../../../contracts/rituals.ts';
import type { WorkRecord } from '../../board/index.ts';
import { resultHash } from '../../schedules/index.ts';
import { digestText } from '../../../../../contracts/rituals-text.ts';

export interface DigestFacts {
  projectId: string; since: string; at: string;
  work: WorkRecord[]; label: (number: number) => string;
  queue: ReviewQueue; staleHours: number;
  asks: string[]; stopped: { cardId: string; text: string }[]; overrides: number;
  maxLines: number;
}
// news: something happened since the last post; state: a hash of what still waits, which only a change in it makes worth repeating.
export interface BuiltDigest { digest: Digest; news: boolean; state: string }

const line = (text: string, tone: DigestLine['tone'] = 'neutral', ids: Pick<DigestLine, 'cardId' | 'sessionId'> = {}): DigestLine => ({ text, tone, ...ids });
const within = (iso: string | null, from: number, to: number) => { const t = iso ? Date.parse(iso) : NaN; return t > from && t <= to; };
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function buildDigest(f: DigestFacts): BuiltDigest {
  const from = Date.parse(f.since);
  const to = Date.parse(f.at);
  const name = (r: WorkRecord) => `${f.label(r.card.number)} ${r.card.title}`;
  const byId = new Map(f.work.map((r) => [r.card.id, r]));

  const did = f.work.flatMap((r) => {
    const runs = r.runs.filter((x) => within(x.endedAt, from, to));
    const review = r.moves.some((m) => m.to === 'in_review' && within(m.at, from, to));
    if (!runs.length && !review) return [];
    const files = runs.reduce((n, x) => n + x.filesWritten, 0);
    const parts = [...(runs.length ? [`${plural(runs.length, 'run')} finished`] : []), ...(files ? [`${plural(files, 'file')} changed`] : []), ...(review ? ['moved to review'] : [])];
    return [line(`${name(r)}: ${parts.join(', ')}`, 'neutral', { cardId: r.card.id })];
  });

  const waits = [
    ...f.queue.items.map((i) => {
      const r = byId.get(i.cardId);
      const what = i.kind === 'in-review' ? 'in review' : 'a step waits for your approval';
      return line(`${r ? name(r) : i.cardId}: ${what}${i.stale ? `, waiting over ${plural(f.staleHours, 'hour')}` : ''}`, i.stale ? 'warn' : 'neutral', { cardId: i.cardId });
    }),
    ...f.asks.map((a) => line(`Waiting for you: ${a}`, 'warn')),
  ];

  const blocked = [
    ...f.work.filter((r) => r.card.status === 'blocked' || (r.card.blocked && r.card.status !== 'done' && r.card.status !== 'backlog')).map((r) => line(`${name(r)}: ${r.card.status === 'blocked' ? 'blocked' : 'waits for another card'}`, 'warn', { cardId: r.card.id })),
    ...f.stopped.flatMap((s) => { const r = byId.get(s.cardId); return r ? [line(`${name(r)}: stopped by a security rule`, 'bad', { cardId: r.card.id })] : []; }),
  ];

  const started = f.work.flatMap((r) => r.runs.filter((x) => within(x.startedAt, from, to)));
  const usd = started.reduce((n, x) => n + (x.costUsd ?? 0), 0);
  const unknown = started.filter((x) => x.costUsd === null).length;
  const spend = [
    ...(started.length ? [line(`$${usd.toFixed(2)} spent on ${plural(started.length, 'run')}`)] : []),
    ...(unknown ? [line(`${plural(unknown, 'run')} did not report a cost, so the total may be higher`, 'warn')] : []),
  ];

  const reached = f.queue.limit > 0 && f.queue.count >= f.queue.limit ? [line(`Review limit reached: ${f.queue.count} of ${f.queue.limit} waiting`, 'warn')] : [];
  const overridden = f.overrides ? [line(`The review limit was overridden ${plural(f.overrides, 'time')}`, 'warn')] : [];

  const cap = (title: DigestSection['title'], lines: DigestLine[]): DigestSection => ({ title, lines: lines.length > f.maxLines ? [...lines.slice(0, f.maxLines), line(`and ${lines.length - f.maxLines} more`)] : lines });
  const shown = [cap('Agents did', did), cap('Waits on you', waits), cap('Blocked', blocked), cap('Spend', spend), cap('Limits', [...reached, ...overridden])].filter((s) => s.lines.length);
  const state = resultHash(digestText('', [cap('Waits on you', waits), cap('Blocked', blocked), cap('Limits', reached)].filter((s) => s.lines.length)));
  return {
    digest: { projectId: f.projectId, since: f.since, at: f.at, sections: shown, hash: resultHash(digestText('', shown)), empty: !shown.length, stale: f.queue.items.some((i) => i.stale) },
    news: did.length + spend.length + overridden.length > 0, state,
  };
}
