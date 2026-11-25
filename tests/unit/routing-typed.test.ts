import { describe, expect, it } from 'vitest';
import type { DecisionAnswer, DecisionService } from '../../server/src/features/models/index.ts';
import { FULL, harness, request } from '../support/routing.ts';

const answer = (over: Record<string, DecisionAnswer>): DecisionService => ({
  id: 'stub',
  ask: async () => ({
    kind: { type: 'choice', choice: 'unknown', probabilities: { unknown: 0.1 } }, changes: { type: 'noul', noul: 0 }, critical: { type: 'noul', noul: 0 },
    difficulty: { type: 'score', score: 0, probabilities: { 0: 0.5 } }, ambiguous: { type: 'noul', noul: 0 }, ...over,
  }),
});
const kind = (choice: string, p: number): DecisionAnswer => ({ type: 'choice', choice, probabilities: { [choice]: p } });
const noul = (v: number): DecisionAnswer => ({ type: 'noul', noul: v });
const level = (score: number, p: number): DecisionAnswer => ({ type: 'score', score, probabilities: { [score]: p } });

const on = (service: DecisionService | null, env: Record<string, string> = {}) => harness(FULL, { ACC_ROUTING_DECISIONS: '1', ...env }, { decisions: () => service });
const ask = (h: ReturnType<typeof harness>, over = {}) => h.router.decide(request('please look at the thing', { kind: 'change', estimate: { usd: 1, minutes: null, reviewRounds: null }, ...over }));

describe('the Decisions model in routing', () => {
  it('is not asked unless it is switched on', async () => {
    let asked = 0;
    const h = harness(FULL, {}, { decisions: () => ({ id: 's', ask: async () => { asked++; return {}; } }) });
    await ask(h);
    expect(asked).toBe(0);
  });

  it('critical at 0.35 sets critical and at 0.2 does not', async () => {
    expect((await ask(on(answer({ critical: noul(0.35) })))).read).toMatchObject({ critical: true, decidedBy: 'rules+decisions' });
    expect((await ask(on(answer({ critical: noul(0.2) })))).read).toMatchObject({ critical: false, decidedBy: 'rules' });
    expect((await ask(on(answer({ critical: noul(0.35) })))).floor).toBe('strong');
  });

  it('fills an unknown kind at 0.8, and replaces a read kind only at 0.9 and only by one that needs as much', async () => {
    const unknown = (h: ReturnType<typeof harness>) => h.router.decide(request('hmm', { estimate: { usd: 1, minutes: null, reviewRounds: null } }));
    expect((await unknown(on(answer({ kind: kind('review', 0.8) })))).read.kind).toBe('review');
    expect((await ask(on(answer({ kind: kind('plan', 0.8) })))).read.kind).toBe('change');
    expect((await ask(on(answer({ kind: kind('plan', 0.95) })))).read.kind).toBe('plan');
    expect((await ask(on(answer({ kind: kind('question', 0.99) })))).read.kind).toBe('change');
  });

  it('a question that changes things is read as a change, raising only', async () => {
    const d = await on(answer({ changes: noul(0.5) })).router.decide(request('how does it work', { kind: 'question' }));
    expect(d.read.kind).toBe('change');
  });

  it('never lowers the size, and raises it when it is sure', async () => {
    expect((await ask(on(answer({ difficulty: level(0, 0.99) })), { estimate: { usd: 5, minutes: null, reviewRounds: null } })).read.size).toBe('L');
    expect((await ask(on(answer({ difficulty: level(4, 0.9) })))).read.size).toBe('XL');
    expect((await ask(on(answer({ difficulty: level(4, 0.5) })))).read.size).toBe('M');
  });

  it('an unclear request starts one tier up', async () => {
    const plain = await ask(on(answer({})));
    const unclear = await ask(on(answer({ ambiguous: noul(0.8) })));
    expect(plain.target).toBe('standard');
    expect(unclear.target).toBe('strong');
    expect(unclear.factors.some((f) => f.code === 'ambiguous')).toBe(true);
  });

  it('abstains on a timeout, a failure and a malformed answer, with the rule-based reading intact', async () => {
    const slow: DecisionService = { id: 's', ask: (_s, _q, signal) => new Promise((_r, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted')))) };
    const timed = await ask(on(slow, { ACC_ROUTING_DECISIONS_TIMEOUT_MS: '20' }));
    expect(timed.read.typed).toMatchObject({ skipped: 'timeout' });
    expect(timed.chosen?.tier).toBe('standard');
    expect((await ask(on({ id: 's', ask: async () => { throw new Error('down'); } }))).read.typed).toMatchObject({ skipped: 'failed' });
    expect((await ask(on(answer({ critical: kind('x', 1) })))).read.typed).toMatchObject({ skipped: 'failed' });
  });

  it('sends the request fenced as data, and keeps the text out of the decision', async () => {
    let seen = '';
    const h = on({ id: 's', ask: async (state) => { seen = JSON.stringify(state); return {}; } });
    const d = await h.router.decide(request('ZEBRA-MARKER-9', { kind: 'change' }));
    expect(seen).toContain('untrusted');
    expect(JSON.stringify(d)).not.toContain('ZEBRA-MARKER-9');
  });

  it('works with no Decisions model at all', async () => {
    expect((await ask(on(null))).chosen?.tier).toBe('standard');
  });
});
