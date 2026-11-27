import type { Config } from '../../shared/config.ts';
import { gitRunner } from './git.ts';

// Commits exactly the named files from a detached run copy onto the run branch it was cut from; null when done, else why not.
export function keepEvidence(config: Config): (repo: string, copy: string, branch: string, files: string[], message: string) => Promise<string | null> {
  const git = gitRunner(config);
  const said = (r: { stderr: string; stdout: string; error?: string }) => (r.stderr || r.stdout || r.error || 'failed').trim().split(/\r?\n/).slice(-3).join(' ');
  return async (repo, copy, branch, files, message) => {
    const ref = `refs/heads/${branch}`;
    const tip = await git(copy, ['rev-parse', 'HEAD']);
    const now = await git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (tip.exitCode !== 0 || now.exitCode !== 0 || tip.stdout.trim() !== now.stdout.trim()) return 'the run branch moved while the check ran';
    const open = await git(repo, ['worktree', 'list', '--porcelain']);
    if (open.exitCode !== 0 || open.stdout.split(/\r?\n/).includes(`branch ${ref}`)) return 'the run branch is checked out somewhere, so it is left alone';
    const added = await git(copy, ['add', '--', ...files]);
    if (added.exitCode !== 0) return said(added);
    const staged = await git(copy, ['diff', '--cached', '--name-only']);
    const names = staged.stdout.split(/\r?\n/).filter(Boolean);
    if (staged.exitCode !== 0 || !names.length || names.some((n) => !files.includes(n))) return 'nothing to keep, or more than the evidence file was staged';
    const made = await git(copy, ['commit', '-q', '--no-verify', '-m', message]);
    if (made.exitCode !== 0) return said(made);
    const head = await git(copy, ['rev-parse', 'HEAD']);
    const moved = await git(repo, ['update-ref', ref, head.stdout.trim(), tip.stdout.trim()]);
    return moved.exitCode === 0 ? null : said(moved);
  };
}
