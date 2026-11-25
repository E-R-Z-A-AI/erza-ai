import { gitRunner } from '../../server/src/features/isolation/git.ts';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ActionRequest } from '../../server/src/features/executor/contract.ts';
import { contain, execute, minimalEnv } from '../../server/src/features/executor/runner.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';

const config = loadConfig({ ...isolatedEnv(tempDir('executor-runner')), ACC_EXECUTOR_TIMEOUT_MS: '20000' });
const base = { actionId: '00000000-0000-4000-8000-000000000001', sessionId: '00000000-0000-4000-8000-000000000002', projectId: 'p' } as const;

describe('containment', () => {
  it('keeps a path inside the root, links resolved, and refuses .., an absolute path elsewhere and a null byte', () => {
    const root = tempDir('executor-contain');
    const outside = tempDir('executor-contain-out');
    expect(contain(root, root, 'a/b.txt')).toBe(path.join(root, 'a', 'b.txt'));
    expect(contain(root, root, '../x')).toBeNull();
    expect(contain(root, root, path.join(outside, 'x'))).toBeNull();
    expect(contain(root, root, 'a\0b')).toBeNull();
    try { fs.symlinkSync(outside, path.join(root, 'link'), 'junction'); } catch { return; }
    expect(contain(root, root, 'link/new.txt')).toBeNull();
  });
});

describe('the environment of a command', () => {
  it('passes only the allowed names, whatever their case', () => {
    const env = minimalEnv({ Path: '/bin', GITHUB_TOKEN: 'ghp_x', ANTHROPIC_API_KEY: 'sk', HOME: '/h' }, ['PATH', 'HOME']);
    expect(Object.keys(env).sort()).toEqual(['HOME', 'Path']);
  });
});

describe('running an action in a worktree', () => {
  const run = (req: Record<string, unknown>, sandbox: string) => execute({ ...base, cwd: sandbox, ...req } as ActionRequest, sandbox, config, gitRunner(config));
  const script = (code: string) => `node -e "${code}"`;

  it('runs a command, reports its exit code and the changed files with their hashes, and keeps secrets out of its environment', async () => {
    const repo = plainRepo('executor-run');
    process.env.ACC_EXECUTOR_TEST_SECRET = 'hunter2';
    try {
      const r = await run({ kind: 'command', command: script("require('fs').writeFileSync('out.txt', process.env.ACC_EXECUTOR_TEST_SECRET || 'none')") }, repo);
      expect(r.exitCode).toBe(0);
      expect(r.filesChanged).toHaveLength(1);
      expect(r.filesChanged[0]).toMatchObject({ path: 'out.txt' });
      expect(r.filesChanged[0].sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(fs.readFileSync(path.join(repo, 'out.txt'), 'utf8')).toBe('none');
    } finally { delete process.env.ACC_EXECUTOR_TEST_SECRET; }
  });

  it('reports a failing command and a deleted file', async () => {
    const repo = plainRepo('executor-fail');
    const r = await run({ kind: 'command', command: script("require('fs').rmSync('README.md'); process.exit(3)") }, repo);
    expect(r.exitCode).toBe(3);
    expect(r.filesChanged).toEqual([{ path: 'README.md', sha256: null }]);
  });

  it('refuses a working folder outside the root even when the policy was bypassed', async () => {
    const repo = plainRepo('executor-cwd');
    const r = await execute({ ...base, kind: 'command', command: 'echo hi', cwd: path.dirname(repo) }, repo, config, gitRunner(config));
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toMatch(/outside/);
  });

  it('writes and edits only inside the root', async () => {
    const repo = plainRepo('executor-write');
    expect((await run({ kind: 'write', path: 'notes/a.txt', content: 'one two' }, repo)).filesChanged[0]).toMatchObject({ path: 'notes/a.txt' });
    expect((await run({ kind: 'edit', path: 'notes/a.txt', search: 'two', replace: '2' }, repo)).exitCode).toBe(0);
    expect(fs.readFileSync(path.join(repo, 'notes/a.txt'), 'utf8')).toBe('one 2');
    expect((await run({ kind: 'edit', path: 'notes/a.txt', search: 'absent', replace: 'x' }, repo)).exitCode).toBe(1);
    const escaped = await run({ kind: 'write', path: '../outside.txt', content: 'x' }, repo);
    expect(escaped.exitCode).toBe(1);
    expect(fs.existsSync(path.join(path.dirname(repo), 'outside.txt'))).toBe(false);
  });

  it('refuses an edit whose text occurs twice', async () => {
    const repo = plainRepo('executor-twice');
    await run({ kind: 'write', path: 'a.txt', content: 'x x' }, repo);
    const r = await run({ kind: 'edit', path: 'a.txt', search: 'x', replace: 'y' }, repo);
    expect(r.exitCode).toBe(1);
    expect(r.stderr).toMatch(/more than once/);
  });
});
