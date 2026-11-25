import { describe, expect, it } from 'vitest';
import { celLanguage } from '../../server/src/features/workflows/expression/cel.ts';
import { celLibrary } from '../../server/src/features/workflows/expression/cel-functions.ts';
import { LIMITS, run } from '../support/cel-world.ts';

describe('CEL dates (UTC ISO text)', () => {
  it('now() reads the injected clock once per evaluation', () => {
    let t = 1_000;
    const cel = celLanguage(2_000, celLibrary(LIMITS), () => (t += 1_000));
    const r = cel.compile('[now(), now()]');
    if (!r.ok) throw new Error(r.error);
    const [a, b] = r.compiled.evaluate({}, 100) as string[];
    expect(a).toBe(b);
    expect(a).toBe('1970-01-01T00:00:02.000Z');
    expect((r.compiled.evaluate({}, 100) as string[])[0]).toBe('1970-01-01T00:00:03.000Z');
    expect(run('now()')).toBe('2026-11-19T08:30:00.000Z');
  });

  it('date() takes ISO text with a zone, a plain day, or epoch milliseconds, and nothing else', () => {
    expect(run('date("2026-11-19")')).toBe('2026-11-19T00:00:00.000Z');
    expect(run('date("2026-11-19T10:30:00+02:00")')).toBe('2026-11-19T08:30:00.000Z');
    expect(run('date("2026-11-19T08:30:00.5Z")')).toBe('2026-11-19T08:30:00.500Z');
    expect(run('date(0)')).toBe('1970-01-01T00:00:00.000Z');
    expect(() => run('date("not a date")')).toThrow('needs a date like');
    expect(() => run('date("Nov 19 2026")')).toThrow('needs a date like');
    expect(() => run('date("2026-11-19T08:30:00")')).toThrow('needs a date like');
    expect(() => run('date("2026-02-30")')).toThrow('does not exist');
    expect(() => run('date(1.5)')).toThrow('whole number');
  });

  it('addDays crosses a month and a leap day; its count is bounded', () => {
    expect(run('addDays("2026-01-31", 1)')).toBe('2026-02-01T00:00:00.000Z');
    expect(run('addDays("2028-02-28", 1)')).toBe('2028-02-29T00:00:00.000Z');
    expect(run('addDays("2028-03-01", -1)')).toBe('2028-02-29T00:00:00.000Z');
    expect(() => run('addDays("2026-01-01", 1.5)')).toThrow('whole number');
    expect(() => run('addDays("2026-01-01", 40000)')).toThrow('at most');
  });

  it('format uses UTC tokens and keeps quoted and other text', () => {
    expect(run('format("2026-03-04T05:06:07.089Z", "YYYY-MM-DD HH:mm:ss.SSS")')).toBe('2026-03-04 05:06:07.089');
    expect(run('format("2026-03-04", "[Day] DD/MM, YYYY")')).toBe('Day 04/03, 2026');
  });

  it('diff truncates toward zero in the named unit', () => {
    expect(run('diff("2026-01-02T12:00:00Z", "2026-01-01", "days")')).toBe(1);
    expect(run('diff("2026-01-01", "2026-01-02T12:00:00Z", "days")')).toBe(-1);
    expect(run('diff("2026-01-01T01:30:00Z", "2026-01-01", "hours")')).toBe(1);
    expect(run('diff(1500, 0, "seconds")')).toBe(1);
    expect(() => run('diff("2026-01-01", "2026-01-01", "weeks")')).toThrow('needs a unit');
  });
});
