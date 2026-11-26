import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IsolatedWorktree } from '../../../../contracts/api.ts';
import type { Audit } from '../../shared/audit.ts';
import type { Config } from '../../shared/config.ts';
import { HttpError } from '../../shared/http.ts';
import { slug } from '../../shared/text.ts';
import { ok, said, worktreeGit, type Git } from './git.ts';
import { cwdIn } from './names.ts';
import { carryUncommitted } from './uncommitted.ts';

export interface DisposableCopy { cwd: string; release: () => Promise<void> }
export interface CopyPlace { config: Config; git: Git; audit: Audit; dir: string; repo: string; projectId: string; projectName: string; projectPath: string }

const folderOf = (p: CopyPlace, kind: string) => {
  fs.mkdirSync(p.dir, { recursive: true });
  return path.join(p.dir, `${slug(p.projectName, p.config.isolationSlugChars) || 'project'}-${kind}-${randomUUID().slice(0, 8)}`);
};

const releaseOf = (p: CopyPlace, folder: string, left: string): DisposableCopy['release'] => async () => {
  const gone = ok(await p.git(p.repo, ['worktree', 'remove', '--force', folder]));
  p.audit({ actor: 'app', area: 'isolation', action: gone ? 'throwaway copy discarded' : 'throwaway copy left', projectId: p.projectId, detail: gone ? folder : left, outcome: gone ? 'removed' : 'left' });
};

// A detached copy at a run's branch, for a step that checks what was merged there; it is removed only when untouched, unless discard.
export async function runBranchCopy(p: CopyPlace, branch: string, discard: boolean): Promise<DisposableCopy | null> {
  const tip = await p.git(p.repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`]);
  if (!ok(tip)) return null;
  const folder = folderOf(p, 'check');
  const add = await p.git(p.repo, ['worktree', 'add', '--detach', folder, tip.stdout.trim()]);
  if (!ok(add)) throw new HttpError(`git could not make a copy of ${branch}: ${said(add)}`, 500);
  p.audit({ actor: 'app', area: 'isolation', action: 'run copy created', projectId: p.projectId, detail: `${branch} at ${tip.stdout.trim().slice(0, 12)}`, outcome: 'created' });
  if (discard) return { cwd: cwdIn(p.repo, folder, p.projectPath), release: releaseOf(p, folder, `${folder} could not be removed, so it is listed under orphaned copies`) };
  const release = async () => {
    if (!ok(await p.git(p.repo, ['worktree', 'remove', folder]))) p.audit({ actor: 'app', area: 'isolation', action: 'run copy left', projectId: p.projectId, detail: `${folder} holds changes, so it is listed under orphaned copies`, outcome: 'left' });
  };
  return { cwd: cwdIn(p.repo, folder, p.projectPath), release };
};

// A copy a read-only step may write into, deleted with whatever it wrote: the project, or a workflow item's own copy, as it stands now with its uncommitted files.
export async function throwawayCopy(p: CopyPlace, from?: IsolatedWorktree): Promise<DisposableCopy> {
  const git = from ? worktreeGit(p.config, from) : p.git;
  const source = from ? from.path : p.repo;
  const head = await git(source, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  if (!ok(head)) throw new HttpError(`${p.projectName} has no commit yet, and a throwaway copy starts from one. Commit once, then try again.`, 409);
  const folder = folderOf(p, 'readonly');
  const add = await p.git(p.repo, ['worktree', 'add', '--detach', folder, head.stdout.trim()]);
  if (!ok(add)) throw new HttpError(`git could not make the throwaway copy: ${said(add)}`, 500);
  const release = releaseOf(p, folder, `${folder} could not be removed, so it is listed under orphaned copies`);
  try { await carryUncommitted(git, p.config, source, folder); } catch (error) { await release(); throw error; }
  p.audit({ actor: 'app', area: 'isolation', action: 'throwaway copy created', projectId: p.projectId, detail: `${from ? from.branch : 'the project'} at ${head.stdout.trim().slice(0, 12)}`, outcome: 'created' });
  return { cwd: cwdIn(p.repo, folder, p.projectPath), release };
}
