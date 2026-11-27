import fs from 'node:fs';
import path from 'node:path';

const GITFILE = /^gitdir:\s*(.+?)\s*$/;

export function workFolderProblem(root: string): string | null {
  let stat: fs.Stats;
  try { stat = fs.statSync(root); } catch { return `it does not exist. If it was a separate copy, it was deleted or moved: start the work again so ERZA makes a new one.`; }
  if (!stat.isDirectory()) return 'it is not a folder.';
  let pointer: string;
  try {
    const file = path.join(root, '.git');
    if (!fs.lstatSync(file).isFile()) return null;
    const m = GITFILE.exec(fs.readFileSync(file, 'utf8').split(/\r?\n/)[0] ?? '');
    if (!m) return `its .git file does not point to a repository.`;
    pointer = path.resolve(root, m[1]);
  } catch { return null; }
  if (!fs.existsSync(path.join(pointer, 'HEAD'))) return `its .git points to ${pointer}, which is missing or is not a repository (the main checkout moved, or the copy was removed with git worktree prune). Discard this copy and start the work again.`;
  return null;
}

export const workFolderText = (root: string, problem: string): string => `The turn did not start: the session's working folder ${root} is unusable: ${problem}`;
