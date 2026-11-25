import { describe, expect, it } from 'vitest';
import type { AuditRow, SessionEvent, TrialExport, SessionEventBody, SessionRecord, TrialMark, TrialReading, TrialReadingFact, TrialSessionReading } from '../../contracts/api.ts';
import { factOf } from '../../server/src/features/trial/facts.ts';
import { agreementOf } from '../../server/src/features/trial/reading/agreement.ts';
import { overlap, redoneAfter, undoneAfter, wentBack } from '../../server/src/features/trial/reading/after.ts';
import { readAll, span } from '../../server/src/features/trial/reading/assess.ts';
import { ownOf, workLeftIn } from '../../server/src/features/trial/reading/own.ts';
import { decide } from '../../server/src/features/trial/reading/rules.ts';
import type { RecordFacts } from '../../server/src/features/trial/records.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { trialCsv } from '../../web/src/features/trial/exportFile.ts';

const config = loadConfig({});
const T0 = Date.UTC(2026, 10, 10, 9, 0);
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
let n = 0;
function record(bodies: (SessionEventBody & { at: number; turn?: number })[], extra: Partial<SessionRecord> = {}): SessionRecord {
  const events = bodies.map(({ at: s, turn, ...b }, i) => ({ ...b, seq: i + 1, at: at(s), turn: turn ?? 1 }) as SessionEvent);
  return {
    id: `s${++n}`, provider: 'claude', projectId: 'p1', projectName: 'Alpha', root: '/x', title: 'Fix it', status: 'completed', createdAt: at(0), updatedAt: events.at(-1)!.at,
    providerSessionId: 'x', model: 'm', mode: 'default', turn: Math.max(1, ...events.map((e) => e.turn)), droppedEvents: 0, events, ...extra,
  };
}
const simple = (prompt: string, reply: string, end: SessionRecord['status'] = 'completed', startSec = 0, extra: Partial<SessionRecord> = {}) => record([
  { kind: 'prompt', text: prompt, at: startSec },
  { kind: 'result', ok: end === 'completed', subtype: 'success', text: reply, costUsd: 0.1, at: startSec + 60 },
  { kind: 'status', status: end, at: startSec + 61 },
], { status: end, createdAt: at(startSec), ...extra });
const facts = (r: SessionRecord): RecordFacts => ({ fact: factOf(r, [])!, own: ownOf(r, config.trialWorkLeftPhrases, config.trialQuoteChars) });

describe('facts one record tells about itself', () => {
  it('measures how soon the person wrote again after each reply, leaving out slash commands', () => {
    const r = record([
      { kind: 'prompt', text: 'Fix the flaky checkout test please', at: 0 },
      { kind: 'result', ok: true, subtype: 'success', text: 'Done.', at: 100 },
      { kind: 'prompt', text: 'No, the other test', at: 140, turn: 2 },
      { kind: 'result', ok: true, subtype: 'success', text: 'Done now.', at: 300, turn: 2 },
      { kind: 'prompt', text: '/review', at: 310, turn: 3 },
      { kind: 'result', ok: true, subtype: 'success', text: 'Reviewed.', at: 400, turn: 3 },
      { kind: 'status', status: 'completed', at: 401, turn: 3 },
    ]);
    const own = ownOf(r, config.trialWorkLeftPhrases, config.trialQuoteChars);
    expect(own.followUps).toEqual([40_000]);
    expect([...own.words]).toEqual(['fix', 'the', 'flaky', 'checkout', 'test', 'please']);
    expect(own.workLeft).toBeNull();
  });

  it.each([
    ['English, quoted as written', "Changed the client.\nI did not run the tests because npm was missing.", 'I did not run the tests because npm was missing.'],
    ['curly apostrophe', 'All done, but I couldn’t verify the build.', 'All done, but I couldn’t verify the build.'],
    ['Arabic spelling variant', 'انتهيت. لم اتمكن من تشغيل الاختبارات.', 'انتهيت. لم اتمكن من تشغيل الاختبارات.'],
    ['no change made, said plainly', 'The export code looks correct to me. No change made.', 'The export code looks correct to me. No change made.'],
    ['nothing left', 'Finished and the tests pass.', null],
  ])('finds work the final reply leaves: %s', (_, reply, quote) => {
    expect(workLeftIn(reply, config.trialWorkLeftPhrases, 80)).toBe(quote);
    expect(workLeftIn('صلّحت سبعة بقز. تصليحات الواجهة ما جربتها بمتصفح.', config.trialWorkLeftPhrases, 80)).toContain('ما جربتها بمتصفح');
    expect(workLeftIn('كل الفحوصات خضراء والتعديل جاهز.', config.trialWorkLeftPhrases, 80)).toBeNull();
  });

  it('marks scheduled sessions so they are never read as asked again', () => {
    expect(ownOf(simple('Morning brief for the team', 'ok', 'completed', 0, { scheduleId: 'x' }), [], 10).scheduled).toBe(true);
  });
});

const went = (sec: number, pointId: string, projectId = 'p1'): AuditRow => ({ seq: 1, at: at(sec), actor: 'person', area: 'restore', action: 'went back', projectId, detail: `restore point ${pointId.slice(0, 12)}: 2 of 2 files put back (0 removed); undo with abc`, outcome: 'restored', prevHash: '', hash: '' });

describe('facts read across records', () => {
  const s = facts(simple('Rename the order status enum', 'Renamed.', 'completed', 0));
  const points = [{ id: 'aaaaaaaaaaaaaaaa', projectId: 'p1', at: at(-5), kind: 'turn' }, { id: 'bbbbbbbbbbbbbbbb', projectId: 'p1', at: at(500), kind: 'turn' }];
  it.each([
    ['point before it, went back inside the window', [went(661, 'aaaaaaaaaaaaaaaa')], 600_000],
    ['went back after the window', [went(61 + 1441 * 60, 'aaaaaaaaaaaaaaaa')], null],
    ['point taken after it ended', [went(900, 'bbbbbbbbbbbbbbbb')], null],
    ['point pruned', [went(661, 'cccccccccccccccc')], null],
    ['another project', [went(661, 'aaaaaaaaaaaaaaaa', 'p2')], null],
  ])('undone: %s', (_, audit, expected) => {
    expect(undoneAfter(s, wentBack(audit, points).get('p1') ?? [], config.trialUndoMinutes)).toBe(expected);
  });

  const o = { windowMinutes: config.trialRedoMinutes, similarity: config.trialRedoSimilarity, minWords: config.trialRedoMinWords };
  it.each([
    ['same request in a new conversation', simple('Rename the order status enum now', 'ok', 'completed', 3600), 3600_000 - 61_000],
    ['different request', simple('Write the release notes for today', 'ok', 'completed', 3600), null],
    ['outside the window', simple('Rename the order status enum', 'ok', 'completed', 3 * 86_400), null],
    ['another project', simple('Rename the order status enum', 'ok', 'completed', 3600, { projectId: 'p2' }), null],
    ['scheduled run', simple('Rename the order status enum', 'ok', 'completed', 3600, { scheduleId: 'x' }), null],
    ['started before it ended', simple('Rename the order status enum', 'ok', 'completed', 30), null],
  ])('redone: %s', (_, later, expected) => {
    expect(redoneAfter(s, [facts(later)], o)).toBe(expected);
  });

  it('never compares requests too short to say anything', () => {
    const short = facts(simple('go on', 'ok', 'completed', 0));
    expect(redoneAfter(short, [facts(simple('go on', 'ok', 'completed', 600))], o)).toBeNull();
    expect(overlap(new Set(['a', 'b']), new Set(['b', 'c']))).toBeCloseTo(1 / 3);
  });
});

const rules = config.trialReadingRules;
describe('the rule table', () => {
  it.each<[TrialReadingFact[], TrialReading, TrialReadingFact | null]>([
    [['finished', 'undone'], 'wasted', 'undone'],
    [['finished', 'redone'], 'wasted', 'redone'],
    [['failed'], 'wasted', 'failed'],
    [['interrupted'], 'wasted', 'interrupted'],
    [['cancelled'], 'mixed', 'cancelled'],
    [['limited'], 'mixed', 'limited'],
    [['finished', 'failing-command'], 'mixed', 'failing-command'],
    [['finished', 'unchecked'], 'mixed', 'unchecked'],
    [['finished', 'work-left'], 'mixed', 'work-left'],
    [['finished', 'follow-up'], 'mixed', 'follow-up'],
    [['finished', 'denied'], 'mixed', 'denied'],
    [['finished'], 'useful', null],
    [['finished', 'costly'], 'useful', null],
    // Two facts pulling apart: the earlier rule decides.
    [['finished', 'follow-up', 'undone'], 'wasted', 'undone'],
    [['cancelled', 'redone'], 'wasted', 'redone'],
    [['failed', 'denied'], 'wasted', 'failed'],
    [['limited', 'failing-command'], 'mixed', 'limited'],
  ])('%j reads %s', (present, reading, decidedBy) => {
    expect(decide(new Set(present), rules)).toEqual({ reading, decidedBy });
  });

  it('rejects a rule naming a fact or a reading it does not know', () => {
    expect(() => loadConfig({ ACC_TRIAL_READING_RULES: 'slow=wasted' })).toThrow(/fact=reading/);
    expect(() => loadConfig({ ACC_TRIAL_READING_RULES: 'failed=bad' })).toThrow(/fact=reading/);
    expect(loadConfig({ ACC_TRIAL_READING_RULES: 'costly=mixed' }).trialReadingRules).toEqual([{ fact: 'costly', reading: 'mixed' }]);
  });
});

describe('a whole reading', () => {
  it('says how it ended first, then each fact in words, and the rule that decided', () => {
    const r = record([
      { kind: 'prompt', text: 'Fix the flaky checkout test please', at: 0 },
      { kind: 'tool', phase: 'call', toolId: 'a', name: 'Edit', summary: 'src/a.ts', paths: ['src/a.ts'], at: 10 },
      { kind: 'tool', phase: 'result', toolId: 'a', name: 'Edit', summary: '', paths: ['src/a.ts'], at: 11 },
      { kind: 'result', ok: true, subtype: 'success', text: 'Done.', at: 100 },
      { kind: 'prompt', text: 'That broke the other test', at: 140, turn: 2 },
      { kind: 'result', ok: true, subtype: 'success', text: 'Fixed.', at: 200, turn: 2 },
      { kind: 'status', status: 'completed', at: 201, turn: 2 },
    ]);
    const got = readAll({ all: [facts(r)], audit: [], points: [], software: new Set(['p1']), config }).get(r.id)!;
    expect(got).toEqual({ reading: 'mixed', decidedBy: 'unchecked', facts: [
      { id: 'finished', text: 'finished' },
      { id: 'unchecked', text: 'code changed and no check ran after' },
      { id: 'follow-up', text: 'you wrote again 40 seconds after a reply' },
    ] });
  });

  it('notes cost only against enough sessions of the same runtime, and leaves a reading out when nothing supports it', () => {
    const peers = Array.from({ length: config.trialMinCount }, (_, i) => facts(simple(`Task number ${i} for the team`, 'ok', 'completed', i * 10_000)));
    const dear = simple('Big expensive refactor of everything', 'ok', 'completed', 900_000);
    (dear.events[1] as { costUsd: number }).costUsd = 1;
    const map = readAll({ all: [...peers, facts(dear)], audit: [], points: [], software: new Set(), config: loadConfig({ ACC_TRIAL_READING_RULES: 'failed=wasted' }) });
    expect(map.get(dear.id)).toMatchObject({ reading: 'useful', facts: [{ id: 'finished' }, { id: 'costly', text: 'it used $1.00, 10 times the typical claude chat' }] });
    const stopped = simple('Stop this one right away please', 'ok', 'cancelled', 0);
    expect(readAll({ all: [facts(stopped)], audit: [], points: [], software: new Set(), config: loadConfig({ ACC_TRIAL_READING_RULES: 'failed=wasted' }) }).get(stopped.id)).toBeNull();
  });

  it.each([[30_000, '30 seconds'], [600_000, '10 minutes'], [3 * 3_600_000, '3 hours'], [3 * 86_400_000, '3 days']])('says %i ms as %s', (ms, words) => {
    expect(span(ms)).toBe(words);
  });
});

const r = (reading: TrialReading): TrialSessionReading => ({ reading, decidedBy: null, facts: [{ id: 'finished', text: 'finished' }] });
describe('agreement with the person\'s marks', () => {
  const pairs = (list: [TrialReading, TrialMark][]) => list.map(([x, mark]) => ({ reading: r(x), mark }));
  it('is too few below the minimum, whatever the agreement', () => {
    expect(agreementOf(pairs([['useful', 'useful'], ['wasted', 'useful']]), 3, 0.7)).toMatchObject({ marked: 2, agreed: 1, enough: false, poor: false });
  });
  it('counts agreement per reading, mixed against partly', () => {
    const a = agreementOf(pairs([['useful', 'useful'], ['useful', 'wasted'], ['mixed', 'partly'], ['wasted', 'wasted']]), 4, 0.7);
    expect(a).toMatchObject({ marked: 4, agreed: 3, enough: true, poor: false, byReading: { useful: { marked: 2, agreed: 1 }, mixed: { marked: 1, agreed: 1 }, wasted: { marked: 1, agreed: 1 } } });
  });
  it('says so when agreement falls below the poor share', () => {
    expect(agreementOf(pairs([['useful', 'wasted'], ['useful', 'partly'], ['mixed', 'useful'], ['wasted', 'wasted']]), 4, 0.7).poor).toBe(true);
  });
});

describe('the export', () => {
  it('adds one CSV row per reading with its facts and the mark, beside the measure rows', () => {
    const e: TrialExport = {
      generatedAt: at(0), period: '7d', from: at(0), to: at(60), minCount: 10,
      scopes: [{ projectId: null, projectName: 'All projects', sections: [{ id: 'reading', title: 't', question: 'q', gaps: [], measures: [{ id: 'reading-useful', label: 'Probably useful', unit: 'share', now: { value: 1, count: 2, enough: false }, previous: null }] }] }],
      readings: [
        { sessionId: 's1', projectId: 'p1', projectName: 'Alpha', title: 'Fix it, "fast"', status: 'completed', endedAt: at(30), mark: { mark: 'partly', note: null, at: at(40) },
          reading: { reading: 'mixed', decidedBy: 'follow-up', facts: [{ id: 'finished', text: 'finished' }, { id: 'follow-up', text: 'you wrote again 40 seconds after a reply' }] } },
        { sessionId: 's2', projectId: 'p1', projectName: 'Alpha', title: 'Stopped', status: 'cancelled', endedAt: at(50), mark: null, reading: null },
      ],
    };
    const lines = trialCsv(e).trimEnd().split('\r\n');
    expect(lines[0].split(',').slice(-5)).toEqual(['session_id', 'reading', 'decided_by', 'facts', 'mark']);
    expect(lines[1]).toContain('reading,reading-useful,Probably useful,share,1,2,false');
    expect(lines[2]).toBe(`Alpha,p1,${at(0)},${at(60)},reading,,"Fix it, ""fast""",,,,,,,s1,mixed,follow-up,finished; you wrote again 40 seconds after a reply,partly`);
    expect(lines[3].endsWith(',s2,,,,')).toBe(true);
  });
});
