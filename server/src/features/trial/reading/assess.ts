import type { AuditRow, SessionStatus, TrialReadingFact, TrialSessionReading } from '../../../../../contracts/api.ts';
import type { Config } from '../../../shared/config.ts';
import { plural } from '../../../shared/text.ts';
import type { KeptPoint } from '../deps.ts';
import { median } from '../figures.ts';
import type { RecordFacts } from '../records.ts';
import { redoneAfter, spend, undoneAfter, wentBack } from './after.ts';
import { decide } from './rules.ts';

const ENDED: Partial<Record<SessionStatus, [TrialReadingFact, string]>> = {
  completed: ['finished', 'finished'],
  failed: ['failed', 'failed'],
  interrupted: ['interrupted', 'was interrupted before it finished'],
  cancelled: ['cancelled', 'you cancelled it'],
  limited: ['limited', 'stopped at a step or spending limit'],
};

export function span(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 90) return plural(s, 'second');
  const m = Math.round(s / 60);
  if (m < 90) return plural(m, 'minute');
  const h = Math.round(m / 60);
  return h < 36 ? plural(h, 'hour') : plural(Math.round(h / 24), 'day');
}

const times = (n: number) => (n === 1 ? '' : `, ${n} times`);
const amount = (v: number, usd: boolean) => (usd ? `$${v.toFixed(v < 1 ? 3 : 2)}` : `${Math.round(v).toLocaleString('en')} new tokens`);

export interface ReadingContext { all: RecordFacts[]; audit: AuditRow[]; points: KeptPoint[]; software: Set<string>; config: Config }

// Every finished session's reading, from what the stores recorded; the facts in words, in the order the rules read them.
export function readAll(ctx: ReadingContext): Map<string, TrialSessionReading | null> {
  const { config } = ctx;
  const back = wentBack(ctx.audit, ctx.points);
  const typical = new Map<string, { value: number; count: number }>();
  for (const provider of new Set(ctx.all.map((s) => s.own.provider))) {
    const values = ctx.all.filter((s) => s.own.provider === provider).map(spend).filter((v) => v !== null).map((v) => v.value);
    typical.set(provider, { value: median(values) ?? 0, count: values.length });
  }
  const byStart = [...ctx.all].sort((a, z) => a.fact.createdAt - z.fact.createdAt);
  const out = new Map<string, TrialSessionReading | null>();
  for (const s of ctx.all) {
    const found = new Map<TrialReadingFact, string>();
    const ended = ENDED[s.fact.status];
    if (ended) found.set(ended[0], ended[1]);
    const undone = undoneAfter(s, back.get(s.fact.projectId) ?? [], config.trialUndoMinutes);
    if (undone !== null) found.set('undone', `you went back to a restore point from before it, ${span(undone)} after it ended`);
    const redone = redoneAfter(s, byStart, { windowMinutes: config.trialRedoMinutes, similarity: config.trialRedoSimilarity, minWords: config.trialRedoMinWords });
    if (redone !== null) found.set('redone', `you asked for the same thing again in a new conversation ${span(redone)} later`);
    if (s.fact.failedCommand) found.set('failing-command', 'its last command failed');
    if (s.fact.unchecked && ctx.software.has(s.fact.projectId)) found.set('unchecked', 'code changed and no check ran after');
    if (s.own.workLeft) found.set('work-left', `its final reply says “${s.own.workLeft}”`);
    const soon = s.own.followUps.filter((ms) => ms <= config.trialFollowUpSeconds * 1000);
    if (soon.length) found.set('follow-up', `you wrote again ${span(Math.min(...soon))} after a reply${times(soon.length)}`);
    const denied = s.fact.approvals.filter((a) => a.by === 'person' && !a.allowed && !a.expired).length;
    if (denied) found.set('denied', `you denied ${plural(denied, 'request')} it made`);
    const cost = spend(s);
    const peers = typical.get(s.own.provider);
    if (cost && peers && peers.count >= config.trialMinCount && peers.value > 0 && cost.value > config.trialCostFactor * peers.value) {
      found.set('costly', `it used ${amount(cost.value, cost.usd)}, ${Math.round(cost.value / peers.value)} times the typical ${s.own.provider} chat`);
    }
    const { reading, decidedBy } = decide(new Set(found.keys()), config.trialReadingRules);
    // Useful only stands on a finished session; anything else with no rule behind it has nothing to show.
    if (!decidedBy && !found.has('finished')) { out.set(s.fact.id, null); continue; }
    const order = [...config.trialReadingRules.map((r) => r.fact), 'finished', 'costly'] as TrialReadingFact[];
    const facts = [...found].sort(([a], [z]) => rank(order, a, ended?.[0]) - rank(order, z, ended?.[0])).map(([id, text]) => ({ id, text }));
    out.set(s.fact.id, { reading, decidedBy, facts });
  }
  return out;
}

// How it ended comes first, then the rest as the rules read them.
const rank = (order: TrialReadingFact[], f: TrialReadingFact, ended: TrialReadingFact | undefined) => (f === ended ? -1 : order.indexOf(f) < 0 ? order.length : order.indexOf(f));
