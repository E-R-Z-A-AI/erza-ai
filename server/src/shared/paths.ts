import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http.ts';

export class PathError extends HttpError {
  constructor(message: string) { super(message, 400); }
}

export const caseInsensitiveFs = process.platform === 'win32' || process.platform === 'darwin';

// Both sides resolved: on Windows 'D:/a' and 'D:\a' are the same folder.
export function isWithin(root: string, candidate: string): boolean {
  const r = caseInsensitiveFs ? path.resolve(root).toLowerCase() : path.resolve(root);
  const c = caseInsensitiveFs ? path.resolve(candidate).toLowerCase() : path.resolve(candidate);
  return c === r || c.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

// Resolves a repository-relative path and refuses anything that leaves the root, through '..' or a link.
export function resolveInside(root: string, relative: string): string {
  if (typeof relative !== 'string' || relative === '' || relative.includes('\0')) throw new PathError('Invalid path.');
  if (path.isAbsolute(relative) || /^[a-zA-Z]:/.test(relative)) throw new PathError('Only paths inside the project are allowed.');
  const joined = path.resolve(root, relative);
  if (!isWithin(root, joined)) throw new PathError('Only paths inside the project are allowed.');
  const existing = nearestExisting(root, joined);
  if (existing && !isWithin(fs.realpathSync.native(root), fs.realpathSync.native(existing))) throw new PathError('Only paths inside the project are allowed.');
  return joined;
}

const isLink = (p: string) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

// A file not yet written is judged by its nearest existing folder: a linked folder can lead a new file out of the root.
function nearestExisting(root: string, joined: string): string | null {
  let probe = joined;
  while (!fs.existsSync(probe)) {
    if (isLink(probe)) throw new PathError('Only paths inside the project are allowed.');
    const up = path.dirname(probe);
    if (up === probe || !isWithin(root, up)) return null;
    probe = up;
  }
  return probe;
}

// Reads a file only when its real location, links resolved, is inside the project: a repository can contain a
// symlink or junction that points at ~/.ssh or anywhere else on the machine.
export function readText(root: string, file: string, limitChars: number): string | null {
  if (!fs.existsSync(file)) return null;
  const real = fs.realpathSync.native(file);
  if (!isWithin(fs.realpathSync.native(root), real) || !fs.statSync(real).isFile()) return null;
  const text = fs.readFileSync(real, 'utf8');
  return text.length > limitChars ? text.slice(0, limitChars) : text;
}

const outside = (resolved: string, root: string) => `Only paths inside the project are allowed: ${resolved} is outside ${root}. Copy the file into the project first.`;

// Why a path given to one of ERZA's file tools leaves the session's folder, through its spelling or a link, or null when it stays inside.
export function outsideFolder(root: string, relative: string): string | null {
  const joined = path.resolve(root, relative.trim().replace(/\\/g, '/'));
  if (!isWithin(root, joined)) return outside(joined, root);
  if (!fs.existsSync(joined)) return null;
  const real = fs.realpathSync.native(joined);
  return isWithin(fs.realpathSync.native(root), real) ? null : outside(real, root);
}
