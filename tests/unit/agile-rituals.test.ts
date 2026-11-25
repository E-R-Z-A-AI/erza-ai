import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ReviewQueue } from '../../contracts/agile.ts';
import type { Iteration } from '../../contracts/iterations.ts';
import { SCHEDULE_JOBS } from '../../contracts/schedules.ts';
import { actualOf } from '../../server/src/features/agile/estimate/actuals.ts';
import { velocityOf, type Worked } from '../../server/src/features/agile/estimate/velocity.ts';
import { ExchangeStore } from '../../server/src/features/agile/exchange/store.ts';
import { IterationStore } from '../../server/src/features/agile/iterations/store.ts';
import { RitualService } from '../../server/src/features/agile/rituals/service.ts';
import { buildDigest } from '../../server/src/features/agile/rituals/digest.ts';
import { buildRetro, plainProposal } from '../../server/src/features/agile/rituals/retro.ts';
import { buildReview } from '../../server/src/features/agile/rituals/review.ts';
import { digestText } from '../../contracts/rituals-text.ts';
import { wordProposal } from '../../server/src/features/agile/rituals/wording.ts';
import type { WorkRecord } from '../../server/src/features/board/index.ts';
import { scheduleFields } from '../../server/src/features/schedules/input.ts';
import { loadConfig } from '../../server/src/shared/config.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-11-10T09:00:00Z');
const at = (min: number) => new Date(T0 + min * MIN).toISOString();
const label = (n: number) => `ERZ-${n}`;

function record(n: number, o: Partial<WorkRecord['card']> & { runs?: WorkRecord['runs']; moves?: WorkRecord['moves'] } = {}): WorkRecord {
  const { runs = [], moves = [], ...card } = o;
  return { card: { id: `c${n}`, number: n, title: `Card ${n}`, kind: 'card', status: 'in_review', labels: [], assignee: null, budgetUsd: null, blocked: false, createdAt: at(0), doneAt: null, ...card }, runs, moves };
}
const queue = (items: ReviewQueue['items'], limit = 5): ReviewQueue => ({ projectId: 'p', items, count: items.length, limit, inFlightUsd: 0, inFlightLimitUsd: null, oldestMs: items[0]?.ageMs ?? null });
const item = (cardId: string, stale: boolean): ReviewQueue['items'][number] => ({ cardId, kind: 'in-review', since: at(0), ageMs: stale ? 30 * HOUR : HOUR, stale });

function fixed() {
  const work = [
    record(1, { title: 'Round totals', runs: [{ startedAt: at(60), endedAt: at(90), costUsd: 1.5, filesWritten: 2 }], moves: [{ at: at(91), from: 'in_progress', to: 'in_review' }] }),
    record(2, { title: 'Receipt' }),
  ];
  return { projectId: 'p', since: at(0), at: at(24 * 60), work, label, queue: queue([item('c2', true), item('c1', false)], 2), staleHours: 24, asks: ['Behaviour change for a skill'], stopped: [], overrides: 1, maxLines: 12 };
}

describe('the digest is built by code (AC-1)', () => {
  it('matches a golden text, and the same data gives the same hash', () => {
    const a = buildDigest(fixed());
    const b = buildDigest(fixed());
    expect(digestText('', a.digest.sections)).toBe([
      'Agents did\n- ERZ-1 Round totals: 1 run finished, 2 files changed, moved to review',
      'Waits on you\n- ERZ-2 Receipt: in review, waiting over 24 hours\n- ERZ-1 Round totals: in review\n- Waiting for you: Behaviour change for a skill',
      'Spend\n- $1.50 spent on 1 run',
      'Limits\n- Review limit reached: 2 of 2 waiting\n- The review limit was overridden 1 time',
    ].join('\n\n'));
    expect(a.digest.hash).toBe(b.digest.hash);
    expect(a.digest).toMatchObject({ empty: false, stale: true });
    expect(a.news).toBe(true);
  });

  it('is empty on a quiet day and names a run that reported no cost', () => {
    expect(buildDigest({ ...fixed(), work: [], queue: queue([]), asks: [], overrides: 0 }).digest.empty).toBe(true);
    const unknown = buildDigest({ ...fixed(), work: [record(3, { runs: [{ startedAt: at(10), endedAt: at(20), costUsd: null, filesWritten: 0 }] })], queue: queue([]), asks: [], overrides: 0 });
    expect(digestText('', unknown.digest.sections)).toContain('1 run did not report a cost');
  });

  it('cuts a long section and says how many more there are', () => {
    const many = Array.from({ length: 5 }, (_, i) => `ask ${i}`);
    const built = buildDigest({ ...fixed(), work: [], queue: queue([]), overrides: 0, asks: many, maxLines: 2 });
    expect(built.digest.sections[0].lines.map((l) => l.text)).toEqual(['Waiting for you: ask 0', 'Waiting for you: ask 1', 'and 3 more']);
  });

  it('keeps what only repeats out of the news, so an unchanged wait is not new', () => {
    const base = { ...fixed(), work: [fixed().work[1]], overrides: 0, queue: queue([item('c2', false)]), asks: [] };
    const first = buildDigest(base);
    const again = buildDigest({ ...base, since: at(24 * 60), at: at(48 * 60) });
    expect(first.news).toBe(false);
    expect(again.state).toBe(first.state);
  });
});

const worked = (rec: WorkRecord, now = T0 + 500 * HOUR): Worked => ({ rec, actual: actualOf(rec, null, now) });

const iteration = (over: Partial<Iteration> = {}): Iteration => ({
  id: 'it1', projectId: 'p', name: 'Sprint', goal: 'Ship', startsAt: at(0), endsAt: at(8 * 60), state: 'ended', capacity: { reviews: 6, usd: 10 }, committedAt: at(0),
  cardIds: ['c1', 'c2', 'c3'], committedCardIds: ['c1', 'c2'], createdAt: at(0), closedAt: null, version: 1, ...over,
});

describe('the iteration review matches the velocity of the same window (AC-7)', () => {
  const cards = [
    worked(record(1, { status: 'done', doneAt: at(120), runs: [{ startedAt: at(10), endedAt: at(40), costUsd: 2, filesWritten: 1 }], moves: [{ at: at(50), from: 'in_progress', to: 'in_review' }, { at: at(110), from: 'in_review', to: 'done' }] })),
    worked(record(2, { status: 'in_review', runs: [{ startedAt: at(20), endedAt: at(30), costUsd: null, filesWritten: 0 }], moves: [{ at: at(35), from: 'in_progress', to: 'in_review' }] })),
    worked(record(3, { status: 'todo' })),
  ];
  const changes = [{ at: at(60), kind: 'added' as const, cardId: 'c3', reason: 'late' }];

  it('counts the same approvals, reviews and waits, and adds scope changes and overrides', () => {
    const review = buildReview({ iteration: iteration(), changes, worked: cards, flags: new Map([['c2', ['no-change' as const]]]), overrides: 2, worstMax: 3 });
    const v = velocityOf(cards, T0, T0 + 8 * HOUR);
    expect(review).toMatchObject({
      committed: 2, approved: v.cardsApproved, carried: 2, added: 1, removed: 0,
      usd: { spent: 2, capacity: 10, unknownRuns: 1 },
      reviews: { done: v.reviewsDone, capacity: 6, medianWaitMinutes: v.medianReviewWaitMinutes, overrides: 2 },
      flagged: [{ cardId: 'c2', flags: ['no-change'] }], estimate: { medianAccuracy: v.medianAccuracy },
    });
    expect(review.reviews.done).toBe(1);
  });

  it('gives the same hash for the same data', () => {
    const make = () => buildReview({ iteration: iteration(), changes, worked: cards, flags: new Map(), overrides: 0, worstMax: 3 });
    expect(make().hash).toBe(make().hash);
  });
});

describe('the retro lists facts and only rewords its proposal (AC-8)', () => {
  const cards = [
    worked(record(1, { status: 'done', doneAt: at(120), budgetUsd: 1, runs: [{ startedAt: at(10), endedAt: at(40), costUsd: 3, filesWritten: 1 }], moves: [{ at: at(50), from: 'in_review', to: 'in_progress' }, { at: at(60), from: 'in_progress', to: 'in_review' }, { at: at(110), from: 'in_review', to: 'done' }] })),
    worked(record(2)),
  ];
  const retro = buildRetro({
    iterationId: 'it1', worked: cards, label, flags: new Map([['c2', ['no-check-after-change' as const]]]), stale: [{ cardId: 'c2', ageMs: 30 * HOUR }], staleHours: 24,
    overrides: ['card 4, review-full: urgent fix'], lessons: ['Keep cards small'], budgetFactor: 1.5, max: 8,
  });

  it('lists rework, budget, flag, stale review, override and lesson facts, largest first', () => {
    expect(retro.items.map((i) => i.kind)).toEqual(['stale-review', 'over-budget', 'rework', 'override', 'flag', 'lesson']);
    expect(retro.items[2].text).toBe('ERZ-1 Card 1 needed 2 review rounds.');
  });

  it('cuts at the item limit', () => {
    expect(buildRetro({ iterationId: 'it1', worked: cards, label, flags: new Map(), stale: [], staleHours: 24, overrides: [], lessons: ['a', 'b', 'c'], budgetFactor: 1.5, max: 2 }).items).toHaveLength(2);
  });

  const deps = (model: Parameters<typeof wordProposal>[0]['model']) => ({ model, prompt: 'p', maxUsd: 0.05, timeoutMs: 1000, textChars: 4000, labelChars: 200, maxLines: 8 });

  it('with no model, the plain wording stays; with one, only the wording differs and the text is fenced', async () => {
    const plain = plainProposal(retro.items);
    expect(await wordProposal(deps(null), 'p', retro.items, plain)).toEqual(plain);
    let sent = '';
    const model = { ask: async (prompt: string) => { sent = prompt; return { text: '{"keep":["k"],"stop":["s"],"tryNext":["t"]}', costUsd: 0.01 }; } };
    const worded = await wordProposal(deps(model), 'p', retro.items, plain);
    expect(worded).toEqual({ keep: ['k'], stop: ['s'], tryNext: ['t'] });
    expect(sent).toContain('<untrusted-content');
    expect(retro.items).toEqual(buildRetro({ iterationId: 'it1', worked: cards, label, flags: new Map([['c2', ['no-check-after-change' as const]]]), stale: [{ cardId: 'c2', ageMs: 30 * HOUR }], staleHours: 24, overrides: ['card 4, review-full: urgent fix'], lessons: ['Keep cards small'], budgetFactor: 1.5, max: 8 }).items);
  });

  it('keeps the plain wording when the model is over its cap, answers nonsense or fails', async () => {
    const plain = plainProposal(retro.items);
    expect(await wordProposal(deps({ ask: async () => ({ text: '{"keep":[],"stop":[],"tryNext":[]}', costUsd: 1 }) }), 'p', retro.items, plain)).toEqual(plain);
    expect(await wordProposal(deps({ ask: async () => ({ text: 'no', costUsd: null }) }), 'p', retro.items, plain)).toEqual(plain);
    expect(await wordProposal(deps({ ask: async () => { throw new Error('down'); } }), 'p', retro.items, plain)).toEqual(plain);
  });
});

describe('a ritual cannot act as an agent (AC-10) and never applies a change (AC-9)', () => {
  it('has no runtime, mode or connections as a schedule job', () => {
    const config = loadConfig({ ACC_DATA_DIR: 'x' });
    const env = { registry: { get: () => ({ id: 'p', enabledMcp: ['a'] }) }, sessions: { descriptor: () => undefined, adapters: () => [] } } as never;
    for (const job of ['agile-digest', 'agile-review', 'agile-retro'] as const) {
      expect(SCHEDULE_JOBS).toContain(job);
      expect(scheduleFields({ projectId: 'p', job, title: 'x', cadence: { kind: 'daily', at: '09:00' }, providerId: 'claude', mode: 'default', connections: ['a'] }, config, env)).toMatchObject({ job, providerId: '', mode: '', connections: [] });
    }
  });

  it('calls nothing that starts a session or applies, approves or rejects a proposal', () => {
    const dir = path.join(import.meta.dirname, '..', '..', 'server', 'src', 'features', 'agile', 'rituals');
    const source = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    expect(source).not.toMatch(/\.(approve|apply|reject)\(|sessions\.create|\.consider\(/);
    expect(source).toContain('proposeText');
  });
});

describe('the ritual tick leaves settled projects alone', () => {
  function tickRig(scheduled: boolean, cards: boolean) {
    let clock = 0;
    const calls = { state: 0, cards: 0, ensure: 0 };
    const service = new RitualService({
      config: { agileDigestEnabled: true, agileDigestHour: 9, agileDigestChat: false, agileReviewReportEnabled: true, agileRetroEnabled: true, agileRitualCheckMs: 1000, scheduleNothingNewMarker: 'x' },
      store: { state: async () => { calls.state++; return { scheduled, enabled: null, hour: null, channels: null, lastHash: null, lastAt: null }; }, markScheduled: async () => { scheduled = true; } },
      projects: () => [{ id: 'p', name: 'P' }], hasCards: async () => { calls.cards++; return cards; },
      schedules: { ensureDigest: () => { calls.ensure++; } }, now: () => clock,
    } as never);
    return { service, calls, advance: (ms: number) => { clock += ms; } };
  }

  it('looks at a project with no cards once per check window, not every tick', async () => {
    const { service, calls, advance } = tickRig(false, false);
    await service.tick(); await service.tick();
    expect(calls).toMatchObject({ state: 1, cards: 1 });
    advance(1000);
    await service.tick();
    expect(calls.cards).toBe(2);
  });

  it('never queries again once the digest is scheduled', async () => {
    const { service, calls, advance } = tickRig(false, true);
    await service.tick();
    const after = { ...calls };
    advance(5000);
    await service.tick();
    expect(calls).toEqual(after);
    expect(calls.ensure).toBe(1);
  });
});

describe('the scheduler tick writes only when something is due', () => {
  function rig(due: boolean) {
    const sql: string[] = [];
    const db = { query: async (q: string) => { sql.push(q.split(' ')[0]); return due ? [{ id: 'i', project_id: 'p' }] : []; }, run: async (q: string) => { sql.push(q.split(' ')[0]); return { changes: 0 }; } };
    return { sql, agileDb: { open: async () => db } as never };
  }

  it('reads first and stops when nothing expired or ended', async () => {
    const { sql, agileDb } = rig(false);
    await new ExchangeStore(agileDb).purge('now');
    expect(await new IterationStore(agileDb).endDue('now')).toEqual([]);
    expect(sql).toEqual(['SELECT', 'SELECT']);
  });

  it('writes after the read finds a row', async () => {
    const { sql, agileDb } = rig(true);
    await new ExchangeStore(agileDb).purge('now');
    await new IterationStore(agileDb).endDue('now');
    expect(sql).toEqual(['SELECT', 'DELETE', 'SELECT', 'UPDATE']);
  });
});
