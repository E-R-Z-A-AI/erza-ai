import fs from 'node:fs';
import path from 'node:path';
import { isWithin, resolveInside } from '../../shared/paths.ts';
import { ok, said, type StoreGit } from './git.ts';

export interface PutBack { done: string[]; failed: string[]; problem: string | null }

// Refuses a path whose existing part leads out of the project, through '..', a link or a junction.
function safe(root: string, rel: string): boolean {
  try {
    resolveInside(root, rel);
    let dir = path.dirname(path.resolve(root, rel));
    while (!fs.existsSync(dir)) dir = path.dirname(dir);
    return isWithin(fs.realpathSync.native(root), fs.realpathSync.native(dir));
  } catch { return false; }
}

export function onDisk(root: string, rel: string): 'file' | 'folder' | null {
  try {
    const stat = fs.lstatSync(path.resolve(root, rel), { throwIfNoEntry: false });
    return !stat ? null : stat.isDirectory() ? 'folder' : 'file';
  } catch { return null; }
}

function removeAdded(root: string, rel: string): void {
  const file = path.resolve(root, rel);
  if (fs.lstatSync(file).isDirectory()) throw new Error('a folder');
  fs.unlinkSync(file);
  for (let dir = path.dirname(file); isWithin(root, dir) && dir !== path.resolve(root); dir = path.dirname(dir)) {
    try { fs.rmdirSync(dir); } catch { break; }
  }
}

// Files in the point come back from the store; files it did not have are removed. A path listed deleted that is on
// disk is one the comparison cannot see (ignored since, or a folder now): it is left as it is, a folder with all in it.
export async function putBack(git: StoreGit, root: string, point: string, files: { path: string; kind: 'added' | 'changed' | 'deleted' }[], pathsFile: string): Promise<PutBack> {
  const failed: string[] = [];
  const unseen = files.filter((f) => f.kind === 'deleted' && onDisk(root, f.path)).map((f) => f.path);
  const under = (p: string) => unseen.some((u) => p === u || p.startsWith(`${u}/`));
  const allowed = files.filter((f) => (safe(root, f.path) && !under(f.path)) || (failed.push(f.path), false));
  const fromStore = allowed.filter((f) => f.kind !== 'added').map((f) => f.path);
  let problem: string | null = unseen.length ? `On disk though ignored now or a folder, so left as ${unseen.length === 1 ? 'it is' : 'they are'}: ${unseen.join(', ')}.` : null;
  if (fromStore.length) {
    fs.mkdirSync(path.dirname(pathsFile), { recursive: true });
    fs.writeFileSync(pathsFile, fromStore.join('\0') + '\0');
    const restored = await git(['restore', `--source=${point}`, '--worktree', `--pathspec-from-file=${pathsFile}`, '--pathspec-file-nul']);
    fs.rmSync(pathsFile, { force: true });
    if (!ok(restored)) { problem = [problem, `git could not write the files back: ${said(restored)}`].filter(Boolean).join(' '); failed.push(...fromStore); }
  }
  for (const f of allowed.filter((a) => a.kind === 'added')) {
    try { removeAdded(root, f.path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') failed.push(f.path); }
  }
  return { done: allowed.map((f) => f.path).filter((p) => !failed.includes(p)), failed, problem };
}
