import { describe, expect, it } from 'vitest';
import { codeFailure } from '../../server/src/features/workflows/engine/code-failure.ts';

describe('code step failure message', () => {
  it('keeps the error line and drops the source excerpt and stack', () => {
    const logs = "r('Unsupported currency ' + c);\n      ^\n\nError: Unsupported currency BTC\n    at eval (x:4:68)\n\nNode.js v24.22.3\n";
    expect(codeFailure('error', logs)).toBe('The code step ended with error: Error: Unsupported currency BTC');
  });
  it('falls back to the log tail when no error line exists', () => {
    expect(codeFailure('timeout', 'killed')).toBe('The code step ended with timeout: killed');
    expect(codeFailure('timeout', '')).toBe('The code step ended with timeout');
  });
});
