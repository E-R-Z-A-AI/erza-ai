import { describe, expect, it } from 'vitest';
import { sandboxToolFailed } from '../../server/src/features/sessions/providers/sandbox-exit.ts';
import { mapClaudeMessage } from '../../server/src/features/sessions/providers/claude.ts';

describe('sandboxToolFailed', () => {
  it('clears the wrapper code when the marker says 0', () => {
    expect(sandboxToolFailed('Exit code 5\nPassed!\nEXIT=0', true)).toBe(false);
    expect(sandboxToolFailed('Exit code 5 EXIT=0\n', true)).toBe(false);
  });
  it('keeps a genuine non-zero marker as a failure', () => {
    expect(sandboxToolFailed('Exit code 5\nboom\nEXIT=1', true)).toBe(true);
  });
  it('leaves results without the marker or the code 5 alone', () => {
    expect(sandboxToolFailed('Exit code 5\nboom', true)).toBe(true);
    expect(sandboxToolFailed('Exit code 1\nEXIT=0', true)).toBe(true);
    expect(sandboxToolFailed('fine EXIT=0', false)).toBe(false);
  });
});

describe('mapClaudeMessage in a sandbox', () => {
  const message = { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', is_error: true, content: 'Exit code 5\nok\nEXIT=0' }] } };
  const limits = { outputChars: 1000, summaryChars: 100 } as never;
  it('only corrects sandboxed sessions and keeps the text', () => {
    expect((mapClaudeMessage(message, limits, true)[0] as { isError: boolean; output: string })).toMatchObject({ isError: false, output: 'Exit code 5\nok\nEXIT=0' });
    expect((mapClaudeMessage(message, limits)[0] as { isError: boolean }).isError).toBe(true);
  });
});
