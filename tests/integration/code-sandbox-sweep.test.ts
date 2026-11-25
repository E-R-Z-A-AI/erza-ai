import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DockerCodeSandbox } from '../../server/src/features/executor/code-docker.ts';
import { codeOwner } from '../../server/src/features/executor/code-egress.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { step } from '../support/code-sandbox.ts';
import { tempDir } from '../support/fixture.ts';

const configFor = (dataDir: string) => loadConfig({ ...process.env, ...isolatedEnv(dataDir), ACC_EXECUTOR_SANDBOX: 'docker', ACC_CODE_SANDBOX_POOL_SIZE: '0' });
const probe = configFor(tempDir('sweep-probe'));
const up = spawnSync(probe.executorSandboxDocker, ['image', 'inspect', probe.executorSandboxImage], { stdio: 'ignore' }).status === 0;
const docker = (...args: string[]) => spawnSync('docker', args, { encoding: 'utf8' });
const names = (owner: string, what: 'ps' | 'network') => docker(...(what === 'ps' ? ['ps', '-a', '--filter', `label=erza.code=${owner}`, '--format', '{{.Names}}'] : ['network', 'ls', '--filter', `label=erza.code=${owner}`, '--format', '{{.Name}}'])).stdout.split('\n').filter(Boolean).sort();
const leftover = (owner: string, id: string) => {
  docker('run', '-d', '--name', `erza-code-${id}-both`, '--label', `erza.code=${owner}`, probe.executorSandboxImage, 'sleep', '120');
  docker('run', '-d', '--name', `erza-code-proxy-${id}-nonet`, '--label', `erza.code=${owner}`, probe.executorSandboxImage, 'sleep', '120');
  docker('network', 'create', '--internal', '--label', `erza.code=${owner}`, `erza-code-net-${id}-empty`);
};

describe.skipIf(!up)('removing what a stopped ERZA left running', () => {
  const dataDir = tempDir('sweep-data');
  const other = tempDir('sweep-other');
  const mine = codeOwner({ dataDir } as never);
  const theirs = codeOwner({ dataDir: other } as never);
  afterAll(() => {
    for (const owner of [mine, theirs]) {
      for (const n of names(owner, 'ps')) docker('rm', '-f', n);
      for (const n of names(owner, 'network')) docker('network', 'rm', n);
    }
  });

  it('removes this folder\'s containers, half-made pairs and temp folders, leaves another folder\'s alone, and is safe to repeat', async () => {
    leftover(mine, 'a1');
    leftover(theirs, 'b1');
    const stale = fs.mkdtempSync(path.join(os.tmpdir(), `erza-code-${mine}-`));
    const foreign = fs.mkdtempSync(path.join(os.tmpdir(), `erza-code-${theirs}-`));
    expect(names(mine, 'ps')).toHaveLength(2);
    expect(names(mine, 'network')).toHaveLength(1);

    const sandbox = new DockerCodeSandbox(configFor(dataDir));
    await sandbox.reap();
    expect(names(mine, 'ps')).toEqual([]);
    expect(names(mine, 'network')).toEqual([]);
    expect(fs.existsSync(stale)).toBe(false);
    expect(names(theirs, 'ps')).toHaveLength(2);
    expect(names(theirs, 'network')).toHaveLength(1);
    expect(fs.existsSync(foreign)).toBe(true);

    await sandbox.reap();
    await new DockerCodeSandbox(configFor(dataDir)).reap();
    expect(names(theirs, 'ps')).toHaveLength(2);
    fs.rmSync(foreign, { recursive: true, force: true });
    await sandbox.close();
  }, 120_000);

  it('never removes a container of a run that is active, however many run at once or sweep again meanwhile', async () => {
    leftover(mine, 'c1');
    leftover(theirs, 'd1');
    const sandbox = new DockerCodeSandbox(configFor(dataDir));
    const slow = (n: number) => sandbox.run(step(`await new Promise((r) => setTimeout(r, 4000)); return ${n};`), null, {});
    const runs = [slow(1), slow(2), slow(3)];
    await new Promise((r) => setTimeout(r, 2_500));
    await sandbox.reap();
    const during = names(mine, 'ps');
    expect(during.length).toBeGreaterThanOrEqual(3);
    const results = await Promise.all(runs);
    expect(results.map((r) => r.exitReason)).toEqual(['ok', 'ok', 'ok']);
    expect(names(mine, 'ps')).toEqual([]);
    expect(names(theirs, 'ps').filter((n) => n.includes('-d1-'))).toHaveLength(2);
    await sandbox.close();
  }, 120_000);
});
