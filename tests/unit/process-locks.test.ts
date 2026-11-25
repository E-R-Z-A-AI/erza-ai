import { describe, expect, it } from 'vitest';
import { runProcess } from '../../server/src/shared/process.ts';

describe('child processes', () => {
  it('run with git optional locks off, even when the caller passes its own environment', async () => {
    const read = (env?: NodeJS.ProcessEnv) => runProcess(process.execPath, ['-e', 'process.stdout.write(String(process.env.GIT_OPTIONAL_LOCKS))'], { cwd: process.cwd(), timeoutMs: 20_000, outputLimitChars: 100, ...(env ? { env } : {}) });
    expect((await read()).stdout).toBe('0');
    expect((await read({ PATH: process.env.PATH ?? '' })).stdout).toBe('0');
  });
});
