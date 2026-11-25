import type { GitState } from '../../../../contracts/api.ts';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { gitStamp } from '../../shared/git-stamp.ts';
import { runProcess } from '../../shared/process.ts';
import { countPerf } from '../../shared/perf-counters.ts';

async function git(config: Config, cwd: string, args: string[]) {
  // fsmonitor would let a repository's own git config run a program on every status read.
  return runProcess(config.git, ['-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', ...args], { cwd, timeoutMs: config.projectGitTimeoutMs, outputLimitChars: config.projectGitOutputChars });
}

interface Held { at: number; stamp: string | null; root: string | null; state: Promise<GitState> }
const recent = new Map<string, Held>();

// Several screens ask for the same folder within moments of each other; they share one read. A watched folder's read
// is kept until its stamp moves or gitMaxAgeMs passes; a change inside a folder the walk skips waits for the max age.
export function readGitState(config: Config, folder: string): Promise<GitState> {
  const hit = recent.get(folder);
  const now = Date.now();
  if (hit && now - hit.at < config.gitCacheMs) return hit.state;
  // Taken before the read, so a change made during it moves the stamp for the next one.
  const stamp = gitStamp(folder, hit?.root ?? null);
  if (hit && stamp !== null && hit.stamp === stamp && now - hit.at < config.gitMaxAgeMs) return hit.state;
  const held: Held = { at: now, stamp, root: hit?.root ?? null, state: readNow(config, folder) };
  recent.set(folder, held);
  // A project inside a repository is stamped from the repository's .git, known only after the first read; until then by time.
  void held.state.then((s) => { if (s.root && path.resolve(s.root) !== path.resolve(held.root ?? folder)) { held.root = s.root; held.stamp = null; } }, () => {});
  return held.state;
}

async function readNow(config: Config, folder: string): Promise<GitState> {
  countPerf('git-read');
  const top = await git(config, folder, ['rev-parse', '--show-toplevel']);
  if (top.outcome === 'not-found') return { isRepository: false, root: null, branch: null, head: null, changedFiles: null, error: `git not found ('${config.git}')` };
  if (top.exitCode !== 0) return { isRepository: false, root: null, branch: null, head: null, changedFiles: null };
  const [branch, head, status] = await Promise.all([
    git(config, folder, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(config, folder, ['log', '-1', '--format=%h%x1f%s%x1f%cI']),
    git(config, folder, ['status', '--porcelain']),
  ]);
  const [hash, subject, date] = head.exitCode === 0 ? head.stdout.trim().split('\x1f') : [];
  return {
    isRepository: true,
    root: top.stdout.trim(),
    branch: branch.exitCode === 0 ? branch.stdout.trim() : null,
    head: hash ? { hash, subject: subject ?? '', date: date ?? '' } : null,
    changedFiles: status.exitCode === 0 ? status.stdout.split('\n').filter(Boolean).length : null,
  };
}

export interface GitIdentity { rootCommit: string | null; remote: string | null }
const identities = new Map<string, Promise<GitIdentity>>();

// What makes two folders the same repository: the first commit, or where it was cloned from. Neither changes, so one read each.
export function readGitIdentity(config: Config, folder: string): Promise<GitIdentity> {
  const hit = identities.get(folder);
  if (hit) return hit;
  const read = (async () => {
    const [roots, remote] = await Promise.all([git(config, folder, ['rev-list', '--max-parents=0', 'HEAD']), git(config, folder, ['config', '--get', 'remote.origin.url'])]);
    const root = roots.exitCode === 0 ? roots.stdout.split('\n').map((l) => l.trim()).filter(Boolean).sort()[0] : undefined;
    return { rootCommit: root ?? null, remote: remote.exitCode === 0 && remote.stdout.trim() ? remote.stdout.trim().toLowerCase().replace(/\.git$/, '') : null };
  })();
  identities.set(folder, read);
  return read;
}
