import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DockerCodeSandbox } from '../../server/src/features/executor/code-docker.ts';
import { codeOwner } from '../../server/src/features/executor/code-egress.ts';
import { EgressPool } from '../../server/src/features/executor/egress-pool.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { GET_VIA_PROXY, listen, step } from '../support/code-sandbox.ts';
import { tempDir } from '../support/fixture.ts';

const configWith = (dataDir: string, poolSize: number) =>
  loadConfig({ ...process.env, ...isolatedEnv(dataDir), ACC_EXECUTOR_SANDBOX: 'docker', ACC_EGRESS_PRIVATE_HOSTS: 'host.docker.internal', ACC_CODE_SANDBOX_POOL_SIZE: String(poolSize) });
const probe = configWith(tempDir('pool-probe'), 0);
const up = spawnSync(probe.executorSandboxDocker, ['image', 'inspect', probe.executorSandboxImage], { stdio: 'ignore' }).status === 0;

const docker = (...args: string[]) => spawnSync(probe.executorSandboxDocker, args, { encoding: 'utf8' }).stdout.trim();
const pooled = () => docker('ps', '-a', '--filter', 'label=erza.code-pool', '--format', '{{.Names}}').split('\n').filter(Boolean);
const poolNets = () => docker('network', 'ls', '--filter', 'name=erza-pool-net', '--format', '{{.Name}}').split('\n').filter(Boolean);

describe.skipIf(!up)('the warm egress pool (docker)', () => {
  let target: Awaited<ReturnType<typeof listen>>;
  let other: Awaited<ReturnType<typeof listen>>;
  beforeAll(async () => { target = await listen('first-host'); other = await listen('second-host'); });
  afterAll(() => { target?.server.close(); other?.server.close(); });

  it('uses a fresh pair for every run, never a used one, and removes the pair after the run', async () => {
    const dataDir = tempDir('pool-reuse');
    const sandbox = new DockerCodeSandbox(configWith(dataDir, 1));
    sandbox.pool.start();
    try {
      await sandbox.pool.settled();
      const run = () => sandbox.run(step(`${GET_VIA_PROXY} return await get('http://host.docker.internal:${target.port}/');`, { grants: { egressHosts: [`host.docker.internal:${target.port}`] } }), null, {});
      const before = pooled();
      expect(before).toHaveLength(1);
      expect((await run()).outputs).toEqual({ status: 200, body: 'first-host' });
      await sandbox.pool.settled();
      const between = pooled();
      expect(between).toHaveLength(1);
      expect(between[0]).not.toBe(before[0]);
      expect(poolNets()).not.toContain(before[0]!.replace('proxy', 'net'));
      expect((await run()).outputs).toEqual({ status: 200, body: 'first-host' });
      await sandbox.pool.settled();
      const after = pooled();
      expect(after).toHaveLength(1);
      expect(new Set([before[0], between[0], after[0]]).size).toBe(3);
    } finally { await sandbox.close(); }
    expect(pooled()).toEqual([]);
    expect(poolNets()).toEqual([]);
  }, 120_000);

  it('close right after a run leaves no pair, even while the refill is still booting', async () => {
    const sandbox = new DockerCodeSandbox(configWith(tempDir('pool-close-early'), 1));
    sandbox.pool.start();
    await sandbox.pool.settled();
    expect((await sandbox.run(step('return 1;', { grants: { egressHosts: [`host.docker.internal:${target.port}`] } }), null, {})).exitReason).toBe('ok');
    await sandbox.close();
    expect(pooled()).toEqual([]);
    expect(poolNets()).toEqual([]);
  }, 120_000);

  it('a step with no hosts still clears a pair a crashed ERZA left, without starting one', async () => {
    const dataDir = tempDir('pool-crash-sweep');
    const crashed = new DockerCodeSandbox(configWith(dataDir, 1));
    crashed.pool.start();
    await crashed.pool.settled();
    expect(pooled()).toHaveLength(1);
    const next = new DockerCodeSandbox(configWith(dataDir, 1));
    try {
      expect((await next.run(step('return 1;'), null, {})).exitReason).toBe('ok');
      await next.pool.settled();
      expect(pooled()).toEqual([]);
      expect(poolNets()).toEqual([]);
    } finally { await next.close(); await crashed.close(); }
  }, 120_000);

  it('the first step of any kind removes a step container and per-run egress a crashed ERZA left, and only its own', async () => {
    const config = configWith(tempDir('pool-orphan-run'), 0);
    const mine = codeOwner(config);
    const make = (name: string, owner: string) => {
      docker('network', 'create', '--internal', '--label', `erza.code=${owner}`, `${name}-net`);
      docker('run', '-d', '--name', name, '--label', `erza.code=${owner}`, '--network', `${name}-net`, probe.executorSandboxImage, 'sleep', '300');
    };
    make('erza-code-orphan-mine', mine);
    make('erza-code-orphan-other', 'someoneelse');
    const sandbox = new DockerCodeSandbox(config);
    try {
      expect((await sandbox.run(step('return 1;'), null, {})).exitReason).toBe('ok');
      const names = docker('ps', '-a', '--format', '{{.Names}}').split(/\s+/);
      expect(names).not.toContain('erza-code-orphan-mine');
      expect(names).toContain('erza-code-orphan-other');
      const nets = docker('network', 'ls', '--format', '{{.Name}}').split(/\s+/);
      expect(nets).not.toContain('erza-code-orphan-mine-net');
      expect(nets).toContain('erza-code-orphan-other-net');
    } finally {
      await sandbox.close();
      docker('rm', '-f', 'erza-code-orphan-mine', 'erza-code-orphan-other');
      docker('network', 'rm', 'erza-code-orphan-mine-net', 'erza-code-orphan-other-net');
    }
  }, 120_000);

  it('does not let a second run see the first run\'s files or hosts', async () => {
    const sandbox = new DockerCodeSandbox(configWith(tempDir('pool-isolation'), 1));
    sandbox.pool.start();
    try {
      await sandbox.pool.settled();
      const first = await sandbox.run(step(`const fs = await import('node:fs'); fs.writeFileSync('/tmp/left-behind.txt', 'first-run'); return fs.readdirSync('/tmp');`, { grants: { egressHosts: [`host.docker.internal:${target.port}`] } }), null, {});
      expect(first.outputs).toEqual(['left-behind.txt']);
      await sandbox.pool.settled();
      const second = await sandbox.run(step(`${GET_VIA_PROXY} const fs = await import('node:fs');
        return { tmp: fs.readdirSync('/tmp'), first: await get('http://host.docker.internal:${target.port}/'), second: await get('http://host.docker.internal:${other.port}/') };`, { grants: { egressHosts: [`host.docker.internal:${other.port}`] } }), null, {});
      expect(second.exitReason, second.logs).toBe('ok');
      const o = second.outputs as { tmp: string[]; first: { status: number }; second: unknown };
      expect(o.tmp).toEqual([]);
      expect(o.first.status).toBe(403);
      expect(o.second).toEqual({ status: 200, body: 'second-host' });
    } finally { await sandbox.close(); }
  }, 120_000);

  it('a warm proxy allows nothing until a run claims it', async () => {
    const sandbox = new DockerCodeSandbox(configWith(tempDir('pool-idle'), 1));
    sandbox.pool.start();
    try {
      await sandbox.pool.settled();
      const [proxy] = pooled();
      const hits = target.hits.length;
      const ask = `require('http').get({ host: '127.0.0.1', port: 3128, path: 'http://host.docker.internal:${target.port}/', headers: { host: 'x' } }, (r) => console.log(r.statusCode))`;
      expect(docker('exec', proxy!, 'node', '-e', ask)).toBe('403');
      expect(target.hits).toHaveLength(hits);
    } finally { await sandbox.close(); }
  }, 60_000);

  it('writes the private-host file at claim time, with only the hosts the owner listed', async () => {
    const sandbox = new DockerCodeSandbox(configWith(tempDir('pool-private'), 1));
    sandbox.pool.start();
    try {
      await sandbox.pool.settled();
      const { dir } = (sandbox.pool as unknown as { idle: { dir: string }[] }).idle[0]!;
      const egress = sandbox.pool.take(['host.docker.internal:1', 'nas.local'], ['host.docker.internal'])!;
      expect(fs.readFileSync(path.join(dir, 'private'), 'utf8')).toBe('host.docker.internal');
      await egress.stop();
    } finally { await sandbox.close(); }
  }, 60_000);

  it('removes what a crashed ERZA left behind when the next one starts', async () => {
    const dataDir = tempDir('pool-orphans');
    const crashed = new EgressPool(configWith(dataDir, 2));
    crashed.start();
    await crashed.settled();
    const orphans = pooled();
    expect(orphans).toHaveLength(2);
    const next = new EgressPool(configWith(dataDir, 1));
    next.start();
    await next.settled();
    const now = pooled();
    expect(now).toHaveLength(1);
    expect(orphans).not.toContain(now[0]);
    await next.close();
    await crashed.close();
    expect(pooled()).toEqual([]);
    expect(poolNets()).toEqual([]);
  }, 120_000);

  it('starts no container until the first code step, so someone who never runs one pays nothing', async () => {
    const sandbox = new DockerCodeSandbox(configWith(tempDir('pool-lazy'), 1));
    try {
      expect(sandbox.pool.enabled).toBe(true);
      await sandbox.pool.settled();
      expect(pooled()).toEqual([]);
    } finally { await sandbox.close(); }
  }, 120_000);

  it('pool size 0 starts nothing ahead and runs as before', async () => {
    const sandbox = new DockerCodeSandbox(configWith(tempDir('pool-off'), 0));
    try {
      expect(sandbox.pool.enabled).toBe(false);
      await sandbox.pool.settled();
      expect(pooled()).toEqual([]);
      const r = await sandbox.run(step(`${GET_VIA_PROXY} return await get('http://host.docker.internal:${target.port}/');`, { grants: { egressHosts: [`host.docker.internal:${target.port}`] } }), null, {});
      expect(r.outputs).toEqual({ status: 200, body: 'first-host' });
      expect(pooled()).toEqual([]);
      expect(docker('ps', '-a', '--filter', 'name=erza-code', '--format', '{{.Names}}')).toBe('');
    } finally { await sandbox.close(); }
  }, 60_000);
});
