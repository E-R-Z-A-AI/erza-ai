import { git, gitConfigSets } from './command-segments.ts';
import type { Rule } from './danger-rules.ts';

const PUSH_VALUED = new Set(['-o', '--push-option', '--receive-pack', '--exec', '--signed']);
const MAIN = /:(refs\/heads\/)?(main|master)$/;
const REDIRECTS = /^(remote\..*\.(push)?url|url\..*\.(push)?insteadof)$/i;

// Remote and refspecs of a push: its plain words, without the values of options that take one.
function pushWords(rest: string[]): string[] {
  const words: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (PUSH_VALUED.has(rest[i])) { i++; continue; }
    if (!rest[i].startsWith('-')) words.push(rest[i]);
  }
  return words;
}

// What a worktree shares with the real repository: remotes, refs and history the session's own branch does not own.
export const GIT_RULES: Rule[] = [
  { reason: 'pushes somewhere other than origin', segment: git('push', (r) => { const [remote] = pushWords(r); return (!!remote && remote !== 'origin') || r.some((a) => /^--repo(=|$)/.test(a)); }) },
  { reason: 'pushes straight to main', segment: git('push', (r) => pushWords(r).slice(1).some((a) => MAIN.test(a))) },
  { reason: 'changes where git sends your code', segment: (s) => git('remote', (r) => ['add', 'set-url'].includes(r.find((a) => !a.startsWith('-')) ?? ''))(s) || gitConfigSets(s).some((p) => REDIRECTS.test(p.split('=')[0])) },
  { reason: 'moves a branch or ref directly', segment: git('update-ref', () => true) },
  { reason: 'discards git history or worktrees', segment: (s) => git('reflog', (r) => r[0] === 'expire' || r[0] === 'delete')(s)
    || git('gc', (r) => r.some((a) => /^--prune/.test(a)))(s) || git('worktree', (r) => ['remove', 'prune'].includes(r[0]) && (r[0] === 'prune' || r.some((a) => a === '-f' || a === '--force')))(s) },
];
