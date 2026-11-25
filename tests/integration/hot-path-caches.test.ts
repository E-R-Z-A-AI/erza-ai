import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentProfilesResponse } from '../../contracts/api.ts';
import type { ProviderAdapter } from '../../server/src/features/sessions/index.ts';
import { findOnPath } from '../../server/src/shared/executables.ts';
import { makeApp } from '../support/app.ts';
import { tempDir } from '../support/fixture.ts';
import { scriptedProvider } from '../support/providers.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const saved = { PATH: process.env.PATH, PATHEXT: process.env.PATHEXT };
afterEach(() => { process.env.PATH = saved.PATH; process.env.PATHEXT = saved.PATHEXT; });

describe('finding a program on PATH', () => {
  it('finds a program installed after a lookup missed it, and forgets one that was removed', async () => {
    const dir = tempDir('onpath');
    process.env.PATH = dir;
    process.env.PATHEXT = '.EXE';
    const file = path.join(dir, process.platform === 'win32' ? 'perf-tool.exe' : 'perf-tool');
    expect(findOnPath('perf-tool')).toBeNull();
    await sleep(20);
    fs.writeFileSync(file, '');
    fs.chmodSync(file, 0o755);
    expect(findOnPath('perf-tool')).toBe(file);
    fs.rmSync(file);
    expect(findOnPath('perf-tool')).toBeNull();
  });
});

describe('a runtime model list', () => {
  it('is listed once while the program stays the same, again when the program changes, and a failure is retried sooner', async () => {
    const dir = tempDir('program');
    const program = path.join(dir, 'runtime.exe');
    fs.writeFileSync(program, 'v1');
    let listed = 0;
    let fail = false;
    const adapter: ProviderAdapter = { ...scriptedProvider('claude', async () => {}), needsProgram: true, executable: () => program,
      listModels: async () => { listed++; return fail ? { models: [], problem: 'offline' } : { models: [{ id: 'm1', label: 'M1', description: 'm1' }], problem: null }; } };
    const app = makeApp({ ACC_AGENT_MODELS_RETRY_MS: '1' }, [adapter]);
    const profiles = async () => (await app.json<AgentProfilesResponse>('/api/agents/profiles')).body.profiles.map((p) => p.id);
    expect(await profiles()).toEqual(['claude', 'claude:m1']);
    await profiles();
    expect(listed).toBe(1);

    await sleep(20);
    fs.writeFileSync(program, 'v2');
    fs.utimesSync(program, new Date(), new Date(Date.now() + 5_000));
    fail = true;
    expect(await profiles()).toEqual(['claude']);
    expect(listed).toBe(2);
    fail = false;
    await sleep(5);
    expect(await profiles()).toEqual(['claude', 'claude:m1']);
    expect(listed).toBe(3);
  });
});
