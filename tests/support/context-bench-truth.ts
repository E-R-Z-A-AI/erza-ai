import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface Case { id: string; date: string; query: string; relevant: string[] }

const NOISE = /^(?:wip|merge|revert|bump|release|initial commit|v?\d+\.\d+)/i;
const TRAILER = /^(?:(?:co-authored|signed-off|reviewed)-by|change-id):|generated\s+with/i;

export function questionOf(subject: string, body: string): string | null {
  const head = subject.trim();
  if (head.length < 15 || head.split(/\s+/).length < 3 || NOISE.test(head)) return null;
  const text = body.split('\n').filter((l) => !TRAILER.test(l.trim())).join('\n').trim();
  return text ? `${head}\n${text}` : head;
}

// Ground truth from history: a commit's subject and body are the question, the files it changed that still exist
// and are indexed are the answer. Commits touching more than maxFiles such files say too little about any one.
export function casesFromHistory(repo: string, tree: string, commits: number, maxFiles: number, indexed: Set<string>): Case[] {
  const log = execFileSync('git', ['-c', 'core.quotepath=off', '-C', repo, 'log', '--no-merges', '-n', String(commits), '--format=%x1e%H%x1f%cI%x1f%s%x1f%b%x1f', '--name-only'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const cases: Case[] = [];
  for (const chunk of log.split('\x1e').slice(1)) {
    const [id, date, subject, body, names] = chunk.split('\x1f');
    const query = questionOf(subject, body);
    if (!query) continue;
    const changed = names.split('\n').map((n) => n.trim()).filter((n) => n && fs.existsSync(path.join(tree, n)));
    const relevant = changed.filter((n) => indexed.has(n));
    if (!relevant.length || changed.length > maxFiles) continue;
    cases.push({ id, date, query, relevant });
  }
  return cases.sort((a, b) => a.date.localeCompare(b.date));
}

// Older half to tune on, newer half held out; the index is the current tree, nearer the newer half.
export function splitByDate(cases: Case[]): { tuning: Case[]; heldOut: Case[] } {
  const half = Math.floor(cases.length / 2);
  return { tuning: cases.slice(0, half), heldOut: cases.slice(half) };
}
