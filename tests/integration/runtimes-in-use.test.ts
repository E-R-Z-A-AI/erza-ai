import { describe, expect, it } from 'vitest';
import type { HealthResponse } from '../../contracts/api.ts';
import { makeApp } from '../support/app.ts';
import { scriptedProvider } from '../support/providers.ts';

const idle = async () => {};
const runtimes = () => [scriptedProvider('claude', idle), scriptedProvider('codex', idle)];
const inUse = async (env: Record<string, string>) => {
  const health = await makeApp(env, runtimes()).json<HealthResponse>('/api/health');
  return Object.fromEntries(health.body.providers.map((p) => [p.id, p.inUse]));
};

describe('runtimes in use, for the rail count', () => {
  it('counts every runtime on a fresh install, so a machine with none still says so', async () => {
    expect(await inUse({})).toEqual({ claude: true, codex: true });
  });

  it('counts only the runtime the person relies on once there is one', async () => {
    expect(await inUse({ ACC_DEFAULT_AGENT: 'claude' })).toEqual({ claude: true, codex: false });
  });
});
