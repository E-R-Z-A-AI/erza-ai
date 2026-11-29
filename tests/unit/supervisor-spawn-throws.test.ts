import { describe, expect, it, vi } from 'vitest';

vi.mock('node:child_process', () => ({ spawn: () => { throw Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' }); } }));

const { Supervisor } = await import('../../server/src/features/lifecycle/supervisor.ts');

const timing = { startTimeoutMs: 50, pollMs: 5, backoffMs: 5, backoffMaxMs: 10, restartLimit: 2, minUptimeMs: 1000 };

describe('a service whose program cannot be spawned', () => {
  it('is reported failed for that service only, without throwing', async () => {
    const lines: string[] = [];
    const specs = ['whisper', 'laya'].map((name) => ({ name, command: 'x', args: [], cwd: null, healthUrl: `http://127.0.0.1:1/${name}` }));
    const supervisor = new Supervisor(specs, timing, (l) => lines.push(l), async () => false);
    await expect(supervisor.start()).resolves.toBeUndefined();
    expect(supervisor.states()).toEqual([{ name: 'whisper', state: 'gave-up' }, { name: 'laya', state: 'gave-up' }]);
    expect(lines.filter((l) => l.includes('could not be started: spawn EINVAL'))).toHaveLength(2);
    supervisor.stop();
  });
});
