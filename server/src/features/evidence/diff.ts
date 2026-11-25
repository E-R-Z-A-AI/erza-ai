import type { Config } from '../../shared/config.ts';
import { readText, resolveInside } from '../../shared/paths.ts';
import { runProcess } from '../../shared/process.ts';

export interface AddedLine { path: string; line: number; text: string }
export interface WorkingDiff {
  stats: Map<string, { added: number; removed: number }>;
  untracked: Set<string>;
  // Changed files git reports only as "Binary files … differ": no line counts, no added text to scan.
  binary: Set<string>;
  added: AddedLine[];
  truncated: boolean;
}

const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)/;
const BINARY = /^Binary files (?:a\/.+|\/dev\/null) and b\/(.+) differ$/;

// Null when the folder is not a repository or has no commit to compare against.
export async function readWorkingDiff(config: Config, root: string, files: string[]): Promise<WorkingDiff | null> {
  if (!files.length) return { stats: new Map(), untracked: new Set(), binary: new Set(), added: [], truncated: false };
  const git = (args: string[]) => runProcess(config.git, ['--literal-pathspecs', '-c', 'core.quotepath=off', '-c', 'core.fsmonitor=false', ...args, '--', ...files], {
    cwd: root, timeoutMs: config.evidenceGitTimeoutMs, outputLimitChars: config.evidenceGitOutputChars,
  });
  const [diff, others] = await Promise.all([git(['diff', '--no-renames', '--relative', '-U0', '--no-color', 'HEAD']), git(['ls-files', '--others', '--exclude-standard'])]);
  if (diff.exitCode !== 0 || others.exitCode !== 0) return null;

  const result = parseDiff(diff.stdout, diff.truncated, new Set(others.stdout.split(/\r?\n/).filter(Boolean)));
  for (const path of result.untracked) {
    let body: string | null = null;
    try { body = readText(root, resolveInside(root, path), config.fileLimitChars); } catch { /* outside the project or unreadable */ }
    if (body === null || body.includes('\0')) continue;
    const lines = body.split(/\r?\n/);
    if (lines.at(-1) === '') lines.pop();
    result.stats.set(path, { added: lines.length, removed: 0 });
    lines.forEach((text, i) => result.added.push({ path, line: i + 1, text }));
  }
  return result;
}

// Reads `git diff -U0` output: line counts, binary files and the added lines, by file.
export function parseDiff(output: string, truncated: boolean, untracked: Set<string>): WorkingDiff {
  const result: WorkingDiff = { stats: new Map(), untracked, binary: new Set(), added: [], truncated };
  let file = '';
  let line = 0;
  // Between a file's diff line and its first hunk: only there is +++ a header, not an added line starting with ++.
  let header = false;
  for (const text of output.split(/\r?\n/)) {
    if (text.startsWith('diff ')) { header = true; file = ''; continue; }
    const binary = header ? BINARY.exec(text) : null;
    if (binary) { result.binary.add(binary[1]); continue; }
    if (header && text.startsWith('+++ ')) { file = text.startsWith('+++ b/') ? text.slice(6).replace(/\t$/, '') : ''; if (file) result.stats.set(file, { added: 0, removed: 0 }); continue; }
    const hunk = HUNK.exec(text);
    if (hunk) { header = false; line = Number(hunk[1]); continue; }
    if (header) continue;
    const stat = result.stats.get(file);
    if (!stat) continue;
    if (text.startsWith('+')) { stat.added++; result.added.push({ path: file, line: line++, text: text.slice(1) }); }
    else if (text.startsWith('-')) stat.removed++;
  }
  return result;
}
