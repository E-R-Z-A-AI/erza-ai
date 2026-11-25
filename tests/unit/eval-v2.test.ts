import { describe, expect, it } from 'vitest';
import { retrieval, tokenOverlap } from '../support/eval-v2/metrics.ts';
import { assertOneCommitPerCell, type SampleRecord } from '../support/eval-v2/records.ts';
import { compare } from '../support/eval-v2/report.ts';
import { parseJsonl, splitOf } from '../support/eval-v2/schema.ts';
import { clusterBootstrap, mcnemarExact, pairedCounts, wilson } from '../support/eval-v2/stats.ts';
import { validate } from '../support/eval-v2/validate.ts';

const row = (over: Record<string, unknown> = {}) => ({ id: 'a1', lang: 'en', layer: 'literal', q: 'q', evidence: [{ file: 'x.pdf' }], answer: 'a', split: splitOf('a1'), author: 'o', ...over });

describe('wilson', () => {
  it('matches known values', () => {
    const i = wilson(8, 10);
    expect(i.low).toBeCloseTo(0.4902, 3);
    expect(i.high).toBeCloseTo(0.9433, 3);
  });

  it('stays inside 0..1 at the edges and is empty for n = 0', () => {
    expect(wilson(10, 10).high).toBe(1);
    expect(wilson(0, 10).low).toBe(0);
    expect(wilson(0, 0).p).toBeNaN();
  });
});

describe('mcnemarExact', () => {
  it('is 1 with no discordant pairs and for a tie', () => {
    expect(mcnemarExact(0, 0)).toBe(1);
    expect(mcnemarExact(5, 5)).toBe(1);
  });

  it('gives the exact two-sided binomial p', () => {
    expect(mcnemarExact(0, 10)).toBeCloseTo(2 / 1024, 6);
    expect(mcnemarExact(2, 8)).toBeCloseTo(0.109375, 6);
  });

  it('counts discordant pairs and refuses unequal lengths', () => {
    expect(pairedCounts([true, true, false, false], [true, false, true, false])).toEqual({ onlyA: 1, onlyB: 1 });
    expect(() => pairedCounts([true], [])).toThrow();
  });
});

describe('clusterBootstrap', () => {
  it('is deterministic for a seed and brackets the mean', () => {
    const items = ['d1', 'd1', 'd2', 'd3', 'd4', 'd5'].map((cluster, i) => ({ cluster, value: i % 2 }));
    const a = clusterBootstrap(items, 500, 7);
    expect(clusterBootstrap(items, 500, 7)).toEqual(a);
    expect(a.low).toBeLessThanOrEqual(a.p);
    expect(a.high).toBeGreaterThanOrEqual(a.p);
  });
});

describe('splitOf', () => {
  it('is stable and roughly half and half', () => {
    expect(splitOf('same-id')).toBe(splitOf('same-id'));
    const dev = Array.from({ length: 400 }, (_, i) => splitOf(`q${i}`)).filter((s) => s === 'dev').length;
    expect(dev).toBeGreaterThan(160);
    expect(dev).toBeLessThan(240);
  });
});

describe('retrieval and overlap', () => {
  const found = [{ path: 'A.pdf', page: 1 }, { path: 'b.pdf', page: null }, { path: 'c.pdf', page: 3 }];

  it('needs every evidence item for complete recall', () => {
    const ev = [{ file: 'a.pdf', page: 1 }, { file: 'c.pdf' }];
    expect(retrieval(ev, found, 2)).toMatchObject({ any: true, complete: false, firstRank: 1 });
    expect(retrieval(ev, found, 3).complete).toBe(true);
    expect(retrieval([{ file: 'a.pdf', page: 2 }], found, 3).any).toBe(false);
  });

  it('overlap is the share of question words found in the passage', () => {
    expect(tokenOverlap('clean the glass often', 'The glass is cleaned daily')).toBe(0.5);
    expect(tokenOverlap('', 'x')).toBe(0);
  });
});

describe('validate', () => {
  it('accepts a good row and prints the coverage table', () => {
    const v = validate([row()], null);
    expect(v.errors).toEqual([]);
    expect(v.table).toContain('literal');
  });

  it('flags duplicates, a changed split, a lonely multi-hop, a non-null unanswerable and stray Arabic', () => {
    const other = splitOf('b') === 'dev' ? 'test' : 'dev';
    const text = validate([row(), row(), row({ id: 'b', split: other }), row({ id: 'c', layer: 'multi-hop', split: splitOf('c'), evidence: [{ file: 'x' }] }), row({ id: 'd', layer: 'unanswerable', split: splitOf('d'), evidence: [], answer: 'x' }), row({ id: 'e', lang: 'ar', split: splitOf('e') })], null).errors.join('\n');
    expect(text).toContain('duplicate id');
    expect(text).toContain('split must be');
    expect(text).toContain('at least 2 evidence');
    expect(text).toContain('unanswerable needs answer null');
    expect(text).toContain('Arabic is allowed only');
  });

  it('checks evidence files against the corpus folder', () => {
    expect(validate([row()], process.cwd()).errors.join()).toContain('evidence file not in corpus');
    expect(validate([row({ evidence: [{ file: 'package.json' }] })], process.cwd()).errors).toEqual([]);
    expect(validate([row({ evidence: [{ file: '../package.json' }] })], process.cwd()).errors.join()).toContain('not in corpus');
  });

  it('reports bad JSON lines', () => {
    expect(parseJsonl('{"a":1}\n\nnope').errors).toEqual(['line 3: not valid JSON']);
  });
});

describe('commit guard', () => {
  const rec = (commit: string, arm = 'x', complete = true, id = 'i'): SampleRecord => ({ commit, arm, id, layer: 'literal', split: 'dev', k: 10, any: true, complete, firstRank: 1, cluster: 'd', overlap: null, ms: 1, models: [] });

  it('refuses one cell with two commits and allows different cells', () => {
    expect(() => assertOneCommitPerCell([rec('aaaaaaaaa'), rec('bbbbbbbbb')])).toThrow(/mixes commits/);
    expect(() => assertOneCommitPerCell([rec('aaaaaaaaa'), rec('bbbbbbbbb', 'y')])).not.toThrow();
  });

  it('compares paired runs and refuses different questions', () => {
    expect(compare([rec('a', 'x', true, '1'), rec('a', 'x', false, '2')], [rec('b', 'y', false, '1'), rec('b', 'y', false, '2')])).toContain('only first right 1');
    expect(() => compare([rec('a')], [rec('a', 'y', true, 'other')])).toThrow();
  });
});
