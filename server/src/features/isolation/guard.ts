import type { Config } from '../../shared/config.ts';
import { gitRunner, ok } from './git.ts';

// Files among `paths` that a branch changed since it left the repository's current branch; null when git cannot tell.
export function changedSinceBase(config: Config): (repo: string, branch: string, paths: string[]) => Promise<string[] | null> {
  const git = gitRunner(config);
  return async (repo, branch, paths) => {
    const base = await git(repo, ['merge-base', 'HEAD', `refs/heads/${branch}`]);
    if (!ok(base)) return null;
    const diff = await git(repo, ['diff', '--name-only', base.stdout.trim(), `refs/heads/${branch}`, '--', ...paths]);
    return ok(diff) ? diff.stdout.split(/\r?\n/).filter(Boolean) : null;
  };
}
