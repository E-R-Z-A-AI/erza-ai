import { describe, expect, it } from 'vitest';
import { bashLimitEnv } from '../../server/src/features/sessions/providers/claude.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';

describe('Claude Code shell command limits', () => {
  it('turn the configured milliseconds into Claude Code variables', () => {
    expect(bashLimitEnv({ bashTimeoutMs: 300_000, bashMaxTimeoutMs: 1_800_000 })).toEqual({ BASH_DEFAULT_TIMEOUT_MS: '300000', BASH_MAX_TIMEOUT_MS: '1800000' });
    expect(bashLimitEnv({})).toEqual({});
  });

  it('read their defaults and overrides from the config layer', () => {
    const base = isolatedEnv(tempDir('bash-limits'));
    expect(loadConfig(base)).toMatchObject({ claudeBashTimeoutMs: 300_000, claudeBashMaxTimeoutMs: 1_800_000 });
    expect(loadConfig({ ...base, ACC_CLAUDE_BASH_TIMEOUT_MS: '60000' }).claudeBashTimeoutMs).toBe(60_000);
  });
});
