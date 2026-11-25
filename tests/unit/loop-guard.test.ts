import { describe, expect, it } from 'vitest';
import { LoopGuard } from '../../server/src/features/sessions/loop-guard.ts';

const run = (guard: LoopGuard, calls: [string, string][]) => calls.map(([n, s]) => guard.see(n, s));

describe('the loop guard', () => {
  it('warns once at the limit for the same call, and stops at twice the limit only when told to', () => {
    const same = Array.from({ length: 6 }, () => ['Bash', 'npm test'] as [string, string]);
    const warn = run(new LoopGuard({ repeat: 3, window: 20, action: 'warn' }, false), same);
    expect(warn.filter(Boolean)).toEqual([expect.objectContaining({ stop: false })]);
    const stop = run(new LoopGuard({ repeat: 3, window: 20, action: 'stop' }, false), same);
    expect(stop.at(-1)).toMatchObject({ stop: true });
  });

  it('always stops an unattended run at twice the limit, and does nothing when off', () => {
    const same = Array.from({ length: 6 }, () => ['Read', 'a.ts'] as [string, string]);
    expect(run(new LoopGuard({ repeat: 3, window: 20, action: 'warn' }, true), same).at(-1)).toMatchObject({ stop: true });
    expect(run(new LoopGuard({ repeat: 3, window: 20, action: 'off' }, true), same).every((v) => v === null)).toBe(true);
  });

  it('counts two calls taking turns, and leaves varied work alone', () => {
    const ab = Array.from({ length: 6 }, (_, i) => (i % 2 ? ['Bash', 'b'] : ['Bash', 'a']) as [string, string]);
    expect(run(new LoopGuard({ repeat: 3, window: 20, action: 'warn' }, false), ab).some(Boolean)).toBe(true);
    const varied = Array.from({ length: 30 }, (_, i) => ['Read', `f${i}.ts`] as [string, string]);
    expect(run(new LoopGuard({ repeat: 3, window: 20, action: 'stop' }, false), varied).every((v) => v === null)).toBe(true);
  });

  it('leaves a browser that is only looked at again and again alone, but not a repeated click', () => {
    const looks = Array.from({ length: 8 }, (_, i) => [i % 2 ? 'erza-tools/browser_wait' : 'mcp__erza-tools__browser_snapshot', ''] as [string, string]);
    expect(run(new LoopGuard({ repeat: 3, window: 20, action: 'stop' }, true), looks).every((v) => v === null)).toBe(true);
    const clicks = Array.from({ length: 6 }, () => ['mcp__erza-tools__browser_click', 'e12'] as [string, string]);
    expect(run(new LoopGuard({ repeat: 3, window: 20, action: 'stop' }, true), clicks).at(-1)).toMatchObject({ stop: true });
  });
});
