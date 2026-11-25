import { describe, expect, it } from 'vitest';
import { dollars, failureShown, fold, type EngineEvent } from '../../web/src/features/workflows/runView.ts';

describe('a step cost on the canvas', () => {
  it('never shows a real cost as zero', () => {
    expect(dollars(null)).toBe('no cost reported');
    expect(dollars(0)).toBe('$0');
    expect(dollars(0.000039)).toBe('<$0.0001');
    expect(dollars(0.0042)).toBe('$0.0042');
    expect(dollars(1.234)).toBe('$1.23');
  });
});

describe('a step that failed its done-when line', () => {
  const events = (reason: string): EngineEvent[] => [
    { seq: 1, at: '', kind: 'node-started', nodeId: 'a' },
    { seq: 2, at: '', kind: 'done-when', nodeId: 'a', doneWhen: 'names a file', result: 'unmet', reason: 'no file named', output: 'I wrote nothing' },
    { seq: 3, at: '', kind: 'node-failed', nodeId: 'a', reason },
  ];

  it('shows the sentence once and keeps the step output', () => {
    const run = fold(events('The step finished but its "done when" line is not met: no file named'))['a']!;
    expect(failureShown(run)).toBeNull();
    expect(run.doneWhen).toMatchObject({ result: 'unmet', output: 'I wrote nothing' });
  });

  it('still shows a failure that is not the done-when reason', () => {
    expect(failureShown(fold(events('The agent used all turns'))['a']!)).toBe('The agent used all turns');
  });
});
