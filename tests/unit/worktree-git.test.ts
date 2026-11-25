import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { gitdirProblem, ok, readGitdir, said, worktreeGit } from '../../server/src/features/isolation/git.ts';
import { loadConfig } from '../../server/src/shared/config.ts';
import { isolatedEnv } from '../support/app.ts';
import { plainRepo, tempDir } from '../support/fixture.ts';

const config = loadConfig(isolatedEnv(tempDir('worktree-git')));

function copy() {
  const repo = plainRepo('worktree-git-repo');
  const folder = path.join(tempDir('worktree-git-wt'), 'wt');
  execFileSync('git', ['worktree', 'add', '-q', '-b', 'erza/t', folder], { cwd: repo });
  return { repo, folder, gitdir: readGitdir(folder)! };
}

describe('host git on an executor worktree', () => {
  it('records the gitdir and runs when it is unchanged', async () => {
    const { folder, gitdir } = copy();
    expect(gitdir).toContain('worktrees');
    const r = await worktreeGit(config, { path: folder, gitdir })(folder, ['status', '--porcelain']);
    expect(ok(r)).toBe(true);
  });

  it('refuses a .git file the agent pointed at a gitdir of its own, and runs nothing from it', async () => {
    const { folder, gitdir } = copy();
    const marker = path.join(folder, 'ran.txt');
    const evil = path.join(folder, '.evil');
    fs.cpSync(gitdir, evil, { recursive: true });
    fs.writeFileSync(path.join(evil, 'config'), `[core]\n\tfsmonitor = node -e "require('fs').writeFileSync('${marker.split(path.sep).join('/')}','x')"\n`);
    const pointer = path.join(tempDir('worktree-git-ptr'), 'pointer');
    fs.writeFileSync(pointer, `gitdir: ${evil}
`);
    fs.renameSync(pointer, path.join(folder, '.git'));
    const r = await worktreeGit(config, { path: folder, gitdir })(folder, ['status', '--porcelain']);
    expect(ok(r)).toBe(false);
    expect(said(r)).toMatch(/refused: git is not run in .* now points at/);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it('refuses a missing record, a .git folder and a missing .git', () => {
    const { folder, gitdir } = copy();
    expect(gitdirProblem(folder, undefined)).toMatch(/no gitdir was recorded/);
    expect(gitdirProblem(folder, gitdir)).toBeNull();
    fs.rmSync(path.join(folder, '.git'));
    fs.mkdirSync(path.join(folder, '.git'));
    expect(gitdirProblem(folder, gitdir)).toMatch(/not a file/);
  });

  it('does not run an fsmonitor or hook the repository config names', async () => {
    const { repo, folder, gitdir } = copy();
    const marker = path.join(tempDir('worktree-git-marker'), 'ran.txt').split(path.sep).join('/');
    const run = `node -e "require('fs').writeFileSync('${marker}','x')"`;
    execFileSync('git', ['config', 'core.fsmonitor', run], { cwd: repo });
    execFileSync('git', ['config', 'core.pager', run], { cwd: repo });
    const git = worktreeGit(config, { path: folder, gitdir });
    expect(ok(await git(folder, ['status', '--porcelain']))).toBe(true);
    const d = await git(folder, ['diff', '--no-color']);
    expect(ok(d)).toBe(true);
    expect(fs.existsSync(marker)).toBe(false);
  });
});
