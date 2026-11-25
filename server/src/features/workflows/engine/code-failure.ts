import fs from 'node:fs';
import path from 'node:path';

const ERROR_LINE = /^[A-Za-z]*(?:Error|Exception)\b.*$/m;

// Where a git worktree's .git file points; null when the path is not one.
function worktreeGitdir(dir: string): string | null {
  try {
    const file = path.join(dir, '.git');
    if (!fs.statSync(file).isFile()) return null;
    return /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(file, 'utf8'))?.[1]?.trim() ?? null;
  } catch { return null; }
}

function hints(logs: string, readPaths: readonly string[]): string[] {
  const out: string[] = [];
  if (/\brequire is not defined\b/.test(logs)) out.push("The code runs as an async function body, so use await import('node:fs') instead of require, and the granted read paths are listed in process.env.ERZA_READ_PATHS (JSON).");
  if (/\bgit\b/i.test(logs)) for (const p of readPaths) {
    const gitdir = worktreeGitdir(p);
    if (gitdir) out.push(`"${p}" is a git worktree: its .git file points at ${gitdir}, which is not inside the sandbox, so git cannot run there. Read the files directly, or grant a plain checkout.`);
  }
  return out;
}

export function codeFailure(exitReason: string, logs: string, readPaths: readonly string[] = []): string {
  const message = ERROR_LINE.exec(logs)?.[0]?.trim() ?? logs.slice(-500);
  const hint = hints(logs, readPaths).join(' ');
  return `The code step ended with ${exitReason}${message ? `: ${message}` : ''}${hint ? ` ${hint}` : ''}`;
}
