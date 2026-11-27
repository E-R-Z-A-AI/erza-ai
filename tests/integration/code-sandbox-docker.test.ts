import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DockerCodeSandbox } from '../../server/src/features/executor/code-docker.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { GET_VIA_PROXY, listen, step } from '../support/code-sandbox.ts';
import { readableTemp, tempDir } from '../support/fixture.ts';

const dataDir = tempDir('code-sandbox-data');
const configWith = (poolSize: number) => readableTemp(loadConfig({ ...process.env, ...isolatedEnv(dataDir), ACC_EXECUTOR_SANDBOX: 'docker', ACC_EGRESS_PRIVATE_HOSTS: 'host.docker.internal', ACC_CODE_SANDBOX_POOL_SIZE: String(poolSize) }));
const config = configWith(0);
const up = spawnSync(config.executorSandboxDocker, ['image', 'inspect', config.executorSandboxImage], { stdio: 'ignore' }).status === 0;

const posix = (p: string) => p.replace(/\\/g, '/');

const DIRECT = `
const net = await import('node:net');
const direct = (host, port) => new Promise((resolve) => { const s = net.connect({ host, port, timeout: 3000 }, () => { s.destroy(); resolve('connected'); }); s.on('error', (e) => resolve(e.code ?? e.message)); s.on('timeout', () => { s.destroy(); resolve('timeout'); }); });
`;

describe.skipIf(!up).each([0, 2])('code steps at level 2 (docker), pool size %i', (poolSize) => {
  let sandbox!: DockerCodeSandbox;
  const granted = path.join(tempDir('code-granted'), 'granted');
  const secretDir = path.join(path.dirname(granted), 'secret');
  let allowed: Awaited<ReturnType<typeof listen>>;
  let blocked: Awaited<ReturnType<typeof listen>>;

  beforeAll(async () => {
    sandbox = new DockerCodeSandbox(configWith(poolSize));
    fs.mkdirSync(granted);
    fs.mkdirSync(secretDir);
    fs.writeFileSync(path.join(granted, 'ok.txt'), 'granted-content');
    fs.writeFileSync(path.join(secretDir, 'secret.txt'), 'HOST-ONLY-CONTENT');
    // The links are made inside a container: creating symlinks on Windows needs a privilege.
    const links = `ln -s ../secret/secret.txt /d/granted/rel-link && ln -s ${posix(secretDir)}/secret.txt /d/granted/abs-link && ln -s ../../../../etc/hostname /d/granted/up-link`;
    const mk = spawnSync(config.executorSandboxDocker, ['run', '--rm', '--user', 'root', '--mount', `type=bind,src=${path.dirname(granted)},dst=/d`, config.executorSandboxImage, 'sh', '-c', links], { encoding: 'utf8' });
    expect(mk.status, mk.stderr).toBe(0);
    allowed = await listen('allowed-body');
    blocked = await listen('blocked-body');
  }, 60_000);

  afterAll(async () => { allowed?.server.close(); blocked?.server.close(); await sandbox.close(); });

  const docker = (...args: string[]) => spawnSync(config.executorSandboxDocker, args, { encoding: 'utf8' }).stdout.trim();
  const containers = () => docker('ps', '-a', '--filter', 'name=erza-code', '--format', '{{.Names}}');
  const networks = () => docker('network', 'ls', '--filter', 'name=erza-code', '--format', '{{.Name}}');

  it('runs code with JSON inputs and validates the output against the schema', async () => {
    const schema = { type: 'object', properties: { sum: { type: 'number' } }, required: ['sum'] };
    const r = await sandbox.run(step('return { sum: inputs.a + inputs.b };', { outputSchema: schema }), { a: 2, b: 3 }, {});
    expect(r).toMatchObject({ exitReason: 'ok', outputs: { sum: 5 }, level: 2 });
    expect(r.codeHash).toMatch(/^[0-9a-f]{64}$/);
    const bad = await sandbox.run(step('return { sum: "x" };', { outputSchema: schema }), {}, {});
    expect(bad).toMatchObject({ exitReason: 'error', outputs: null });
  }, 60_000);

  it('AC-1, AC-2, AC-3: reads only granted paths, links cannot lead out, and a granted path is read-only', async () => {
    const code = `
      const fs = await import('node:fs');
      const grant = JSON.parse(process.env.ERZA_READ_PATHS)[0];
      const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return 'ERR:' + e.code; } };
      let write; try { fs.writeFileSync(grant + '/new.txt', 'x'); write = 'wrote'; } catch (e) { write = e.code; }
      let overwrite; try { fs.writeFileSync(grant + '/ok.txt', 'x'); overwrite = 'wrote'; } catch (e) { overwrite = e.code; }
      return { granted: read(grant + '/ok.txt'), outside: read(${JSON.stringify(posix(secretDir))} + '/secret.txt'), sibling: read(grant + '/../secret/secret.txt'), shadow: read('/etc/shadow'), rel: read(grant + '/rel-link'), abs: read(grant + '/abs-link'), up: read(grant + '/up-link'), write, overwrite };`;
    const r = await sandbox.run(step(code, { grants: { readPaths: [granted] } }), null, {});
    expect(r.exitReason, r.logs).toBe('ok');
    const o = r.outputs as Record<string, string>;
    expect(o.granted).toBe('granted-content');
    for (const k of ['outside', 'sibling', 'rel', 'abs']) expect(o[k], k).toMatch(/^ERR:(ENOENT|EACCES)/);
    expect(o.shadow).toMatch(/^ERR:/);
    expect(JSON.stringify(o)).not.toContain('HOST-ONLY-CONTENT');
    expect(o.write).toBe('EROFS');
    expect(o.overwrite).toBe('EROFS');
    const none = await sandbox.run(step(`const fs = await import('node:fs'); try { return fs.readdirSync(${JSON.stringify(posix(path.dirname(granted)))}); } catch (e) { return e.code; }`), null, {});
    expect(none.outputs).toBe('ENOENT');
  }, 90_000);

  it('AC-4: egress reaches a granted host and nothing else, with the proxy as the only way out', async () => {
    const code = `${GET_VIA_PROXY}${DIRECT}
      return {
        allowed: await get('http://host.docker.internal:${allowed.port}/a'),
        blocked: await get('http://host.docker.internal:${blocked.port}/b'),
        otherHost: await get('http://example.invalid/'),
        metadata: await get('http://169.254.169.254/latest/meta-data/'),
        private: await get('http://10.0.0.1/'),
        loopback: await get('http://127.0.0.1:${allowed.port}/'),
        directAllowed: await direct('host.docker.internal', ${allowed.port}),
        directMetadata: await direct('169.254.169.254', 80),
        directPrivate: await direct('10.0.0.1', 80),
      };`;
    const r = await sandbox.run(step(code, { grants: { egressHosts: [`host.docker.internal:${allowed.port}`] } }), null, {});
    expect(r.exitReason, r.logs).toBe('ok');
    const o = r.outputs as Record<string, unknown>;
    expect(o.allowed).toEqual({ status: 200, body: 'allowed-body' });
    for (const k of ['blocked', 'otherHost', 'metadata', 'private', 'loopback']) expect(o[k], k).toMatchObject({ status: 403 });
    for (const k of ['directAllowed', 'directMetadata', 'directPrivate']) expect(o[k], k).not.toBe('connected');
    expect(allowed.hits).toEqual(['/a']);
    expect(blocked.hits).toEqual([]);
    expect(containers()).toBe('');
    expect(networks()).toBe('');
  }, 120_000);

  it('AC-4: with no granted host the container has no network at all', async () => {
    const code = `${DIRECT} return { proxy: process.env.HTTP_PROXY ?? null, host: await direct('host.docker.internal', ${allowed.port}), ip: await direct('1.1.1.1', 80) };`;
    const before = allowed.hits.length;
    const r = await sandbox.run(step(code), null, {});
    const o = r.outputs as { proxy: string | null; host: string; ip: string };
    expect(o.proxy).toBeNull();
    expect(o.host).not.toBe('connected');
    expect(o.ip).not.toBe('connected');
    expect(allowed.hits.length).toBe(before);
  }, 60_000);

  it('AC-5: a fork bomb stops at the process limit', async () => {
    const code = `const cp = await import('node:child_process');
      let spawned = 0, failed = 0;
      for (let i = 0; i < 200; i++) { try { const c = cp.spawn('sleep', ['20'], { stdio: 'ignore' }); c.on('error', () => { failed++; }); spawned++; } catch { failed++; } }
      await new Promise((r) => setTimeout(r, 1500));
      return { spawned, failed };`;
    const r = await sandbox.run(step(code, { limits: { processes: 24, wallMs: 20_000 } }), null, {});
    expect(r.exitReason, r.logs).toBe('ok');
    const o = r.outputs as { spawned: number; failed: number };
    expect(o.failed).toBeGreaterThan(100);
    expect(containers()).toBe('');
  }, 60_000);

  it('AC-6: a memory bomb is stopped by the memory limit', async () => {
    const r = await sandbox.run(step('const a = []; for (;;) a.push(Buffer.alloc(32 * 1024 * 1024, 1));', { limits: { memoryMb: 96, wallMs: 40_000 } }), null, {});
    expect(r.exitReason).toBe('memory');
    expect(containers()).toBe('');
  }, 60_000);

  it('AC-7: an infinite loop is killed at wallMs and no container is left', async () => {
    const r = await sandbox.run(step('for (;;) {}', { limits: { wallMs: 2_500 } }), null, {});
    expect(r.exitReason).toBe('timeout');
    expect(r.usage.ms).toBeLessThan(15_000);
    expect(containers()).toBe('');
  }, 60_000);

  it('AC-8: output past outputBytes ends the step with output-cap', async () => {
    const r = await sandbox.run(step('for (;;) console.log("x".repeat(1000));', { limits: { outputBytes: 20_000, wallMs: 30_000 } }), null, {});
    expect(r.exitReason).toBe('output-cap');
    expect(r.logs.length).toBeLessThanOrEqual(20_000);
    expect(containers()).toBe('');
  }, 60_000);

  it('AC-9, AC-10: only granted secrets are visible, and a printed one is redacted in the logs', async () => {
    process.env.ACC_TEST_HOST_SECRET = 'host-secret-value-424242';
    try {
      const r = await sandbox.run(step('console.log("token is", process.env.MY_TOKEN); return { env: process.env };'), null, { MY_TOKEN: 'plainsecretvalue99' });
      expect(r.exitReason, r.logs).toBe('ok');
      const env = (r.outputs as { env: Record<string, string> }).env;
      expect(env.MY_TOKEN).toBe('plainsecretvalue99');
      expect(Object.keys(env)).not.toContain('ACC_TEST_HOST_SECRET');
      expect(JSON.stringify(env)).not.toContain('host-secret-value-424242');
      expect(Object.keys(env).every((k) => ['ERZA_READ_PATHS', 'HOME', 'HOSTNAME', 'MY_TOKEN', 'NODE_VERSION', 'PATH', 'PWD', 'YARN_VERSION'].includes(k)), Object.keys(env).join(',')).toBe(true);
      expect(r.logs).not.toContain('plainsecretvalue99');
      expect(r.logs).toContain('••• hidden •••');
      expect(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('erza-code-'))).toEqual([]);
    } finally { delete process.env.ACC_TEST_HOST_SECRET; }
  }, 60_000);

  it('refuses a language it has no image for', async () => {
    const r = await sandbox.run(step('print(1)', { language: 'python' }), null, {});
    expect(r.exitReason).toBe('refused');
    expect(r.logs).toContain('Write the step in JavaScript');
  });
});
