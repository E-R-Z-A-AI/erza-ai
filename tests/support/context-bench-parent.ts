import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { questionOf } from './context-bench-truth.ts';

export interface Change { status: string; path: string }
export interface ParentCase { id: string; date: string; parent: string; question: string; changed: Change[] }

const FILE_TYPES = 'ts|tsx|js|jsx|mjs|cjs|json|md|css|html|yml|yaml|toml|cs|csproj|sln|ps1|py|sh|sql|txt|cfg|ini|xml|lock|env';
const PATH_LIKE = new RegExp(`(?:[\\w@.-]+[/\\\\])+[\\w@.-]*\\.\\w{1,5}\\b|\\b[\\w@-]+(?:\\.[\\w-]+)*\\.(?:${FILE_TYPES})\\b`, 'gi');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bare = (p: string) => p.replace(/\.[^./]+$/, '');

// The question without the files the commit changed, and without anything that looks like a file path or name:
// a message that names its files would hand word search the answer.
export function stripNamedFiles(query: string, changed: string[]): string {
  const known = new Set<string>();
  for (const p of changed) {
    const posix = p.replace(/\\/g, '/');
    known.add(posix);
    known.add(path.posix.basename(posix));
    if (posix.includes('/')) known.add(bare(posix));
  }
  const names = [...known].sort((a, b) => b.length - a.length).map(escape);
  let text = query;
  if (names.length) text = text.replace(new RegExp(`(?<![\\w-])(?:${names.join('|')})(?![\\w-])`, 'gi'), ' ');
  text = text.replace(PATH_LIKE, ' ');
  return text.split('\n').map((l) => l.replace(/`\s*`/g, ' ').replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}

export const wordCount = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;

// Commits whose question is usable, that have a parent, change at most maxFiles files and change at least one
// that already existed (an added file cannot be found in the parent). Oldest first.
export function parentCases(repo: string, commits: number, maxFiles: number): ParentCase[] {
  const log = execFileSync('git', ['-c', 'core.quotepath=off', '-C', repo, 'log', '--no-merges', '-n', String(commits), '--no-renames', '--format=%x1e%H%x1f%P%x1f%cI%x1f%s%x1f%b%x1f', '--name-status'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const cases: ParentCase[] = [];
  for (const chunk of log.split('\x1e').slice(1)) {
    const [id, parents, date, subject, body, rest] = chunk.split('\x1f');
    const parent = parents.trim().split(' ')[0];
    const question = questionOf(subject, body);
    const changed = rest.split('\n').map((l) => l.split('\t')).filter((p) => p.length === 2 && p[0].trim()).map(([status, file]) => ({ status: status.trim(), path: file.trim() }));
    if (!parent || !question || changed.length > maxFiles || !changed.some((c) => c.status !== 'A')) continue;
    cases.push({ id, date, parent, question, changed });
  }
  return cases.sort((a, b) => a.date.localeCompare(b.date));
}

// One scratch clone (sharing the source's objects, never writing to it) moved from parent to parent. Git rewrites
// only the files that differ, so the index sync that follows each move reads only those.
export class ParentCheckout {
  readonly dir: string;
  moves = 0;
  ms = 0;
  at: string | null = null;

  constructor(source: string, dir: string) {
    this.dir = dir;
    execFileSync('git', ['-c', 'core.longpaths=true', 'clone', '--quiet', '--shared', '--no-checkout', source, dir], { stdio: ['ignore', 'ignore', 'pipe'] });
  }

  moveTo(commit: string): boolean {
    if (this.at === commit) return false;
    const t = performance.now();
    execFileSync('git', ['-c', 'core.longpaths=true', '-C', this.dir, 'checkout', '--quiet', '--force', '--detach', commit], { stdio: ['ignore', 'ignore', 'pipe'] });
    this.ms += performance.now() - t;
    this.moves++;
    this.at = commit;
    return true;
  }

  sizeOf = (file: string): number => { try { return fs.statSync(path.join(this.dir, file)).size; } catch { return 0; } };

  dispose(): void { fs.rmSync(this.dir, { recursive: true, force: true }); }
}
