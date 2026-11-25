import fs from 'node:fs';
import path from 'node:path';

const FULL = /^[0-9a-f]{40,64}$/;
const read = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return null; } };

// A worktree's .git is a file naming its own git folder, whose "commondir" holds the shared refs.
function gitDirs(folder: string): { gitDir: string; common: string } | null {
  let top = path.resolve(folder);
  let dot = path.join(top, '.git');
  let stat: fs.Stats | null = null;
  for (;;) {
    try { stat = fs.statSync(dot); break; } catch { /* look in the parent, as git does */ }
    const up = path.dirname(top);
    if (up === top) return null;
    top = up;
    dot = path.join(top, '.git');
  }
  let gitDir = dot;
  if (stat.isFile()) {
    const pointer = /^gitdir:\s*(.+)$/m.exec(read(dot) ?? '');
    if (!pointer) return null;
    gitDir = path.resolve(top, pointer[1].trim());
  }
  const shared = read(path.join(gitDir, 'commondir'));
  return { gitDir, common: shared ? path.resolve(gitDir, shared) : gitDir };
}

function refSha(common: string, gitDir: string, ref: string): string | null {
  for (const dir of [gitDir, common]) {
    const loose = read(path.join(dir, ...ref.split('/')));
    if (loose && FULL.test(loose)) return loose;
  }
  const packed = read(path.join(common, 'packed-refs'));
  if (!packed) return null;
  for (const line of packed.split('\n')) {
    const [sha, name] = line.trim().split(' ');
    if (name === ref && FULL.test(sha)) return sha;
  }
  return null;
}

// Where HEAD points, read from git's own files so watching a folder starts no process; null for a folder that is no repository or has no commit yet.
export function readHeadSha(folder: string): string | null {
  const dirs = gitDirs(folder);
  if (!dirs) return null;
  const head = read(path.join(dirs.gitDir, 'HEAD'));
  if (!head) return null;
  if (FULL.test(head)) return head;
  const ref = /^ref:\s*(\S+)/.exec(head)?.[1];
  return ref ? refSha(dirs.common, dirs.gitDir, ref) : null;
}
