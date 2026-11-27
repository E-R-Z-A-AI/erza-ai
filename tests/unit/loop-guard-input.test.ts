import { describe, expect, it } from 'vitest';
import { LoopGuard } from '../../server/src/features/sessions/loop-guard.ts';
import { inputKey } from '../../server/src/features/sessions/events.ts';

const guard = () => new LoopGuard({ repeat: 5, window: 30, action: 'warn' }, false);

describe('loop guard keys on the real input', () => {
  it('does not warn for different edits to one file', () => {
    const g = guard();
    const verdicts = Array.from({ length: 8 }, (_, i) => g.see('Edit', 'src/a.ts', inputKey({ file_path: 'src/a.ts', new_string: `v${i}` })));
    expect(verdicts.every((v) => v === null)).toBe(true);
  });

  it('still warns when the identical call repeats', () => {
    const g = guard();
    const key = inputKey({ file_path: 'src/a.ts', new_string: 'same' });
    const verdicts = Array.from({ length: 5 }, () => g.see('Edit', 'src/a.ts', key));
    expect(verdicts.at(-1)?.text).toMatch(/Edit was called 5 times/);
  });

  it('falls back to the summary without an input key', () => {
    const g = guard();
    const verdicts = Array.from({ length: 5 }, () => g.see('Read', 'src/a.ts'));
    expect(verdicts.at(-1)?.stop).toBe(false);
  });
});
