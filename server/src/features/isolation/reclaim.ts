import fs from 'node:fs';
import type { IsolatedWorktree } from '../../../../contracts/api.ts';
import { ok, worktreeGit, type Git } from './git.ts';
import type { Config } from '../../shared/config.ts';

export type FinishedCheck = (w: IsolatedWorktree) => boolean | Promise<boolean>;

// null: nothing in the copy is lost by discarding it. Otherwise the reason it stays.
export async function keepReason(git: Git, config: Config, w: IsolatedWorktree, finished: FinishedCheck): Promise<string | null> {
  if (!(await finished(w))) return 'its session has not finished';
  if (!fs.existsSync(w.path)) return 'its folder is missing';
  const wt = worktreeGit(config, w);
  const [head, status, current] = await Promise.all([wt(w.path, ['rev-parse', 'HEAD']), wt(w.path, ['status', '--porcelain']), git(w.repo, ['rev-parse', '--abbrev-ref', 'HEAD'])]);
  if (!ok(head) || !ok(status)) return 'git could not read it';
  if (status.stdout.trim()) return 'it has uncommitted changes';
  const targets = [w.baseBranch, ok(current) && current.stdout.trim() !== 'HEAD' ? current.stdout.trim() : null].filter((b): b is string => !!b);
  for (const target of targets) {
    const inside = async (ref: string) => ok(await git(w.repo, ['merge-base', '--is-ancestor', ref, `refs/heads/${target}`]));
    if ((await inside(`refs/heads/${w.branch}`)) && (await inside(head.stdout.trim()))) return null;
  }
  return `${w.branch} holds commits that are not merged`;
}

// A workflow item's copy is over when the item's own run is (its runId); otherwise when its session is.
export function copyFinished(look: { runEnded: (runId: string) => Promise<boolean>; sessionEnded: (sessionId: string) => boolean }): FinishedCheck {
  return (w) => (w.runId ? look.runEnded(w.runId) : look.sessionEnded(w.sessionId));
}
