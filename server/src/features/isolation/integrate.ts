import type { Config } from '../../shared/config.ts';
import { gitRunner, ok, said, type Git } from './git.ts';

export type IntegrateMode = 'check' | 'merge' | 'undo';
export interface IntegrateResult { outcome: 'clean' | 'merged' | 'conflict' | 'undone'; files: string[] }

const lines = (s: string) => s.split(/\r?\n/).filter(Boolean);
const mergeSubject = (branch: string, into: string) => `Merge ${branch} into ${into}`;
const revertSubject = (branch: string, into: string) => `Revert the merge of ${branch} into ${into}`;

// Whether a branch's work is in a run's branch now: contained, and not backed out by a later undo.
export function integratedIn(config: Config): (repo: string, into: string, branch: string) => Promise<boolean> {
  const git: Git = gitRunner(config);
  return async (repo, into, branch) => {
    const [base, theirs] = await Promise.all([into, branch].map((n) => git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${n}^{commit}`])));
    if (!ok(base) || !ok(theirs) || !ok(await git(repo, ['merge-base', '--is-ancestor', theirs.stdout.trim(), base.stdout.trim()]))) return false;
    const log = await git(repo, ['log', '--first-parent', '--format=%s', base.stdout.trim()]);
    if (!ok(log)) return false;
    return lines(log.stdout).find((s) => s === mergeSubject(branch, into) || s === revertSubject(branch, into)) !== revertSubject(branch, into);
  };
}

// Merges one branch into a run's branch with plumbing only (merge-tree, commit-tree, update-ref with the old value),
// so no checkout or index is touched. Nothing here forces, resets or pushes.
export function integrator(config: Config): (repo: string, into: string, branch: string, mode: IntegrateMode) => Promise<IntegrateResult> {
  const git: Git = gitRunner(config);
  const must = async (repo: string, args: string[], what: string): Promise<string> => {
    const r = await git(repo, args);
    if (!ok(r)) throw new Error(`git could not ${what}: ${said(r)}. Nothing was changed.`);
    return r.stdout.trim();
  };
  const tip = (repo: string, name: string) => must(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}^{commit}`], `find the branch ${name}`);
  const move = (repo: string, into: string, next: string, old: string) => must(repo, ['update-ref', `refs/heads/${into}`, next, old], `move ${into}`);
  const changed = async (repo: string, a: string, b: string) => lines(await must(repo, ['diff', '--name-only', a, b], 'list the changed files'));

  return async (repo, into, branch, mode) => {
    for (const name of [into, branch]) if (!ok(await git(repo, ['check-ref-format', '--branch', name]))) throw new Error(`${name} is not a branch name.`);
    const head = await git(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (!ok(head) || head.stdout.trim() === into) throw new Error(`The project's checkout is on ${into} or cannot be read, so the run's branch is not changed.`);
    const base = await tip(repo, into);
    const theirs = await tip(repo, branch);
    if (mode === 'undo') {
      for (const m of lines(await must(repo, ['rev-list', '--first-parent', '--merges', base], 'read the run\'s branch'))) {
        const [first, second] = lines(await must(repo, ['rev-parse', `${m}^1`, `${m}^2`], 'read a merge'));
        if (!ok(await git(repo, ['merge-base', '--is-ancestor', second, theirs]))) continue;
        const back = await git(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '--merge-base', m, base, first]);
        if (back.exitCode === 1) return { outcome: 'conflict', files: lines(back.stdout).slice(1) };
        if (!ok(back)) throw new Error(`git could not back the merge out: ${said(back)}. Nothing was changed.`);
        const commit = await must(repo, ['commit-tree', lines(back.stdout)[0], '-p', base, '-m', revertSubject(branch, into)], 'write the revert commit');
        await move(repo, into, commit, base);
        return { outcome: 'undone', files: await changed(repo, base, commit) };
      }
      throw new Error(`${branch} was never merged into ${into}, so there is nothing to undo.`);
    }
    const check = await git(repo, ['merge-tree', '--write-tree', '--name-only', '--no-messages', base, theirs]);
    if (check.exitCode === 1) return { outcome: 'conflict', files: lines(check.stdout).slice(1) };
    if (!ok(check)) throw new Error(`git could not check the merge (${said(check)}); git 2.40 or later is needed. Nothing was changed.`);
    if (mode === 'check') return { outcome: 'clean', files: await changed(repo, base, lines(check.stdout)[0]) };
    if (ok(await git(repo, ['merge-base', '--is-ancestor', theirs, base]))) return { outcome: 'merged', files: [] };
    const commit = await must(repo, ['commit-tree', lines(check.stdout)[0], '-p', base, '-p', theirs, '-m', mergeSubject(branch, into)], 'write the merge commit');
    await move(repo, into, commit, base);
    return { outcome: 'merged', files: await changed(repo, base, commit) };
  };
}
