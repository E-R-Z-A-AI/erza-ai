import { describe, expect, it } from 'vitest';
import { agentProgram, builtinExe } from '../../server/src/shared/cli-binary.ts';

describe('the program an agent runs from', () => {
  it('prefers the configured copy', () => {
    expect(agentProgram('C:\tools\codex.exe', 'codex')).toBe('C:\tools\codex.exe');
  });

  it('falls back to the copy the SDK carries, the same one setup and the health check both report', () => {
    const saved = process.env.PATH;
    process.env.PATH = '';
    try {
      expect(agentProgram(null, 'codex')).toBe(builtinExe('codex'));
      expect(agentProgram(null, 'not-an-agent')).toBeNull();
    } finally { process.env.PATH = saved; }
  });
});
