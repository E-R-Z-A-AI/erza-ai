import { describe, expect, it } from 'vitest';
import type { DoneGateInput } from '../../contracts/agile.ts';
import type { BoardReview, Criterion } from '../../contracts/board.ts';
import { doneGate } from '../../server/src/features/agile/done-gate.ts';

const crit = (state: Criterion['state'], extra: Partial<Criterion> = {}): Criterion => ({ id: `c-${Math.random()}`, text: 'It works', state, setBy: 'person', ...extra });
const review = (extra: Partial<BoardReview> = {}): BoardReview => ({ cardId: 'k', sessionId: 's', builtAt: 'x', verdict: 'pass', flags: [], afterChange: null, ...extra });
const input = (extra: Partial<DoneGateInput> = {}): DoneGateInput => ({
  criteria: [crit('met')], waivers: [], review: review(), checker: { result: 'met', reason: 'ok', costUsd: 0 },
  config: { requireChecker: false }, card: { kind: 'card', nonCode: false, hasDoneWhen: true }, guardStops: [], ...extra,
});

describe('doneGate', () => {
  it('is ready when criteria are met, evidence passes and the checker says met (AC-1)', () => {
    expect(doneGate(input())).toMatchObject({ state: 'ready', reasons: [], notice: null });
  });

  it('is blocked by a criterion that is not met and not waived (AC-1)', () => {
    const r = doneGate(input({ criteria: [crit('met'), crit('unmet')] }));
    expect(r.state).toBe('blocked');
    expect(r.reasons[0]).toMatchObject({ source: 'criteria', code: 'unmet', overridable: false });
  });

  it('needs attention when the checker could not decide, and never reads that as met (AC-1, AC-2)', () => {
    for (const checker of [{ result: 'unchecked' as const, reason: 'timeout', costUsd: null }, null]) {
      const r = doneGate(input({ checker }));
      expect(r.state).toBe('needs-attention');
      expect(r.reasons.some((x) => x.source === 'checker' && x.overridable)).toBe(true);
    }
    expect(doneGate(input({ checker: { result: 'unmet', reason: 'no', costUsd: null } })).state).toBe('needs-attention');
  });

  it('needs attention when the evidence failed (AC-1)', () => {
    expect(doneGate(input({ review: review({ verdict: 'block' }) })).state).toBe('needs-attention');
  });

  it('blocks on a guard stop with nothing to override (AC-1)', () => {
    const r = doneGate(input({ guardStops: ['A security rule refused Write.'] }));
    expect(r.state).toBe('blocked');
    expect(r.reasons.find((x) => x.source === 'guard')).toMatchObject({ overridable: false });
  });

  it('can be ready with no machine check and says so; a required checker turns that into attention (AC-3)', () => {
    const bare = input({ checker: null, card: { kind: 'card', nonCode: false, hasDoneWhen: false } });
    expect(doneGate(bare)).toMatchObject({ state: 'ready', notice: 'no machine check' });
    const required = doneGate({ ...bare, config: { requireChecker: true } });
    expect(required.state).toBe('needs-attention');
    expect(required.reasons).toEqual([expect.objectContaining({ source: 'checker', code: 'missing' })]);
  });

  it('proves a command criterion only from a passing run after the last change (AC-7)', () => {
    const c = crit('met', { command: 'npm test' });
    const base = { criteria: [c], checker: null, card: { kind: 'card' as const, nonCode: false, hasDoneWhen: false } };
    const ran = (passed: boolean | null, command = 'npm test') => review({ afterChange: { ran: 'yes', source: 'session', command, exit: null, passed, at: 'x' } });
    expect(doneGate(input({ ...base, review: ran(true) })).state).toBe('ready');
    expect(doneGate(input({ ...base, review: ran(true) })).notice).toBeNull();
    for (const r of [ran(false), ran(null), ran(true, 'npm run lint'), review({ afterChange: { ran: 'no', source: null, command: null, exit: null, passed: null, at: null } }), review(), null]) {
      expect(doneGate(input({ ...base, review: r })).reasons.some((x) => x.code === 'command-unproved'), JSON.stringify(r)).toBe(true);
    }
  });

  it('ignores a waived criterion without needing it met (AC-8)', () => {
    const c = crit('unmet');
    expect(doneGate(input({ criteria: [c], waivers: [{ criterionId: c.id, reason: 'out of scope' }] })).state).toBe('ready');
  });

  it('flags a code card that changed nothing but not a card marked as not code (AC-9)', () => {
    const r = review({ flags: ['no-change'] });
    expect(doneGate(input({ review: r })).reasons.map((x) => x.code)).toContain('no-change');
    expect(doneGate(input({ review: r, card: { kind: 'card', nonCode: true, hasDoneWhen: true } })).state).toBe('ready');
  });
});

describe('gate wording', () => {
  it('does not double the full stop when the checker reason already ends with one', () => {
    const r = doneGate(input({ checker: { result: 'unchecked', reason: 'no session has worked on this card yet.', costUsd: null } }));
    expect(r.reasons[0].text).toBe('The check could not confirm it: no session has worked on this card yet.');
  });
});
