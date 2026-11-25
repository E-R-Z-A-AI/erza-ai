import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Config } from '../../shared/config.ts';
import { runProcess, type ProcessResult } from '../../shared/process.ts';

export type Git = (cwd: string, args: string[], outputLimitChars?: number) => Promise<ProcessResult>;

// fsmonitor would let a repository's own git config run a program on every read.
export const gitRunner = (config: Config): Git => (cwd, args, outputLimitChars = config.isolationGitOutputChars) =>
  runProcess(config.git, ['-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', ...args], { cwd, timeoutMs: config.isolationGitTimeoutMs, outputLimitChars });

const sameDir = (a: string, b: string): boolean => {
  const norm = (p: string) => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
};

export function readGitdir(dir: string): string | null {
  try {
    const file = path.join(dir, '.git');
    if (!fs.lstatSync(file).isFile()) return null;
    const m = /^gitdir:\s*(.+?)\s*$/.exec(fs.readFileSync(file, 'utf8').split(/\r?\n/)[0] ?? '');
    return m ? path.resolve(dir, m[1]) : null;
  } catch { return null; }
}

// The agent can rewrite .git to point at a gitdir it wrote, whose config would run programs on the host.
export function gitdirProblem(dir: string, expected: string | undefined): string | null {
  if (!expected) return 'no gitdir was recorded when the copy was made';
  const found = readGitdir(dir);
  if (!found) return 'its .git is missing, is not a file, or is not a gitdir pointer';
  return sameDir(found, expected) ? null : `its .git now points at ${found}, not ${expected}`;
}

export const REFUSED = 'refused: ';

// Host git on a worktree an agent could write (the system gitconfig stays: it sets core.autocrlf, and the agent cannot write it): the gitdir is checked on every call, and nothing the worktree holds can run a program.
export function worktreeGit(config: Config, w: { path: string; gitdir?: string }): Git {
  const wanted = new Set(config.executorEnvAllow.map((n) => n.toUpperCase()));
  const base = Object.fromEntries(Object.entries(process.env).filter(([n, v]) => v !== undefined && wanted.has(n.toUpperCase())));
  const env = { ...base, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_PAGER: 'cat' };
  return async (cwd, args, outputLimitChars = config.isolationGitOutputChars) => {
    const problem = gitdirProblem(w.path, w.gitdir);
    if (problem) return { outcome: 'spawn-error', exitCode: null, stdout: '', stderr: '', durationMs: 0, truncated: false, error: `${REFUSED}git is not run in ${w.path}: ${problem}` };
    const hooks = path.join(config.executorDir, 'no-hooks');
    fs.mkdirSync(hooks, { recursive: true });
    const flags = ['core.quotepath=off', 'core.fsmonitor=false', `core.hooksPath=${hooks}`, 'core.pager=cat', 'core.sshCommand=', `core.attributesFile=${os.devNull}`, 'diff.ignoreSubmodules=all'];
    return runProcess(config.git, [...flags.flatMap((f) => ['-c', f]), ...args], { cwd, timeoutMs: config.isolationGitTimeoutMs, outputLimitChars, env });
  };
}

export const ok = (r: ProcessResult): boolean => r.outcome === 'exited' && r.exitCode === 0;

export const said = (r: ProcessResult): string => (r.outcome === 'timeout' ? 'git did not finish in time' : (r.stderr || r.stdout || r.error || r.outcome).trim().split(/\r?\n/).slice(0, 6).join(' '));
