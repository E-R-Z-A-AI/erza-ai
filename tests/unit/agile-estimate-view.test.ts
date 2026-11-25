import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CardActual, CardEstimate } from '../../contracts/estimate.ts';
import { spentWords } from '../../web/src/features/work/estimateWords.ts';
import { velocityLine } from '../../web/src/features/work/estimateWords.ts';

const estimate: CardEstimate = { cardId: 'c', usd: 2, minutes: 30, reviewRounds: 1, by: 'person', basis: 'Set by you.', confidence: 'high', at: '2026-11-01T00:00:00Z' };
const actual = (o: Partial<CardActual> = {}): CardActual => ({ cardId: 'c', usd: 0, unknownRuns: 0, agentMinutes: 0, reviewWaitMinutes: 0, blockedMinutes: 0, rounds: 1, cycleMinutes: null, estimate, accuracy: { usdRatio: null }, ...o });
// A .tsx module is loaded by a computed path: the server project that typechecks tests does not compile JSX.
const TABLE = '../../web/src/features/work/EstimateTable.tsx';
const { EstimateTable } = (await import(TABLE)) as { EstimateTable: (p: { estimate: CardEstimate | null; actual: CardActual }) => ReturnType<typeof createElement> };
const html = (a: CardActual, e: CardEstimate | null = estimate) => renderToStaticMarkup(createElement(EstimateTable as never, { estimate: e, actual: a }));

describe('the card panel shows estimate beside actual (AC-10)', () => {
  it('says unknown, never $0, when no run reported a cost', () => {
    const out = html(actual({ unknownRuns: 2, agentMinutes: 12 }));
    expect(out).toContain('unknown (2 runs reported no cost)');
    expect(out).not.toContain('$0');
    expect(out).toContain('$2.00');
  });

  it('shows the known part and names the runs that reported nothing', () => {
    expect(spentWords(actual({ usd: 3, unknownRuns: 1 }))).toBe('$3.00 so far, and 1 run reported no cost');
    expect(spentWords(actual({ usd: 3 }))).toBe('$3.00');
  });

  it('is a labelled table with row and column headers, and reads "no estimate" without one', () => {
    const out = html(actual(), null);
    expect(out).toContain('<caption class="sr-only">Estimate and actual</caption>');
    expect(out).toContain('scope="col"');
    expect(out).toContain('scope="row"');
    expect(out).toContain('no estimate');
  });
});

describe('plain words for velocity', () => {
  it('names unknown runs in velocity and says plainly when nothing was approved', () => {
    const base = { from: '2026-10-04T00:00:00Z', to: '2026-11-01T00:00:00Z', cardsApproved: 0, usdApproved: 0, unknownRuns: 0, reviewsDone: 0, medianCycleMinutes: null, medianReviewWaitMinutes: null, medianAccuracy: null };
    expect(velocityLine(base)).toBe('Nothing approved in the last 28 days yet.');
    expect(velocityLine({ ...base, cardsApproved: 2, usdApproved: 4, unknownRuns: 1, reviewsDone: 3, medianCycleMinutes: 180, medianReviewWaitMinutes: 120 }))
      .toBe('Last 28 days: 2 cards you approved ($4.00, with 1 run that reported no cost), 3 reviews done, typically 3.0 h from start to done, 2.0 h of that waiting for you.');
  });
});
