import { gitRunner } from '../../server/src/features/isolation/git.ts';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ActionRequest } from '../../server/src/features/executor/contract.ts';
import { decide, type PolicyPorts } from '../../server/src/features/executor/policy.ts';
import { contain, execute } from '../../server/src/features/executor/runner.ts';
import { sandboxedCommand } from '../../server/src/features/executor/sandbox.ts';
import { containerCwd, dockerRunArgs, type SandboxRun } from '../../server/src/features/executor/sandbox-args.ts';
import { sandboxCheck } from '../../server/src/features/lifecycle/checks.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';

const worktree = path.resolve('/tmp/erza-wt');
const run: SandboxRun = {
  image: 'node:24-slim', name: 'erza-1', worktree, cwd: path.join(worktree, 'src'), mountPath: '/work', network: 'none', user: '65534:65534',
  pidsLimit: 256, memory: '512m', cpus: '1', tmpSize: '64m', env: { LANG: 'C' }, shell: ['sh', '-c'], command: 'ls',
};
const pair = (args: string[], flag: string) => args[args.indexOf(flag) + 1];

describe('the docker argument builder', () => {
  const args = dockerRunArgs(run);

  it('applies every hardening flag', () => {
    expect(args.slice(0, 2)).toEqual(['run', '--rm']);
    expect(pair(args, '--network')).toBe('none');
    expect(pair(args, '--user')).toBe('65534:65534');
    expect(pair(args, '--cap-drop')).toBe('ALL');
    expect(pair(args, '--security-opt')).toBe('no-new-privileges');
    expect(pair(args, '--pids-limit')).toBe('256');
    expect(pair(args, '--memory')).toBe('512m');
    expect(pair(args, '--cpus')).toBe('1');
    expect(args).toContain('--read-only');
    expect(pair(args, '--tmpfs')).toMatch(/^\/tmp:rw,noexec,nosuid,size=64m$/);
  });

  it('mounts the worktree and nothing else, and starts in the matching folder', () => {
    expect(args.filter((a) => a === '--mount' || a === '-v' || a === '--volume' || a.startsWith('--volumes-from'))).toEqual(['--mount']);
    expect(pair(args, '--mount')).toBe(`type=bind,src=${worktree},dst=/work`);
    expect(args).not.toContain('--privileged');
    expect(pair(args, '--workdir')).toBe('/work/src');
  });

  it('ends with the image, the shell and the command, so nothing can be injected before them', () => {
    expect(args.slice(-4)).toEqual(['node:24-slim', 'sh', '-c', 'ls']);
  });

  it('passes only the allowed environment', () => {
    const vars = args.flatMap((a, i) => (a === '--env' ? [args[i + 1]] : []));
    expect(vars.sort()).toEqual(['HOME=/tmp', 'LANG=C']);
  });

  it('refuses a cwd outside the worktree and a path that would add mount options', () => {
    expect(() => containerCwd(worktree, path.dirname(worktree), '/work')).toThrow();
    expect(() => dockerRunArgs({ ...run, worktree: '/a,b', cwd: '/a,b' })).toThrow(/comma/);
  });
});

describe('the sandboxed command', () => {
  it('reads the settings and leaks no ERZA or provider variable', () => {
    process.env.ACC_TOKEN_TEST = 'secret-1';
    process.env.ANTHROPIC_API_KEY = 'secret-2';
    try {
      const config = loadConfig({ ...isolatedEnv(tempDir('sandbox-args')),  ACC_EXECUTOR_SANDBOX: 'docker', ACC_EXECUTOR_SANDBOX_NETWORK: 'bridge', ACC_EXECUTOR_SANDBOX_IMAGE: 'img:1'  });
      const { program, args } = sandboxedCommand(config, 'n', worktree, worktree, 'echo hi');
      expect(program).toBe('docker');
      expect(pair(args, '--network')).toBe('bridge');
      expect(args).toContain('img:1');
      expect(args.join(' ')).not.toMatch(/secret-|ACC_|API_KEY/);
    } finally { delete process.env.ACC_TOKEN_TEST; delete process.env.ANTHROPIC_API_KEY; }
  });
});

describe('the policy gate for the OS sandbox', () => {
  const sandbox = tempDir('sandbox-policy');
  const ports = (isolation: PolicyPorts['isolation'], readOnly = false): PolicyPorts => ({
    sandbox, isolation, unattended: true, readOnly, contain, screen: () => null, sensitive: () => false, data: () => null, sink: () => null, risk: [],
  });
  const base = { actionId: 'a', sessionId: 's', projectId: 'p', cwd: sandbox } as const;
  const cmd: ActionRequest = { ...base, kind: 'command', command: 'echo hi' };
  const write: ActionRequest = { ...base, kind: 'write', path: 'a.txt', content: 'x' };

  it('refuses a command and a write when the sandbox is off, saying why', () => {
    for (const req of [cmd, write]) {
      const d = decide(req, ports({ mode: 'none', problem: null }));
      expect(d.decision).toBe('deny');
      expect(d.reasons.join(' ')).toMatch(/ACC_EXECUTOR_SANDBOX=docker/);
    }
  });

  it('refuses when docker is on but unhealthy, with the health reason', () => {
    const d = decide(cmd, ports({ mode: 'docker', problem: 'Docker is not reachable' }));
    expect(d.decision).toBe('deny');
    expect(d.reasons.join(' ')).toMatch(/not usable: Docker is not reachable/);
  });

  it('allows when docker is on and healthy', () => {
    expect(decide(cmd, ports({ mode: 'docker', problem: null })).decision).toBe('allow-in-sandbox');
  });
});

describe('the write path guard', () => {
  it('refuses a write or edit that leaves the worktree by .., an absolute path or a link', async () => {
    const repo = plainRepo('sandbox-guard');
    const outside = tempDir('sandbox-guard-out');
    const config = loadConfig(isolatedEnv(tempDir('sandbox-guard-cfg')));
    const base = { actionId: 'a', sessionId: 's', projectId: 'p', cwd: repo } as const;
    const paths = ['../x.txt', path.join(outside, 'x.txt')];
    try { fs.symlinkSync(outside, path.join(repo, 'link'), 'junction'); paths.push('link/x.txt'); } catch { /* no link rights here */ }
    for (const p of paths) {
      expect((await execute({ ...base, kind: 'write', path: p, content: 'x' }, repo, config, gitRunner(config))).exitCode).toBe(1);
      expect((await execute({ ...base, kind: 'edit', path: p, search: 'a', replace: 'b' }, repo, config, gitRunner(config))).exitCode).toBe(1);
    }
    expect(fs.existsSync(path.join(outside, 'x.txt'))).toBe(false);
  });
});

describe('the doctor check', () => {
  const on = () => loadConfig({ ...isolatedEnv(tempDir('sandbox-doctor')), ACC_EXECUTOR_SANDBOX: 'docker' });

  it('is skipped when the sandbox is off', async () => {
    expect((await sandboxCheck(loadConfig(isolatedEnv(tempDir('sandbox-doctor-off'))))).state).toBe('skip');
  });

  it('passes when docker answers and the image is there', async () => {
    expect((await sandboxCheck(on(), async () => null)).state).toBe('pass');
  });

  it('warns with the reason when it does not', async () => {
    const r = await sandboxCheck(on(), async () => 'Docker is not reachable');
    expect(r.state).toBe('warn');
    expect(r.detail).toMatch(/not reachable/);
  });
});
